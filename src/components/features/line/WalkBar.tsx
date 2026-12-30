"use client";

// src/components/features/line/WalkBar.tsx
// Компактная панель режима «В путь»: идём по линии прямо на карте (не уводим
// в Яндекс). Показывает прогресс по линии от watchPosition (пройдено/осталось),
// кнопки: «Яндекс.Карты» (внешняя ссылка, отдельная кнопка), «За мной»
// (вернуть следование камеры после ручного жеста) и «Завершить».
// Ошибка геолокации — честное сообщение и «Повторить» (новая сессия слежения).

import { useLocale, useTranslations } from "next-intl";
import { ExternalLink, LocateFixed, Loader2, Square } from "lucide-react";
import { useQuickWalkMapStore } from "@/store/useQuickWalkMapStore";
import { formatDistance } from "@/lib/line/format";
import { yandexRouteUrl } from "@/lib/line/export";
import type { LinePlan } from "@/lib/line/types";

export function WalkBar({ plan }: { plan: LinePlan }) {
  const t = useTranslations("WalkUI");
  const locale = useLocale();
  const walking = useQuickWalkMapStore((s) => s.walking);
  const progress = useQuickWalkMapStore((s) => s.walkProgress);
  const walkError = useQuickWalkMapStore((s) => s.walkError);
  const follow = useQuickWalkMapStore((s) => s.follow);
  const stopWalk = useQuickWalkMapStore((s) => s.stopWalk);
  const startWalk = useQuickWalkMapStore((s) => s.startWalk);
  const setFollow = useQuickWalkMapStore((s) => s.setFollow);
  if (!walking) return null;

  const kmUnit = t("lineUnitKm");
  const mUnit = t("lineUnitM");
  const yandexHref = yandexRouteUrl(plan.geometry);

  return (
    <div
      role="region"
      aria-label={t("lineWalkBarLabel")}
      className="fixed bottom-0 left-0 right-0 z-50 rounded-t-3xl border-t border-[#cbbd9f] bg-atlas-paper pl-5 pr-14 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pt-4 shadow-[0_-10px_40px_rgba(0,0,0,0.12)] md:left-6 md:bottom-6 md:right-auto md:pr-5 md:w-[420px] md:rounded-3xl md:border md:shadow-float"
    >
      <div className="font-atlas-body text-atlas-ink flex flex-col gap-3">
        {/* Прогресс-полоса: доля пройденного по линии */}
        <div className="h-1 w-full overflow-hidden rounded-full bg-[#e3d5b4]" aria-hidden>
          <div
            className="h-full rounded-full bg-atlas-accent transition-[width] duration-500"
            style={{ width: `${Math.round(Math.min(1, Math.max(0, progress?.fraction ?? 0)) * 100)}%` }}
          />
        </div>

        {walkError && !progress ? (
          <p className="text-sm text-atlas-accent">{t("lineWalkGeoError")}</p>
        ) : !progress ? (
          <p className="flex items-center gap-2 text-sm text-atlas-ink-muted">
            <Loader2 size={16} className="animate-spin" /> {t("lineWalkLocating")}
          </p>
        ) : progress.finished ? (
          <div className="flex items-baseline justify-between gap-3">
            <span className="font-atlas-display text-3xl leading-none">{t("lineWalkFinished")}</span>
            <span className="text-xs text-atlas-ink-muted">
              {t("lineWalkDoneOf", {
                done: formatDistance(progress.alongMeters, locale, kmUnit, mUnit),
                total: formatDistance(progress.totalMeters, locale, kmUnit, mUnit),
              })}
            </span>
          </div>
        ) : (
          <div className="flex flex-col gap-0.5">
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-atlas-display text-3xl leading-none">
                {t("lineWalkRemaining", { minutes: Math.max(1, Math.round(progress.remainingMinutes)) })}
              </span>
            </div>
            <span className="text-xs text-atlas-ink-muted">
              {t("lineWalkDoneOf", {
                done: formatDistance(progress.alongMeters, locale, kmUnit, mUnit),
                total: formatDistance(progress.totalMeters, locale, kmUnit, mUnit),
              })}
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={yandexHref}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 rounded-full border border-[#cbbd9f] px-3 py-1.5 text-sm hover:border-atlas-ink transition-colors"
          >
            <ExternalLink size={14} /> {t("lineYandexCta")}
          </a>
          {walkError && !progress && (
            <button
              type="button"
              onClick={() => startWalk()}
              className="rounded-full border border-atlas-ink px-3 py-1.5 text-sm hover:opacity-80 transition-opacity"
            >
              {t("lineWalkRetry")}
            </button>
          )}
          {progress && !walkError && !follow && (
            <button
              type="button"
              onClick={() => setFollow(true)}
              className="flex items-center gap-1.5 rounded-full border border-[#cbbd9f] px-3 py-1.5 text-sm hover:border-atlas-ink transition-colors"
            >
              <LocateFixed size={14} /> {t("lineWalkFollow")}
            </button>
          )}
          <button
            type="button"
            onClick={() => stopWalk()}
            className="ml-auto flex items-center gap-1.5 rounded-full bg-atlas-ink px-4 py-1.5 text-sm text-atlas-paper transition-opacity hover:opacity-90"
          >
            <Square size={12} /> {t("lineWalkStop")}
          </button>
        </div>
      </div>
    </div>
  );
}
