import { FormEvent, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError, createRoom, getMe, UserInfo, yandexLoginUrl } from "../api/client";

export default function HomePage() {
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [user, setUser] = useState<UserInfo | null>(null);
  const [userLoaded, setUserLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getMe()
      .then((current) => {
        if (cancelled) return;
        setUser(current);
      })
      .catch(() => {
        // гость: просто не показываем блок пользователя
      })
      .finally(() => {
        if (!cancelled) setUserLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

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
        {userLoaded && (
          <div className="auth-box">
            {user ? (
              <p className="hint">
                Вы вошли как <strong>{user.display_name || user.email || "Пользователь"}</strong>
                {" · "}
                <Link to="/account">Личный кабинет</Link>
              </p>
            ) : (
              <p className="hint">
                <a href={yandexLoginUrl()}>Войти через Яндекс</a>, чтобы сохранять историю встреч.
              </p>
            )}
          </div>
        )}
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
