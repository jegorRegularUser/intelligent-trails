# Деплой и Vercel

Продакшн: https://jegors-intelligent-trails.vercel.app (Vercel, проект `intelligent-trails`).

## Починка сборки на Vercel (2026-12-29)

Vercel падал с ошибкой:

```
The specified Root Directory "next-app" does not exist. Please update your Project Settings.
```

Причина: в настройках проекта Vercel остался Root Directory `next-app` — так лежал Next.js до переезда приложения в корень репозитория (коммит `dbd00de` «Next в корне репо, legacy/ для истории»).

**Исправление — только в дашборде Vercel** (в `vercel.json` ключа `rootDirectory` нет, проверено по докам):

1. Vercel → проект `intelligent-trails` → Settings → General → Root Directory.
2. Очистить поле (корень репозитория) → Save.
3. Deployments → Redeploy последнего коммита `main` (или дождаться авто-деплоя следующего пуша).

После этого на проде должна появиться панель «Куда и как гулять?» (в старом билде — «Прогулка рядом»).

`vercel.json` в корне задаёт `framework: nextjs`, `installCommand: npm ci`, `buildCommand: npm run build`.

## Переменные окружения Vercel

Движок «линия» работает без ключей (Overpass, Photon, Open-Meteo — публичные).
Для входа/истории на проде нужны те же переменные, что в `.env.example`:
`MONGODB_URI`, `AUTH_SECRET`, `YANDEX_CLIENT_ID`, `YANDEX_CLIENT_SECRET`,
`NEXT_PUBLIC_YANDEX_API_KEY` (последние — только для экспертного режима на Яндекс.Картах).
