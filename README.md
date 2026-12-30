# Intelligent Trails

Генератор прогулок: человек пишет своими словами, как хочет гулять («тихо, без
шумных улиц, минут 45») — сайт находит в городе линию по реальным улицам,
которая подходит. Без остановок, гидов и регистрации. Продуктовая логика — в
[docs/PRODUCT.md](docs/PRODUCT.md).

## Структура репозитория

```
/            — Next.js 16 приложение в корне репо (App Router)
docs/        — продуктовая документация (PRODUCT.md — контракт, LINE-PLAN.md — план волны)
legacy/      — исторические поколения: php-frontend/, backend/ — сохранены для истории
.github/     — CI (build+lint+tests) и деплой на VPS
```

## Локальный запуск

```bash
cp .env.example .env.local   # заполни ключи (для «линии» ключи не обязательны)
npm install
npm run dev                  # http://localhost:3000
```

### Переменные окружения

| Переменная | Зачем |
|---|---|
| `MONGODB_URI` | MongoDB (сохранение прогулок, NextAuth-адаптер) |
| `AUTH_SECRET` | Секрет NextAuth v5 (`openssl rand -base64 32`) |
| `YANDEX_CLIENT_ID` / `YANDEX_CLIENT_SECRET` | OAuth Яндекс |
| `NEXT_PUBLIC_YANDEX_API_KEY` | JS API Яндекс.Карт (эксперт-режим) |

Движок «линия» работает без ключей вообще: улицы и природа — публичный
Overpass (kumi.systems / openstreetmap.fr), геокодинг — Photon/Nominatim,
высоты — Open-Meteo. ORS и OSRM в новой концепции не используются.

## Как это работает (главный сценарий)

Главный экран `/`: карта + одно поле **«Куда и как гулять?»** + чипы времени.

```
текст → разбор на оси (регулярки: время, темп, А→Б; модель в браузере
       e5-small ~118 МБ: тишина, дворы, природа, рельеф)
     → Overpass: way["highway"] + вода/зелень (bbox вокруг старта)
     → граф улиц, веса рёбер по осям (шум/двор/природа/рельеф)
     → Dijkstra + петля через розу вейпоинтов (или А→Б)
     → гейты (бюджет ±15%, без повтора улиц, длина) → линия на карте
```

Выдача: линия на карте + метрики (время · дистанция) + «В путь» (режим
прогулки на карте: слежение, пройденный участок, остаток) + «Яндекс.Карты»
(внешняя ссылка) + «Другой вариант». Никаких остановок, карточек и таймлайнов.

## Стек

- **Next.js 16** (App Router, React Compiler, Server Actions) + React 19
- **Tailwind CSS 4**, zustand, next-intl (ru/en — локаль в cookie)
- Карта: MapLibre (главный сценарий; OpenFreeMap positron, перекрашенный в
  палитру «картографический атлас») + Яндекс.Карты (эксперт-режим)
- Разбор намерения: `@huggingface/transformers` (multilingual-e5-small q8,
  RU+EN) в браузере, ленивая загрузка
- MongoDB (история), next-auth v5 (Yandex OAuth + credentials)

## Команды

```bash
npm run dev      # разработка
npm run build    # production-сборка
npm run lint     # eslint
npm test         # vitest (юнит-тесты)
```

Живые сетевые тесты (`*.integration.test.*`) исключены из дефолтного прогона —
запускать вручную: `npx vitest run --include "**/*.integration.test.*"`.

## Движок «линия»

- Контракт продукта — [docs/PRODUCT.md](docs/PRODUCT.md) (ревизия 2026-12-29)
- План волны и архитектура — [docs/LINE-PLAN.md](docs/LINE-PLAN.md)
- Код: `src/lib/line/` (types, geo, graph, weights, overpass, route, intent,
  intentModel, ordering, sheet), экшен `src/actions/line.ts`, панель
  `src/components/features/line/LinePanel.tsx`, дизайн — `globals.css` +
  `src/components/map/maplibre/style.ts` (палитра ATLAS).
