# Telemost Frontend

Фронтенд сервиса видеоконференций Telemost: вход по ссылке без регистрации, лобби с выбором устройств, прямой WebRTC-звонок 1-на-1 по сигнальному WebSocket. Полное ТЗ — в соседнем репозитории `telemost` (`telemost-tz.md`).

## Ограничения v1

- Не более 2 участников в комнате (лимит `max_participants` задаётся комнатой на сервере).
- Длительность встречи не ограничена.
- Запись встречи — только аудио (в этом срезе ещё не реализовано).
- Хранение записей — 7 дней (в этом срезе ещё не реализовано).
- Интерфейс только на русском языке; Firefox не поддерживается.

## Стек

- Vite + React 18 + TypeScript, react-router-dom
- WebRTC (P2P), предпочтительный видеокодек VP8
- Сигналинг: WebSocket, JSON-протокол бэкенда

## Запуск

1. Установить зависимости:

```bash
npm install
```

2. Убедиться, что бэкенд запущен на `http://localhost:8000` и его `CORS_ORIGINS` содержит `http://localhost:5173` (значение по умолчанию).

3. Запустить dev-сервер:

```bash
npm run dev
```

Приложение откроется на `http://localhost:5173` (порт фиксирован, `strictPort: true`).

Адрес бэкенда задаётся переменной окружения `VITE_API_URL`, по умолчанию `http://localhost:8000`. Можно положить в `.env.local`:

```
VITE_API_URL=http://localhost:8000
```

Сборка: `npm run build`.

## Структура

```
src/
  main.tsx             точка входа, BrowserRouter
  App.tsx              маршруты: / и /room/:id
  styles.css           стили
  api/client.ts        REST-клиент комнат и вычисление URL WebSocket
  lib/signaling.ts     типы сообщений сигналинга и отправка
  lib/webrtc.ts        ICE-серверы (публичный STUN) и предпочтение VP8
  lib/sound.ts         звуковой сигнал входа участника (WebAudio)
  pages/HomePage.tsx   создание встречи с опциональным паролем
  pages/RoomPage.tsx   загрузка комнаты, проверка пароля, лобби, звонок
  components/Lobby.tsx выбор камеры/микрофона/динамиков, превью, вход
  components/Call.tsx  WebSocket-сигналинг, WebRTC-пиры, сетка, управление
```

## Протокол и принятые соглашения

Используется протокол бэкенда из `telemost-backend/README.md`: REST `POST /api/rooms`, `GET /api/rooms/{id}`, `POST /api/rooms/{id}/password-check`; WebSocket `ws(s)://<host>/ws/rooms/{room_id}` с JSON-сообщениями `type`: `join`, `offer`, `answer`, `ice-candidate`, `leave` и ответами `joined`, `participant-joined`, `participant-left`, `error`.

Правило инициатора: SDP offer отправляет тот, кто **вошёл позже**. После `joined` клиент получает список уже находящихся в комнате участников (`participants`) и создаёт `RTCPeerConnection` и offer каждому из них по `participant_id`. Уже присутствующие участники получают `participant-joined`, пира и offer не создают, а ждут входящий `offer` и отвечают `answer`. Правило не завязано на число участников: пиры хранятся в `Map` по `participant_id`, сообщения адресуются явным полем `to`.

ICE-кандидаты, пришедшие до установки remote description, складываются в очередь и применяются после `setRemoteDescription`.

## Проверка

`npm install`, `npx tsc --noEmit`, `npm run build` проходят. Dev-сервер отдаёт HTTP 200 на `/`.

Живой звонок двух браузеров end-to-end не проверялся: для бэкенда нужны PostgreSQL (Docker) и запущенный FastAPI-сервер. Для ручной проверки нужно поднять `telemost-backend` (`docker compose up -d postgres`, `uvicorn app:app --reload --port 8000`), открыть встречу в двух окнах/браузерах, разрешить камеру и микрофон и проверить появление второго участника и взаимное видео/звук.
