import { useEffect, useRef, useState } from "react";
import { getIceServers, roomWebSocketUrl } from "../api/client";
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

  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRefs = useRef<Record<string, HTMLVideoElement | null>>({});
  const wsRef = useRef<WebSocket | null>(null);
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const iceServersRef = useRef<RTCIceServer[]>([]);
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const remoteStreamsRef = useRef<Map<string, MediaStream>>(new Map());
  const noticeTimerRef = useRef<number | null>(null);

  function showNotice(text: string) {
    setNotice(text);
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(""), 4000);
  }

  function closePeer(peerId: string) {
    pcsRef.current.get(peerId)?.close();
    pcsRef.current.delete(peerId);
    pendingIceRef.current.delete(peerId);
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
        <button type="button" className="danger" onClick={leave}>
          Покинуть встречу
        </button>
      </div>
    </div>
  );
}
