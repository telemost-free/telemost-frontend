import { ReactNode, useEffect, useState } from "react";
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
  Transcript,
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

const INLINE_PATTERN = /(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`]+`|\[\d{1,2}:\d{2}(?::\d{2})?\])/g;

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const parts = text.split(INLINE_PATTERN);
  const nodes: ReactNode[] = [];
  parts.forEach((part, index) => {
    if (!part) return;
    const key = `${keyPrefix}-${index}`;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      nodes.push(<strong key={key}>{part.slice(2, -2)}</strong>);
    } else if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      nodes.push(<code key={key}>{part.slice(1, -1)}</code>);
    } else if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      nodes.push(<em key={key}>{part.slice(1, -1)}</em>);
    } else if (/^\[\d{1,2}:\d{2}(?::\d{2})?\]$/.test(part)) {
      nodes.push(
        <span className="summary-time" key={key}>
          {part.slice(1, -1)}
        </span>,
      );
    } else {
      nodes.push(<span key={key}>{part}</span>);
    }
  });
  return nodes;
}

interface ListState {
  ordered: boolean;
  items: string[];
}

function renderMarkdown(source: string): ReactNode {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let paragraph: string[] = [];
  let list: ListState | null = null;

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    const text = paragraph.join(" ");
    const key = `p-${blocks.length}`;
    blocks.push(<p key={key}>{renderInline(text, key)}</p>);
    paragraph = [];
  };

  const flushList = () => {
    const current = list;
    if (!current) return;
    const key = `list-${blocks.length}`;
    const items = current.items.map((item, index) => (
      <li key={`${key}-${index}`}>{renderInline(item, `${key}-${index}`)}</li>
    ));
    blocks.push(current.ordered ? <ol key={key}>{items}</ol> : <ul key={key}>{items}</ul>);
    list = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushParagraph();
      flushList();
      continue;
    }

    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      const key = `h-${blocks.length}`;
      const content = renderInline(heading[2], key);
      const level = heading[1].length;
      if (level === 1) {
        blocks.push(<h3 key={key}>{content}</h3>);
      } else if (level === 2) {
        blocks.push(<h4 key={key}>{content}</h4>);
      } else {
        blocks.push(<h5 key={key}>{content}</h5>);
      }
      continue;
    }

    const ordered = /^\d+[.)]\s+(.*)$/.exec(line);
    if (ordered) {
      flushParagraph();
      if (!list || !list.ordered) {
        flushList();
        list = { ordered: true, items: [] };
      }
      list.items.push(ordered[1]);
      continue;
    }

    const bullet = /^[-*•]\s+(.*)$/.exec(line);
    if (bullet) {
      flushParagraph();
      if (!list || list.ordered) {
        flushList();
        list = { ordered: false, items: [] };
      }
      list.items.push(bullet[1]);
      continue;
    }

    flushList();
    paragraph.push(line);
  }

  flushParagraph();
  flushList();
  return <>{blocks}</>;
}

interface ModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
}

function Modal({ title, onClose, children }: ModalProps) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-overlay" role="presentation" onClick={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Закрыть">
            ×
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

function TranscriptView({ transcript }: { transcript: Transcript }) {
  if (transcript.segments.length > 0) {
    return (
      <div className="transcript-text">
        {transcript.segments.map((segment, index) => (
          <p key={index}>
            <span className="transcript-time">{formatTimestamp(segment.start)}</span>
            {segment.text}
          </p>
        ))}
      </div>
    );
  }
  return <p className="transcript-text">{transcript.text}</p>;
}

interface RecordingEntryProps {
  recording: RecordingItem;
  playing: { id: string; url: string } | null;
  busy: boolean;
  onPlay: (recording: RecordingItem) => void;
  onDelete: (recording: RecordingItem) => void;
  onSummary: (recording: RecordingItem) => void;
  onTranscript: (recording: RecordingItem) => void;
}

function RecordingEntry({
  recording,
  playing,
  busy,
  onPlay,
  onDelete,
  onSummary,
  onTranscript,
}: RecordingEntryProps) {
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
        <button type="button" className="secondary" onClick={() => onSummary(recording)}>
          Краткое содержание
        </button>
        <button type="button" className="secondary" onClick={() => onTranscript(recording)}>
          Расшифровка
        </button>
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
  const [openCallId, setOpenCallId] = useState<string | null>(null);
  const [summaryRecording, setSummaryRecording] = useState<RecordingItem | null>(null);
  const [transcriptRecording, setTranscriptRecording] = useState<RecordingItem | null>(null);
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
      setSummaryRecording((prev) => (prev?.id === recording.id ? null : prev));
      setTranscriptRecording((prev) => (prev?.id === recording.id ? null : prev));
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
  const openCall = calls.find((call) => call.room_id === openCallId) ?? null;

  const recordingHandlers = (recording: RecordingItem) => ({
    recording,
    playing,
    busy: busyRecordingId === recording.id,
    onPlay: (item: RecordingItem) => void handlePlayRecording(item),
    onDelete: (item: RecordingItem) => void handleDeleteRecording(item),
    onSummary: (item: RecordingItem) => setSummaryRecording(item),
    onTranscript: (item: RecordingItem) => setTranscriptRecording(item),
  });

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
              <li
                className="call-item clickable"
                key={call.room_id}
                role="button"
                tabIndex={0}
                onClick={() => setOpenCallId(call.room_id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    setOpenCallId(call.room_id);
                  }
                }}
              >
                <div className="call-item-head">
                  <strong>{formatDate(call.created_at)}</strong>
                  <span className={`badge ${call.status}`}>
                    {call.status === "active" ? "Идёт сейчас" : "Завершён"}
                  </span>
                </div>
                <div className="call-item-meta">
                  <span className="call-item-meta-item">
                    <span className="call-item-label">Длительность</span>
                    {formatDuration(call.duration_seconds)}
                  </span>
                  <span className="call-item-meta-item">
                    <span className="call-item-label">Участники</span>
                    {call.participants.length > 0
                      ? call.participants.map((p) => p.display_name).join(", ")
                      : "никто не подключался"}
                  </span>
                  {call.has_password && (
                    <span className="call-item-meta-item">Комната с паролем</span>
                  )}
                </div>
                <span className="call-item-hint">
                  {call.recordings.length > 0
                    ? `Записей: ${call.recordings.length} — открыть`
                    : "Записей нет — открыть"}
                </span>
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
              <RecordingEntry key={recording.id} {...recordingHandlers(recording)} />
            ))}
          </ul>
        </div>
      )}

      {openCall && (
        <Modal
          title={`Звонок от ${formatDate(openCall.created_at)}`}
          onClose={() => setOpenCallId(null)}
        >
          <div className="call-item-meta">
            <span>Длительность: {formatDuration(openCall.duration_seconds)}</span>
            <span>
              Участники:{" "}
              {openCall.participants.length > 0
                ? openCall.participants.map((p) => p.display_name).join(", ")
                : "никто не подключался"}
            </span>
            {openCall.has_password && <span>Комната с паролем</span>}
          </div>
          {openCall.recordings.length === 0 ? (
            <p className="call-item-empty">Записей у этого звонка нет.</p>
          ) : (
            <ul className="call-list">
              {openCall.recordings.map((recording) => (
                <RecordingEntry key={recording.id} {...recordingHandlers(recording)} />
              ))}
            </ul>
          )}
        </Modal>
      )}

      {summaryRecording && (
        <Modal title="Краткое содержание" onClose={() => setSummaryRecording(null)}>
          {summaryRecording.summary ? (
            <div className="summary-content">{renderMarkdown(summaryRecording.summary)}</div>
          ) : summaryRecording.summary_status === "processing" ? (
            <p className="call-item-empty">Краткое содержание готовится…</p>
          ) : summaryRecording.summary_status === "failed" ? (
            <p className="error">
              Не удалось подготовить краткое содержание
              {summaryRecording.summary_error ? `: ${summaryRecording.summary_error}` : ""}
            </p>
          ) : (
            <p className="call-item-empty">Краткое содержание пока недоступно.</p>
          )}
        </Modal>
      )}

      {transcriptRecording && (
        <Modal title="Расшифровка" onClose={() => setTranscriptRecording(null)}>
          {transcriptRecording.transcript ? (
            <TranscriptView transcript={transcriptRecording.transcript} />
          ) : transcriptRecording.summary_status === "processing" ? (
            <p className="call-item-empty">Расшифровка готовится…</p>
          ) : (
            <p className="call-item-empty">Расшифровка пока недоступна.</p>
          )}
        </Modal>
      )}
    </div>
  );
}
