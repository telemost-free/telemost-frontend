import { useEffect, useRef, useState } from "react";
import { unlockAudio } from "../lib/sound";

interface Props {
  roomId: string;
  onJoin: (stream: MediaStream, displayName: string, sinkId: string) => void;
}

function describeMediaError(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError" || error.name === "SecurityError") {
      return "Нет доступа к камере или микрофону. Разрешите доступ в настройках браузера.";
    }
    if (error.name === "NotFoundError" || error.name === "OverconstrainedError") {
      return "Устройство не найдено";
    }
    if (error.name === "NotReadableError") {
      return "Устройство занято другим приложением";
    }
  }
  return "Не удалось получить доступ к камере или микрофону";
}

export default function Lobby({ roomId, onJoin }: Props) {
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [speakers, setSpeakers] = useState<MediaDeviceInfo[]>([]);
  const [camId, setCamId] = useState("");
  const [micId, setMicId] = useState("");
  const [speakerId, setSpeakerId] = useState("");
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [hasVideo, setHasVideo] = useState(true);
  const [starting, setStarting] = useState(true);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [copied, setCopied] = useState(false);

  const streamRef = useRef<MediaStream | null>(null);
  const previewRef = useRef<HTMLVideoElement>(null);
  const handedOverRef = useRef(false);

  const link = `${window.location.origin}/room/${encodeURIComponent(roomId)}`;

  async function enumerateDevices() {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const nextCameras = devices.filter((d) => d.kind === "videoinput");
    const nextMics = devices.filter((d) => d.kind === "audioinput");
    const nextSpeakers = devices.filter((d) => d.kind === "audiooutput");
    setCameras(nextCameras);
    setMics(nextMics);
    setSpeakers(nextSpeakers);
    setSpeakerId((current) => current || nextSpeakers[0]?.deviceId || "");
  }

  async function loadStream(videoOn: boolean, nextCamId?: string, nextMicId?: string) {
    setError("");
    const constraints: MediaStreamConstraints = {
      video: videoOn ? (nextCamId ? { deviceId: { exact: nextCamId } } : true) : false,
      audio: nextMicId ? { deviceId: { exact: nextMicId } } : true,
    };
    let next: MediaStream;
    try {
      next = await navigator.mediaDevices.getUserMedia(constraints);
      if (videoOn) setHasVideo(true);
    } catch (err) {
      if (!videoOn) {
        setError(describeMediaError(err));
        setStarting(false);
        return;
      }
      try {
        next = await navigator.mediaDevices.getUserMedia({
          video: false,
          audio: constraints.audio,
        });
        setHasVideo(false);
      } catch (err2) {
        setError(describeMediaError(err2));
        setStarting(false);
        return;
      }
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = next;
    setStream(next);
    setStarting(false);
    const videoTrack = next.getVideoTracks()[0];
    const audioTrack = next.getAudioTracks()[0];
    if (videoTrack) setCamId(videoTrack.getSettings().deviceId ?? nextCamId ?? "");
    if (audioTrack) setMicId(audioTrack.getSettings().deviceId ?? nextMicId ?? "");
    void enumerateDevices();
  }

  useEffect(() => {
    void loadStream(true);
    return () => {
      if (!handedOverRef.current) {
        streamRef.current?.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const video = previewRef.current;
    if (!video) return;
    video.srcObject = stream;
  }, [stream]);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // буфер обмена недоступен — ссылку можно выделить в поле вручную
    }
  }

  function handleCamChange(value: string) {
    setCamId(value);
    void loadStream(true, value, micId);
  }

  function handleMicChange(value: string) {
    setMicId(value);
    void loadStream(hasVideo, camId, value);
  }

  function join() {
    if (!stream) return;
    handedOverRef.current = true;
    unlockAudio();
    onJoin(stream, name.trim() || "Участник", speakerId);
  }

  return (
    <>
      <div className="card">
        <h1>Приглашение на встречу</h1>
        <p>Отправьте ссылку второму участнику — вход по ней без регистрации.</p>
        <div className="room-link">
          <input
            readOnly
            value={link}
            onFocus={(event) => event.target.select()}
          />
          <button type="button" className="secondary" onClick={copyLink}>
            {copied ? "Скопировано" : "Скопировать"}
          </button>
        </div>
      </div>
      <div className="lobby">
        {stream ? (
          <video className="preview" ref={previewRef} autoPlay playsInline muted />
        ) : (
          <div className="preview" />
        )}
        <div className="card">
          <h1>Настройки перед входом</h1>
          <div className="field">
            <label htmlFor="lobby-name">Ваше имя</label>
            <input
              id="lobby-name"
              type="text"
              maxLength={100}
              value={name}
              placeholder="Участник"
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="lobby-camera">Камера</label>
            <select
              id="lobby-camera"
              value={camId}
              disabled={!hasVideo || cameras.length === 0}
              onChange={(event) => handleCamChange(event.target.value)}
            >
              {cameras.length === 0 && <option value="">Камера недоступна</option>}
              {cameras.map((device, index) => (
                <option key={device.deviceId || index} value={device.deviceId}>
                  {device.label || `Камера ${index + 1}`}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="lobby-mic">Микрофон</label>
            <select
              id="lobby-mic"
              value={micId}
              disabled={mics.length === 0}
              onChange={(event) => handleMicChange(event.target.value)}
            >
              {mics.length === 0 && <option value="">Микрофон недоступен</option>}
              {mics.map((device, index) => (
                <option key={device.deviceId || index} value={device.deviceId}>
                  {device.label || `Микрофон ${index + 1}`}
                </option>
              ))}
            </select>
          </div>
          {speakers.length > 0 && (
            <div className="field">
              <label htmlFor="lobby-speaker">Динамики</label>
              <select
                id="lobby-speaker"
                value={speakerId}
                onChange={(event) => setSpeakerId(event.target.value)}
              >
                {speakers.map((device, index) => (
                  <option key={device.deviceId || index} value={device.deviceId}>
                    {device.label || `Динамики ${index + 1}`}
                  </option>
                ))}
              </select>
            </div>
          )}
          {error && <p className="error">{error}</p>}
          <button type="button" onClick={join} disabled={!stream || starting}>
            {starting ? "Подготовка устройств…" : "Войти"}
          </button>
        </div>
      </div>
    </>
  );
}
