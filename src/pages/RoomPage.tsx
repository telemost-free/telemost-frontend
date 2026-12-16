import { FormEvent, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ApiError, checkRoomPassword, getRoom, RoomInfo } from "../api/client";
import Call from "../components/Call";
import Lobby from "../components/Lobby";

type Stage = "loading" | "password" | "lobby" | "call" | "error";

export default function RoomPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [stage, setStage] = useState<Stage>("loading");
  const [room, setRoom] = useState<RoomInfo | null>(null);
  const [password, setPassword] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [joined, setJoined] = useState<{
    stream: MediaStream;
    displayName: string;
    speakerId: string;
  } | null>(null);

  const joinedRef = useRef(joined);
  joinedRef.current = joined;

  useEffect(() => {
    let cancelled = false;
    getRoom(id)
      .then((info) => {
        if (cancelled) return;
        setRoom(info);
        setStage(info.has_password ? "password" : "lobby");
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof ApiError ? err.message : "Не удалось получить информацию о комнате");
        setStage("error");
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    return () => {
      joinedRef.current?.stream.getTracks().forEach((track) => track.stop());
    };
  }, []);

  async function handlePasswordSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (!passwordInput) {
      setError("Введите пароль комнаты");
      return;
    }
    setChecking(true);
    try {
      const valid = await checkRoomPassword(id, passwordInput);
      if (!valid) {
        setError("Неверный пароль комнаты");
        return;
      }
      setPassword(passwordInput);
      setStage("lobby");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось проверить пароль");
    } finally {
      setChecking(false);
    }
  }

  function handleJoin(stream: MediaStream, displayName: string, speakerId: string) {
    setJoined({ stream, displayName, speakerId });
    setStage("call");
  }

  function handleLeave() {
    joined?.stream.getTracks().forEach((track) => track.stop());
    setJoined(null);
    navigate("/");
  }

  if (stage === "loading") {
    return (
      <div className="page">
        <div className="card">
          <p>Загрузка комнаты…</p>
        </div>
      </div>
    );
  }

  if (stage === "error") {
    return (
      <div className="page">
        <div className="card">
          <h1>Не удалось открыть комнату</h1>
          <p className="error">{error}</p>
          <button type="button" onClick={() => navigate("/")}>
            На главную
          </button>
        </div>
      </div>
    );
  }

  if (stage === "password") {
    return (
      <div className="page">
        <form className="card" onSubmit={handlePasswordSubmit}>
          <h1>Вход в комнату</h1>
          <p>Комната защищена паролем. Введите его, чтобы продолжить.</p>
          <div className="field">
            <label htmlFor="room-enter-password">Пароль комнаты</label>
            <input
              id="room-enter-password"
              type="password"
              value={passwordInput}
              maxLength={128}
              autoFocus
              onChange={(event) => setPasswordInput(event.target.value)}
            />
          </div>
          {error && <p className="error">{error}</p>}
          <button type="submit" disabled={checking}>
            {checking ? "Проверка…" : "Продолжить"}
          </button>
        </form>
      </div>
    );
  }

  if (stage === "call" && joined) {
    return (
      <Call
        roomId={room?.id ?? id}
        password={password || undefined}
        stream={joined.stream}
        displayName={joined.displayName}
        speakerId={joined.speakerId}
        onLeave={handleLeave}
      />
    );
  }

  return (
    <div className="page">
      <Lobby roomId={room?.id ?? id} onJoin={handleJoin} />
    </div>
  );
}
