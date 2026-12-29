"use client";

// Главная панель новой концепции «линия» (docs/PRODUCT.md ревизия 2026-12-29):
// одно поле «Как хочешь гулять?» + чипы времени + кнопка. Выдача — линия на
// карте + метрики (время, дистанция) + «Другой вариант» + «В путь».
// Никаких остановок, сценариев-кнопок и системных описаний прогулки.
//
// Разбор свободного текста: регулярки (время/темп/форма) + осмысловые оси
// через клиентскую embedding-модель (intentModel.ts) — при фокусе поле
// начинает тихо грузить модель (~118 МБ, HF CDN, кэш браузера).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Loader2, MapPin, Navigation, RefreshCw, Share2 } from "lucide-react";
import { useQuickWalkMapStore } from "@/store/useQuickWalkMapStore";
import { buildLineAction } from "@/actions/line";
import { extractModelAxes, warmupIntentModel } from "@/lib/line/intentModel";
import type { LinePlan } from "@/lib/line/types";
import { decodeLineShare, lineShareUrl } from "@/lib/line/shareCodec";
import { AddressInput } from "@/components/ui/AddressInput";
import { RoutePanel } from "@/components/ui/RoutePanel";

const TIME_CHIPS: { minutes: number; key: string }[] = [
  { minutes: 30, key: "time30" },
  { minutes: 45, key: "lineTime45" },
  { minutes: 60, key: "time60" },
  { minutes: 90, key: "time90" },
];

function sampleForMaps(geometry: [number, number][], max = 10): [number, number][] {
  if (geometry.length <= max) return geometry;
  const out: [number, number][] = [];
  for (let i = 0; i < max; i++) {
    out.push(geometry[Math.round((i * (geometry.length - 1)) / (max - 1))]);
  }
  return out;
}

function yandexUrl(geometry: [number, number][]): string {
  const pts = sampleForMaps(geometry)
    .map(([lat, lng]) => `${lat.toFixed(5)},${lng.toFixed(5)}`)
    .join("~");
  return `https://yandex.ru/maps/?mode=routes&rtext=${pts}&rtt=pd`;
}

function getCurrentStart(): Promise<[number, number]> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new Error("geolocation-unavailable"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve([pos.coords.latitude, pos.coords.longitude]),
      () => reject(new Error("geolocation-denied")),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 120000 },
    );
  });
}

export function LinePanel({ isNavigationOpen = false }: { isNavigationOpen?: boolean }) {
  const t = useTranslations("WalkUI");
  const locale = useLocale();
  const searchParams = useSearchParams();
  const [text, setText] = useState("");
  const [minutes, setMinutes] = useState<number>(60);
  const [start, setStart] = useState<[number, number] | null>(null);
  const [needsAddress, setNeedsAddress] = useState(false);
  const [phase, setPhase] = useState<"idle" | "building" | "ready" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [plans, setPlans] = useState<LinePlan[] | null>(null);
  const [planIndex, setPlanIndex] = useState(0);
  const [shareCopied, setShareCopied] = useState(false);
  const requestSeq = useRef(0);

  const mapStore = useQuickWalkMapStore();
  const plan = plans && planIndex < plans.length ? plans[planIndex] : null;

  // Гидрация чужой прогулки по ссылке ?l= (принцип 4 PRODUCT.md «Ссылка = маршрут»):
  // план восстановлен из строки без сети — карта и метрики сразу.
  useEffect(() => {
    const raw = searchParams.get("l");
    if (!raw) return;
    const shared = decodeLineShare(raw);
    if (!shared) return;
    setPlans([shared, ...shared.alternatives]);
    setPlanIndex(0);
    setPhase("ready");
    mapStore.setWalk(shared.geometry, "", [], { fit: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Геолокация при первом заходе — старт по умолчанию.
  useEffect(() => {
    if (start) return;
    getCurrentStart()
      .then((coords) => setStart(coords))
      .catch(() => setNeedsAddress(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const build = useCallback(
    async (withModel: boolean) => {
      if (!start) {
        setNeedsAddress(true);
        return;
      }
      const seq = ++requestSeq.current;
      setPhase("building");
      setError(null);
      try {
        let axes: { quiet?: number; courtyard?: number; nature?: number; relief?: "flat" | "any" | "climb" } | undefined;
        if (withModel && text.trim()) {
          axes = await extractModelAxes(text);
        }
        const res = await buildLineAction({ text, start, axes, budgetMinutes: minutes });
        if (seq !== requestSeq.current) return;
        if (!res.ok || !res.plan) {
          setPhase("error");
          setError(res.error ?? t("lineBuildError"));
          return;
        }
        const all = [res.plan, ...res.plan.alternatives];
        setPlans(all);
        setPlanIndex(0);
        setPhase("ready");
        mapStore.setWalk(res.plan.geometry, "", [], { fit: true });
        // eslint-disable-next-line react-hooks/exhaustive-deps
      } catch (e) {
        if (seq !== requestSeq.current) return;
        setPhase("error");
        setError(e instanceof Error ? e.message : t("lineBuildError"));
      }
    },
    [start, text, minutes, t, mapStore],
  );

  const showPlan = useCallback(
    (index: number) => {
      if (!plans) return;
      const next = plans[index];
      if (!next) return;
      setPlanIndex(index);
      mapStore.setWalk(next.geometry, "", [], { fit: false });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [plans, mapStore],
  );

  const nextVariant = useCallback(() => {
    if (!plans || plans.length < 2) return;
    showPlan((planIndex + 1) % plans.length);
  }, [plans, planIndex, showPlan]);

  const onAddressSelect = useCallback((coords: [number, number], _text: string) => {
    setStart(coords);
    setNeedsAddress(false);
  }, []);

  const metrics = useMemo(() => {
    if (!plan) return null;
    const distKm = plan.distanceMeters / 1000;
    const dist =
      distKm >= 1
        ? `${distKm.toFixed(1)} ${t("lineUnitKm")}`
        : `${Math.round(plan.distanceMeters)} ${t("lineUnitM")}`;
    const mins = Math.round(plan.durationMinutes);
    return `${mins} ${t("minutesUnit")} · ${dist}`;
  }, [plan, t]);

  const shareLink = useCallback(async () => {
    if (!plan) return;
    const url = lineShareUrl(plan, window.location.origin);
    try {
      await navigator.clipboard.writeText(url);
      setShareCopied(true);
      window.setTimeout(() => setShareCopied(false), 1600);
    } catch {
      window.prompt(t("lineShareCopy"), url);
    }
  }, [plan, t]);

  const building = phase === "building";

  return (
    <RoutePanel isNavigationOpen={isNavigationOpen} phase={phase === "idle" ? "idle" : phase === "building" ? "building" : phase === "ready" ? "ready" : "error"}>
      <div className="font-atlas-body text-atlas-ink flex flex-col gap-5">
        {/* Поле намерения — единственный обязательный вход */}
        <div>
          <label className="font-atlas-display text-2xl leading-tight block mb-1">
            {t("lineScreenTitle")}
          </label>
          <p className="text-sm text-atlas-ink-muted mb-3">{t("lineScreenSubtitle")}</p>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onFocus={() => warmupIntentModel()}
            placeholder={t("linePlaceholder")}
            rows={2}
            className="w-full rounded-xl border border-[#cbbd9f] bg-[#fbf8ee] px-3 py-2.5 text-base outline-none focus:border-atlas-ink transition-colors resize-none font-atlas-body"
          />
        </div>

        {/* Время: чипы */}
        <div>
          <div className="font-atlas-mono text-[11px] uppercase tracking-wider text-atlas-ink-muted mb-2">
            {t("timeLegend")}
          </div>
          <div className="flex flex-wrap gap-2">
            {TIME_CHIPS.map((chip) => (
              <button
                key={chip.minutes}
                type="button"
                onClick={() => setMinutes(chip.minutes)}
                className={
                  "rounded-full border px-3.5 py-1.5 text-sm transition-colors " +
                  (minutes === chip.minutes
                    ? "bg-atlas-ink text-atlas-paper border-atlas-ink"
                    : "bg-transparent text-atlas-ink border-[#cbbd9f] hover:border-atlas-ink")
                }
              >
                {t(chip.key)}
              </button>
            ))}
          </div>
        </div>

        {/* Старт: адрес, если геолокацию не дали */}
        {needsAddress && (
          <div>
            <div className="font-atlas-mono text-[11px] uppercase tracking-wider text-atlas-ink-muted mb-2 flex items-center gap-1">
              <MapPin size={12} /> {t("lineStartLegend")}
            </div>
            <AddressInput placeholder={t("lineStartPlaceholder")} onSelect={onAddressSelect} />
          </div>
        )}

        {/* Кнопка */}
        <button
          type="button"
          onClick={() => void build(true)}
          disabled={building || (!start && !needsAddress)}
          className="flex items-center justify-center gap-2 rounded-xl bg-atlas-accent px-4 py-3 text-base font-semibold text-white transition-opacity disabled:opacity-50 hover:opacity-90"
        >
          {building ? <Loader2 size={18} className="animate-spin" /> : <Navigation size={18} />}
          {building ? t("lineBuildingCta") : t("lineStartCta")}
        </button>

        {/* Результат: метрики + другой вариант + в путь */}
        {phase === "ready" && plan && (
          <div className="rounded-xl border border-[#cbbd9f] bg-[#fbf8ee] p-4 flex flex-col gap-3">
            <div className="font-atlas-display text-3xl leading-none">{metrics}</div>
            <div className="flex gap-2">
              {plans && plans.length > 1 && (
                <button
                  type="button"
                  onClick={nextVariant}
                  className="flex items-center gap-1.5 rounded-full border border-[#cbbd9f] px-3 py-1.5 text-sm hover:border-atlas-ink transition-colors"
                >
                  <RefreshCw size={14} /> {t("lineAnotherVariant")}
                  <span className="font-atlas-mono text-[11px] text-atlas-ink-muted">
                    {planIndex + 1}/{plans.length}
                  </span>
                </button>
              )}
              <a
                href={yandexUrl(plan.geometry)}
                target="_blank"
                rel="noopener noreferrer"
                className="ml-auto flex items-center gap-1.5 rounded-full bg-atlas-ink px-4 py-1.5 text-sm text-atlas-paper transition-opacity hover:opacity-90"
              >
                {t("lineGoCta")}
              </a>
            </div>
            <button
              type="button"
              onClick={() => void shareLink()}
              className="flex items-center gap-1.5 self-start rounded-full border border-[#cbbd9f] px-3 py-1.5 text-sm text-atlas-ink-muted hover:border-atlas-ink hover:text-atlas-ink transition-colors"
            >
              <Share2 size={14} /> {shareCopied ? t("lineShareCopied") : t("lineShare")}
            </button>
          </div>
        )}

        {phase === "error" && error && (
          <div className="rounded-xl border border-atlas-accent/40 bg-[#fbf1ea] px-3 py-2.5 text-sm text-atlas-accent">
            {error}
          </div>
        )}
      </div>
    </RoutePanel>
  );
}
