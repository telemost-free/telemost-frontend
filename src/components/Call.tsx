import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  completeRecording,
  createRecording,
  getIceServers,
  roomWebSocketUrl,
  uploadRecordingBlob,
} from "../api/client";
import { ParticipantInfo, sendSignal, SignalingServerMessage } from "../lib/signaling";
import { playJoinBeep } from "../lib/sound";
import { preferVp8 } from "../lib/webrtc";

interface Props {
  roomId: string;
  password?: string;
  stream: MediaStream;
  displayName: string;
  speakerId: string;
  onLeave: () => void;
}

interface Peer {
  id: string;
  name: string;
  stream: MediaStream | null;
}

type RecState = "idle" | "starting" | "recording" | "uploading" | "done";

function createAudioContext(): AudioContext {
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) throw new Error("Браузер не поддерживает запись звука");
  return new Ctor();
}

function pickAudioMimeType(): string | undefined {
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type));
}

function recordingButtonText(state: RecState): string {
  switch (state) {
    case "starting":
      return "Подготовка записи…";
    case "recording":
      return "Остановить запись";
    case "uploading":
      return "Отправка записи…";
    case "done":
      return "Записать ещё раз";
    default:
      return "Начать запись";
  }
}

function describeRecordingError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return "Войдите в аккаунт, чтобы записывать встречу";
    return error.message || "Сервис записи вернул ошибку";
  }
  if (error instanceof Error && error.message) return error.message;
  return "Не удалось записать встречу";
}

function signalingErrorText(code: string, message: string): string {
  if (code === "room_full") return "В комнате уже максимальное число участников";
  if (code === "invalid_password") return "Неверный пароль комнаты";
  if (code === "room_not_found") return "Комната не найдена";
  return message || "Ошибка сигналинга";
}

export default function Call({ roomId, password, stream, displayName, speakerId, onLeave }: Props) {
  const [peers, setPeers] = useState<Peer[]>([]);
  const [notice, setNotice] = useState("");
  const [callError, setCallError] = useState("");
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(stream.getVideoTracks().length > 0);
  const [recState, setRecState] = useState<RecState>("idle");
  const [recError, setRecError] = useState("");

  const localVideoRef = useRef<HTMLVideoElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordingIdRef = useRef<string | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const mixDestinationRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const mixedStreamsRef = useRef<Map<MediaStream, MediaStreamAudioSourceNode>>(new Map());
  const chunksRef = useRef<Blob[]>([]);
  const remoteVideoRefs = useRef<Record<string, HTMLVideoElement | null>>({});
  const wsRef = useRef<WebSocket | null>(null);
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const iceServersRef = useRef<RTCIceServer[]>([]);
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const remoteStreamsRef = useRef<Map<string, MediaStream>>(new Map());
  const noticeTimerRef = useRef<number | null>(null);
  const uploadUrlRef = useRef<string | null>(null);

  function showNotice(text: string) {
    setNotice(text);
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(""), 4000);
  }

  function closePeer(peerId: string) {
    pcsRef.current.get(peerId)?.close();
    pcsRef.current.delete(peerId);
    pendingIceRef.current.delete(peerId);
    const remote = remoteStreamsRef.current.get(peerId);
    if (remote) {
      const source = mixedStreamsRef.current.get(remote);
      if (source) {
        try {
          source.disconnect();
        } catch {
          // источник уже отключён
        }
        mixedStreamsRef.current.delete(remote);
      }
    }
    remoteStreamsRef.current.delete(peerId);
  }

  async function flushIce(peerId: string, pc: RTCPeerConnection) {
    const queue = pendingIceRef.current.get(peerId);
    if (!queue) return;
    pendingIceRef.current.delete(peerId);
    for (const candidate of queue) {
      try {
        await pc.addIceCandidate(candidate);
      } catch {
        // кандидат мог устареть к моменту применения
      }
    }
  }

  function createPeer(peerId: string): RTCPeerConnection {
    const existing = pcsRef.current.get(peerId);
    if (existing) return existing;

    const pc = new RTCPeerConnection({ iceServers: iceServersRef.current });
    pcsRef.current.set(peerId, pc);

    for (const track of stream.getTracks()) {
      pc.addTrack(track, stream);
    }
    preferVp8(pc);

    pc.onicecandidate = (event) => {
      if (event.candidate && wsRef.current) {
        sendSignal(wsRef.current, {
          type: "ice-candidate",
          to: peerId,
          candidate: event.candidate.toJSON(),
        });
      }
    };
    pc.ontrack = (event) => {
      let remote = remoteStreamsRef.current.get(peerId);
      if (!remote) {
        remote = new MediaStream();
        remoteStreamsRef.current.set(peerId, remote);
      }
      remote.addTrack(event.track);
      const video = remoteVideoRefs.current[peerId];
      if (video) video.srcObject = remote;
      setPeers((prev) =>
        prev.map((peer) => (peer.id === peerId ? { ...peer, stream: remote! } : peer)),
      );
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") {
        closePeer(peerId);
      }
    };
    return pc;
  }

  async function makeOffer(peerId: string) {
    const pc = createPeer(peerId);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    if (wsRef.current) {
      sendSignal(wsRef.current, { type: "offer", to: peerId, sdp: offer });
    }
  }

  function addPeer(participant: ParticipantInfo) {
    setPeers((prev) =>
      prev.some((p) => p.id === participant.participant_id)
        ? prev
        : [...prev, { id: participant.participant_id, name: participant.display_name || "Участник", stream: null }],
    );
  }

  useEffect(() => {
    let cancelled = false;
    let activeSocket: WebSocket | null = null;

    async function connect() {
      try {
        iceServersRef.current = await getIceServers();
      } catch {
        // не удалось получить ICE-серверы — останутся только локальные кандидаты
      }
      if (cancelled) return;

      const ws = new WebSocket(roomWebSocketUrl(roomId));
      activeSocket = ws;
      wsRef.current = ws;

      ws.onopen = () => {
        sendSignal(ws, {
          type: "join",
          display_name: displayName,
          password: password || undefined,
        });
      };

      ws.onmessage = async (event) => {
        let message: SignalingServerMessage;
        try {
          message = JSON.parse(event.data) as SignalingServerMessage;
        } catch {
          return;
        }
        if (!message || typeof message !== "object") return;

        switch (message.type) {
          case "joined": {
            message.participants.forEach(addPeer);
            for (const participant of message.participants) {
              await makeOffer(participant.participant_id);
            }
            break;
          }
          case "participant-joined": {
            addPeer(message.participant);
            showNotice(`${message.participant.display_name || "Участник"} присоединился к встрече`);
            playJoinBeep();
            break;
          }
          case "participant-left": {
            closePeer(message.participant_id);
            setPeers((prev) => prev.filter((peer) => peer.id !== message.participant_id));
            showNotice("Участник покинул встречу");
            break;
          }
          case "offer": {
            const peerId = message.from;
            const pc = createPeer(peerId);
            setPeers((prev) => {
              if (prev.some((p) => p.id === peerId)) return prev;
              return [...prev, { id: peerId, name: "Участник", stream: null }];
            });
            await pc.setRemoteDescription(message.sdp);
            await flushIce(peerId, pc);
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            if (wsRef.current) {
              sendSignal(wsRef.current, { type: "answer", to: peerId, sdp: answer });
            }
            break;
          }
          case "answer": {
            const pc = pcsRef.current.get(message.from);
            if (!pc) break;
            await pc.setRemoteDescription(message.sdp);
            await flushIce(message.from, pc);
            break;
          }
          case "ice-candidate": {
            const peerId = message.from;
            const pc = pcsRef.current.get(peerId);
            if (pc && pc.remoteDescription) {
              try {
                await pc.addIceCandidate(message.candidate);
              } catch {
                // кандидат мог устареть
              }
            } else {
              const queue = pendingIceRef.current.get(peerId) ?? [];
              queue.push(message.candidate);
              pendingIceRef.current.set(peerId, queue);
            }
            break;
          }
          case "error": {
            setCallError(signalingErrorText(message.code, message.message));
            break;
          }
        }
      };

      ws.onclose = () => {
        wsRef.current = null;
      };
    }

    void connect();

    return () => {
      cancelled = true;
      wsRef.current = null;
      activeSocket?.close();
      for (const peerId of Array.from(pcsRef.current.keys())) {
        closePeer(peerId);
      }
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        recorder.stop();
      }
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const video = localVideoRef.current;
    if (video) video.srcObject = stream;
  }, [stream]);

  useEffect(() => {
    for (const peer of peers) {
      if (!peer.stream) continue;
      const video = remoteVideoRefs.current[peer.id];
      if (video && video.srcObject !== peer.stream) {
        video.srcObject = peer.stream;
        video.setSinkId?.(speakerId).catch(() => {});
      }
    }
  }, [peers, speakerId]);

  useEffect(() => {
    if (recState !== "recording") return;
    for (const remote of remoteStreamsRef.current.values()) {
      attachStreamToMixer(remote);
    }
  }, [peers, recState]);

  function attachStreamToMixer(audioStream: MediaStream) {
    const ctx = audioContextRef.current;
    const destination = mixDestinationRef.current;
    if (!ctx || !destination) return;
    if (mixedStreamsRef.current.has(audioStream)) return;
    if (audioStream.getAudioTracks().length === 0) return;
    const source = ctx.createMediaStreamSource(audioStream);
    source.connect(destination);
    mixedStreamsRef.current.set(audioStream, source);
  }

  function releaseMixer() {
    for (const source of mixedStreamsRef.current.values()) {
      try {
        source.disconnect();
      } catch {
        // источник уже отключён
      }
    }
    mixedStreamsRef.current.clear();
    mixDestinationRef.current = null;
    const ctx = audioContextRef.current;
    audioContextRef.current = null;
    if (ctx) {
      try {
        void ctx.close();
      } catch {
        // контекст уже закрыт
      }
    }
  }

  async function uploadRecording(mimeType: string) {
    const id = recordingIdRef.current;
    const uploadUrl = uploadUrlRef.current;
    recordingIdRef.current = null;
    uploadUrlRef.current = null;
    recorderRef.current = null;
    releaseMixer();

    const chunks = chunksRef.current;
    chunksRef.current = [];
    if (!id || !uploadUrl) {
      setRecState("idle");
      return;
    }
    if (chunks.length === 0) {
      setRecError("Запись пустая — нечего отправлять");
      setRecState("idle");
      return;
    }

    setRecState("uploading");
    try {
      const blob = new Blob(chunks, { type: mimeType || "audio/webm" });
      await uploadRecordingBlob(uploadUrl, blob, mimeType || undefined);
      await completeRecording(id);
      setRecError("");
      setRecState("done");
    } catch (error) {
      setRecError(describeRecordingError(error));
      setRecState("idle");
    }
  }

  async function startRecording() {
    if (recState === "starting" || recState === "recording" || recState === "uploading") return;
    setRecError("");
    setRecState("starting");
    try {
      if (typeof MediaRecorder === "undefined") {
        throw new Error("Браузер не поддерживает запись звука");
      }
      const mimeType = pickAudioMimeType();
      const recording = await createRecording(roomId, mimeType);

      const ctx = createAudioContext();
      audioContextRef.current = ctx;
      // после await жест пользователя мог истечь — контекст стартует suspended
      void ctx.resume();
      const destination = ctx.createMediaStreamDestination();
      mixDestinationRef.current = destination;
      attachStreamToMixer(stream);
      for (const remote of remoteStreamsRef.current.values()) {
        attachStreamToMixer(remote);
      }

      const recorder = new MediaRecorder(
        destination.stream,
        mimeType ? { mimeType } : undefined,
      );
      recordingIdRef.current = recording.id;
      uploadUrlRef.current = recording.upload_url;
      recorderRef.current = recorder;
      chunksRef.current = [];

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        setRecError("Не удалось записать звук встречи");
        recorderRef.current = null;
        recordingIdRef.current = null;
        uploadUrlRef.current = null;
        releaseMixer();
        setRecState("idle");
      };
      recorder.onstop = () => {
        void uploadRecording(mimeType || "audio/webm");
      };

      recorder.start(1000);
      setRecState("recording");
    } catch (error) {
      releaseMixer();
      recorderRef.current = null;
      recordingIdRef.current = null;
      setRecError(describeRecordingError(error));
      setRecState("idle");
    }
  }

  function stopRecording() {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.stop();
    }
  }

  function toggleMic() {
    const next = !micOn;
    stream.getAudioTracks().forEach((track) => {
      track.enabled = next;
    });
    setMicOn(next);
  }

  function toggleCam() {
    const next = !camOn;
    stream.getVideoTracks().forEach((track) => {
      track.enabled = next;
    });
    setCamOn(next);
  }

  function leave() {
    if (wsRef.current) sendSignal(wsRef.current, { type: "leave" });
    onLeave();
  }

  const tiles = peers.length + 1;

  return (
    <div className="call">
      {notice && <div className="notice">{notice}</div>}
      {callError && <div className="call-error">{callError}</div>}
      {recError && <div className="call-error">{recError}</div>}
      {recState === "recording" && (
        <div className="notice">Идёт запись встречи — после остановки она уйдёт в расшифровку</div>
      )}
      {recState === "done" && (
        <div className="notice">Запись отправлена, расшифровка появится в разделе встреч</div>
      )}
      <div className={`call-grid${tiles === 1 ? " single" : ""}`}>
        <div className="tile">
          <video ref={localVideoRef} autoPlay playsInline muted />
          <span className="name">{displayName} (вы)</span>
        </div>
        {peers.map((peer) => (
          <div className="tile" key={peer.id}>
            {peer.stream ? (
              <video
                ref={(el) => {
                  remoteVideoRefs.current[peer.id] = el;
                }}
                autoPlay
                playsInline
              />
            ) : (
              <div className="waiting">Ожидание видеопотока…</div>
            )}
            <span className="name">{peer.name}</span>
          </div>
        ))}
        {peers.length === 0 && (
          <div className="tile">
            <div className="waiting">Ожидание второго участника…</div>
          </div>
        )}
      </div>
      <div className="controls">
        <button type="button" className="secondary" onClick={toggleMic}>
          {micOn ? "Выключить микрофон" : "Включить микрофон"}
        </button>
        <button type="button" className="secondary" onClick={toggleCam}>
          {camOn ? "Выключить камеру" : "Включить камеру"}
        </button>
        <button
          type="button"
          className={recState === "recording" ? "danger" : "secondary"}
          onClick={recState === "recording" ? stopRecording : startRecording}
          disabled={recState === "starting" || recState === "uploading"}
        >
          {recordingButtonText(recState)}
        </button>
        <button type="button" className="danger" onClick={leave}>
          Покинуть встречу
        </button>
      </div>
    </div>
  );
}
