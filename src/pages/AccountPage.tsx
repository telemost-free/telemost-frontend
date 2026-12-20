import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  ApiError,
  CallHistoryItem,
  deleteRecording,
  getCallHistory,
  getMe,
  getRecordingDownloadUrl,
  getRecordings,
  logout,
  RecordingItem,
  UserInfo,
  yandexLoginUrl,
} from "../api/client";

function formatDate(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) {
    return `${hours} ч ${minutes} мин ${secs} с`;
  }
  if (minutes > 0) {
    return `${minutes} мин ${secs} с`;
  }
  return `${secs} с`;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

function formatTimestamp(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(total / 60);
  const secs = total % 60;
  return `${minutes}:${secs.toString().padStart(2, "0")}`;
}

function recordingStatusText(status: string): string {
  if (status === "uploaded") return "Готова";
  if (status === "pending") return "Ожидает загрузки";
  return status;
}

function summaryStatusText(status: RecordingItem["summary_status"]): string {
  if (status === "processing") return "Готовится";
  if (status === "done") return "Готово";
  if (status === "failed") return "Ошибка";
  return "Нет";
}

interface RecordingEntryProps {
  recording: RecordingItem;
  playing: { id: string; url: string } | null;
  busy: boolean;
  onPlay: (recording: RecordingItem) => void;
  onDelete: (recording: RecordingItem) => void;
}

function RecordingEntry({ recording, playing, busy, onPlay, onDelete }: RecordingEntryProps) {
  const transcript = recording.transcript;
  return (
    <li className="call-item recording-item">
      <div className="recording-item-head">
        <strong>{formatDate(recording.uploaded_at ?? recording.created_at)}</strong>
        <span className={`badge ${recording.status}`}>
          {recordingStatusText(recording.status)}
        </span>
      </div>
      <div className="call-item-meta">
        <span>Размер: {formatSize(recording.size_bytes)}</span>
        {recording.content_type && <span>{recording.content_type}</span>}
        <span>Расшифровка: {summaryStatusText(recording.summary_status)}</span>
      </div>
      {playing?.id === recording.id && <audio controls autoPlay src={playing.url} />}
      {recording.summary_status === "processing" && (
        <p className="recording-note">Расшифровка и краткое содержание готовятся…</p>
      )}
      {recording.summary_status === "failed" && (
        <p className="error">
          Не удалось подготовить расшифровку
          {recording.summary_error ? `: ${recording.summary_error}` : ""}
        </p>
      )}
      {recording.summary && (
        <div className="recording-summary">
          <h3>Краткое содержание</h3>
          <p>{recording.summary}</p>
        </div>
      )}
      {transcript && (transcript.text || transcript.segments.length > 0) && (
        <details className="recording-transcript">
          <summary>Расшифровка</summary>
          {transcript.segments.length > 0 ? (
            <ol>
              {transcript.segments.map((segment, index) => (
                <li key={index}>
                  <span className="transcript-time">{formatTimestamp(segment.start)}</span>
                  {segment.text}
                </li>
              ))}
            </ol>
          ) : (
            <p>{transcript.text}</p>
          )}
        </details>
      )}
      <div className="recording-item-actions">
        {recording.status === "uploaded" && (
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => onPlay(recording)}
          >
            {busy ? "Загрузка…" : "Прослушать"}
          </button>
        )}
        <button type="button" className="danger" disabled={busy} onClick={() => onDelete(recording)}>
          Удалить
        </button>
      </div>
    </li>
  );
}

export default function AccountPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [user, setUser] = useState<UserInfo | null>(null);
  const [calls, setCalls] = useState<CallHistoryItem[]>([]);
  const [recordings, setRecordings] = useState<RecordingItem[]>([]);
  const [playing, setPlaying] = useState<{ id: string; url: string } | null>(null);
  const [busyRecordingId, setBusyRecordingId] = useState("");
  const [recordingError, setRecordingError] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    if (searchParams.get("auth_error")) {
      setError("Не удалось войти через Яндекс. Попробуйте ещё раз.");
    }
    async function load() {
      try {
        const current = await getMe();
        if (cancelled) return;
        if (!current) {
          setUser(null);
          setLoading(false);
          return;
        }
        setUser(current);
        const [history, recs] = await Promise.all([getCallHistory(), getRecordings()]);
        if (cancelled) return;
        setCalls(history);
        setRecordings(recs);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof ApiError ? err.message : "Не удалось загрузить историю звонков");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [searchParams]);

  async function handleLogout() {
    try {
      await logout();
      navigate("/");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось выйти");
    }
  }

  async function handlePlayRecording(recording: RecordingItem) {
    setRecordingError("");
    setBusyRecordingId(recording.id);
    try {
      const { url } = await getRecordingDownloadUrl(recording.id);
      setPlaying({ id: recording.id, url });
    } catch (err) {
      setRecordingError(
        err instanceof ApiError ? err.message : "Не удалось получить ссылку на запись",
      );
    } finally {
      setBusyRecordingId("");
    }
  }

  async function handleDeleteRecording(recording: RecordingItem) {
    if (!window.confirm("Удалить запись встречи?")) return;
    setRecordingError("");
    setBusyRecordingId(recording.id);
    try {
      await deleteRecording(recording.id);
      setRecordings((prev) => prev.filter((item) => item.id !== recording.id));
      setCalls((prev) =>
        prev.map((call) => ({
          ...call,
          recordings: call.recordings.filter((item) => item.id !== recording.id),
        })),
      );
      setPlaying((prev) => (prev?.id === recording.id ? null : prev));
    } catch (err) {
      setRecordingError(err instanceof ApiError ? err.message : "Не удалось удалить запись");
    } finally {
      setBusyRecordingId("");
    }
  }

  if (loading) {
    return (
      <div className="page">
        <div className="card">
          <p>Загрузка личного кабинета…</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="page">
        <div className="card">
          <h1>Личный кабинет</h1>
          <p>Чтобы видеть историю своих звонков, войдите через Яндекс.</p>
          {error && <p className="error">{error}</p>}
          <a className="button-link" href={yandexLoginUrl()}>
            Войти через Яндекс
          </a>
          <button type="button" className="secondary" onClick={() => navigate("/")}>
            На главную
          </button>
        </div>
      </div>
    );
  }

  const attachedRecordingIds = new Set(
    calls.flatMap((call) => call.recordings.map((recording) => recording.id)),
  );
  const orphanRecordings = recordings.filter((recording) => !attachedRecordingIds.has(recording.id));

  return (
    <div className="page account-page">
      <div className="card account-header">
        <div className="account-user">
          {user.avatar_url ? (
            <img className="avatar" src={user.avatar_url} alt="" />
          ) : (
            <div className="avatar avatar-placeholder">
              {user.display_name.slice(0, 1).toUpperCase()}
            </div>
          )}
          <div>
            <h1>{user.display_name}</h1>
            {user.email && <p>{user.email}</p>}
          </div>
        </div>
        <div className="account-actions">
          <button type="button" className="secondary" onClick={() => navigate("/")}>
            На главную
          </button>
          <button type="button" className="secondary" onClick={handleLogout}>
            Выйти
          </button>
        </div>
      </div>

      <div className="card account-history">
        <h1>История звонков</h1>
        {error && <p className="error">{error}</p>}
        {recordingError && <p className="error">{recordingError}</p>}
        {calls.length === 0 ? (
          <p>Звонков пока нет. Создайте встречу на главной странице — она появится здесь.</p>
        ) : (
          <ul className="call-list">
            {calls.map((call) => (
              <li className="call-item" key={call.room_id}>
                <div className="call-item-head">
                  <strong>{formatDate(call.created_at)}</strong>
                  <span className={`badge ${call.status}`}>
                    {call.status === "active" ? "Идёт сейчас" : "Завершён"}
                  </span>
                </div>
                <div className="call-item-meta">
                  <span>Длительность: {formatDuration(call.duration_seconds)}</span>
                  <span>
                    Участники:{" "}
                    {call.participants.length > 0
                      ? call.participants.map((p) => p.display_name).join(", ")
                      : "никто не подключался"}
                  </span>
                  {call.has_password && <span>Комната с паролем</span>}
                </div>
                {call.recordings.length > 0 && (
                  <ul className="call-list call-recordings">
                    {call.recordings.map((recording) => (
                      <RecordingEntry
                        key={recording.id}
                        recording={recording}
                        playing={playing}
                        busy={busyRecordingId === recording.id}
                        onPlay={(item) => void handlePlayRecording(item)}
                        onDelete={(item) => void handleDeleteRecording(item)}
                      />
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {orphanRecordings.length > 0 && (
        <div className="card account-recordings">
          <h1>Записи встреч</h1>
          <ul className="call-list">
            {orphanRecordings.map((recording) => (
              <RecordingEntry
                key={recording.id}
                recording={recording}
                playing={playing}
                busy={busyRecordingId === recording.id}
                onPlay={(item) => void handlePlayRecording(item)}
                onDelete={(item) => void handleDeleteRecording(item)}
              />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
