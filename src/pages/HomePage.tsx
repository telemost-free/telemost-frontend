import { FormEvent, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError, createRoom } from "../api/client";

export default function HomePage() {
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      const room = await createRoom(password.trim() || undefined);
      navigate(`/room/${encodeURIComponent(room.id)}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось создать встречу");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="page">
      <form className="card" onSubmit={handleSubmit}>
        <h1>Телемост</h1>
        <p>Видеозвонок 1-на-1 по ссылке. Без регистрации и установки.</p>
        <div className="field">
          <label htmlFor="room-password">Пароль на комнату (необязательно)</label>
          <input
            id="room-password"
            type="text"
            value={password}
            maxLength={128}
            placeholder="Без пароля"
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>
        {error && <p className="error">{error}</p>}
        <button type="submit" disabled={loading}>
          {loading ? "Создание…" : "Создать встречу"}
        </button>
      </form>
    </div>
  );
}
