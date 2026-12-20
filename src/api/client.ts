export const API_URL = (import.meta.env.VITE_API_URL ?? "").replace(/\/+$/, "");

export interface RoomInfo {
  id: string;
  has_password: boolean;
  max_participants: number;
  created_at: string;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      ...init,
    });
  } catch {
    throw new ApiError(0, "Не удалось соединиться с сервером");
  }
  if (!response.ok) {
    let message = "Ошибка сервера";
    try {
      const data = await response.json();
      if (data && typeof data.detail === "string") {
        message = data.detail;
      }
    } catch {}
    throw new ApiError(response.status, message);
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return response.json() as Promise<T>;
}

export function createRoom(password?: string): Promise<RoomInfo> {
  return request<RoomInfo>("/api/rooms", {
    method: "POST",
    body: JSON.stringify(password ? { password } : {}),
  });
}

export function getRoom(roomId: string): Promise<RoomInfo> {
  return request<RoomInfo>(`/api/rooms/${encodeURIComponent(roomId)}`);
}

export async function checkRoomPassword(roomId: string, password: string): Promise<boolean> {
  const result = await request<{ valid: boolean }>(
    `/api/rooms/${encodeURIComponent(roomId)}/password-check`,
    { method: "POST", body: JSON.stringify({ password }) },
  );
  return result.valid;
}

interface IceServerInfo {
  urls: string[];
  username: string | null;
  credential: string | null;
}

export async function getIceServers(): Promise<RTCIceServer[]> {
  const data = await request<{ ice_servers: IceServerInfo[] }>("/api/ice-servers");
  return data.ice_servers.map((server) => ({
    urls: server.urls,
    ...(server.username ? { username: server.username } : {}),
    ...(server.credential ? { credential: server.credential } : {}),
  }));
}

export function roomWebSocketUrl(roomId: string): string {
  const url = API_URL ? new URL(API_URL) : new URL(window.location.origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = `/ws/rooms/${encodeURIComponent(roomId)}`;
  url.search = "";
  return url.toString();
}

export interface UserInfo {
  id: number;
  display_name: string;
  email: string | null;
  avatar_url: string | null;
}

export interface CallParticipant {
  display_name: string;
  joined_at: string;
  left_at: string | null;
}

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
}

export interface Transcript {
  language: string | null;
  duration: number | null;
  text: string;
  segments: TranscriptSegment[];
}

export interface CallHistoryItem {
  room_id: string;
  created_at: string;
  has_password: boolean;
  status: "active" | "finished";
  duration_seconds: number;
  participants: CallParticipant[];
  recordings: RecordingItem[];
}

export function yandexLoginUrl(): string {
  return `${API_URL}/api/auth/yandex/login`;
}

export async function getMe(): Promise<UserInfo | null> {
  try {
    return await request<UserInfo>("/api/auth/me");
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return null;
    throw err;
  }
}

export function logout(): Promise<void> {
  return request<void>("/api/auth/logout", { method: "POST" });
}

export async function getCallHistory(): Promise<CallHistoryItem[]> {
  const data = await request<{ calls: CallHistoryItem[] }>("/api/account/calls");
  return data.calls;
}

export interface RecordingItem {
  id: string;
  room_id: string;
  status: string;
  content_type: string | null;
  size_bytes: number;
  created_at: string;
  uploaded_at: string | null;
  transcript: Transcript | null;
  summary: string | null;
  summary_status: "none" | "processing" | "done" | "failed";
  summary_error: string | null;
  summary_updated_at: string | null;
}

export interface RecordingCreated extends RecordingItem {
  upload_url: string;
  upload_expires_in_seconds: number;
}

export interface RecordingDownloadUrl {
  url: string;
  expires_in_seconds: number;
}

export function createRecording(roomId: string, contentType?: string): Promise<RecordingCreated> {
  return request<RecordingCreated>("/api/recordings", {
    method: "POST",
    body: JSON.stringify({ room_id: roomId, content_type: contentType ?? null }),
  });
}

export function completeRecording(recordingId: string): Promise<RecordingItem> {
  return request<RecordingItem>(
    `/api/recordings/${encodeURIComponent(recordingId)}/complete`,
    { method: "POST" },
  );
}

export async function getRecordings(): Promise<RecordingItem[]> {
  const data = await request<{ recordings: RecordingItem[] }>("/api/recordings");
  return data.recordings;
}

export function getRecordingDownloadUrl(recordingId: string): Promise<RecordingDownloadUrl> {
  return request<RecordingDownloadUrl>(
    `/api/recordings/${encodeURIComponent(recordingId)}/download`,
  );
}

export function deleteRecording(recordingId: string): Promise<void> {
  return request<void>(`/api/recordings/${encodeURIComponent(recordingId)}`, {
    method: "DELETE",
  });
}

// Загрузка файла записи напрямую в MinIO по presigned-URL.
// fetch с credentials и Content-Type здесь не подходит: бакет отдаёт свою подпись,
// поэтому шлём «сырой» PUT без лишних заголовков.
export async function uploadRecordingBlob(
  uploadUrl: string,
  blob: Blob,
  contentType?: string,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(uploadUrl, {
      method: "PUT",
      body: blob,
      headers: contentType ? { "Content-Type": contentType } : undefined,
    });
  } catch {
    throw new ApiError(0, "Не удалось соединиться с хранилищем записей");
  }
  if (!response.ok) {
    throw new ApiError(response.status, "Не удалось загрузить запись");
  }
}
