"use client";

// Главная панель концепции «линия» (docs/PRODUCT.md ревизия 2026-12-29):
//   - поле «Как хочешь гулять?» (свободный текст, оси через модель);
//   - время — произвольное число минут (5..600) + быстрые чипы-пресеты;
//   - вид прогулки: «Петля» (вернуться к старту) или «До места» (А→Б);
//   - откуда (геолокация по умолчанию, адрес можно поменять) и куда
//     (для «До места» — обязательный адрес);
//   - выдача: линия на карте + метрики + «Другой вариант» + «В путь» +
//     «Поделиться» (?l=).
// Никаких остановок, сценариев-кнопок и системных описаний прогулки.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Loader2, MapPin, Navigation, RefreshCw, Share2 } from "lucide-react";
import { useQuickWalkMapStore } from "@/store/useQuickWalkMapStore";
import { buildLineAction } from "@/actions/line";
import { parseBudgetMinutes } from "@/lib/line/intent";
import { extractModelAxes, warmupIntentModel } from "@/lib/line/intentModel";
import type { LinePlan } from "@/lib/line/types";
import { decodeLineShare, lineShareUrl } from "@/lib/line/shareCodec";
import { AddressInput } from "@/components/ui/AddressInput";
import { RoutePanel } from "@/components/ui/RoutePanel";

/** Быстрые пресеты времени — клик подставляет значение в поле (не потолок). */
const TIME_CHIPS = [15, 30, 45, 60, 90, 120];
const MIN_BUDGET = 5;
const MAX_BUDGET = 600;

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

function normalizeBudget(raw: number): number {
  if (!Number.isFinite(raw)) return 60;
  return Math.round(Math.min(MAX_BUDGET, Math.max(MIN_BUDGET, raw)));
}

type WalkForm = "loop" | "a2b";

export function LinePanel({ isNavigationOpen = false }: { isNavigationOpen?: boolean }) {
  const t = useTranslations("WalkUI");
  const searchParams = useSearchParams();
  const [text, setText] = useState("");
  const [minutes, setMinutes] = useState<number>(60);
  const [minutesText, setMinutesText] = useState("60");
  const [form, setForm] = useState<WalkForm>("loop");
  const [start, setStart] = useState<[number, number] | null>(null);
  const [startLabel, setStartLabel] = useState<string | null>(null);
  const [geoDenied, setGeoDenied] = useState(false);
  const [end, setEnd] = useState<[number, number] | null>(null);
  const [phase, setPhase] = useState<"idle" | "building" | "ready" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [plans, setPlans] = useState<LinePlan[] | null>(null);
  const [planIndex, setPlanIndex] = useState(0);
  const [shareCopied, setShareCopied] = useState(false);
  const [sharedView, setSharedView] = useState(false);
  const requestSeq = useRef(0);
  const lastTextBudgetRef = useRef<number | null>(null);
  const manualMinutesRef = useRef(false);
  const errorRef = useRef<HTMLDivElement | null>(null);
  const endInputRef = useRef<HTMLDivElement | null>(null);

  // Селектор только по действиям: подписка на весь стор ре-рендерила панель
  // на каждое изменение геометрии/фокуса (ревизор).
  const setWalk = useQuickWalkMapStore((s) => s.setWalk);
  const setBuilding = useQuickWalkMapStore((s) => s.setBuilding);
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
    setSharedView(true);
    if (shared.durationMinutes > 0) {
      const m = Math.round(shared.durationMinutes);
      setMinutes(m);
      setMinutesText(String(m));
    }
    setWalk(shared.geometry, "", [], { fit: true, endPoint: shared.loop ? null : shared.geometry[shared.geometry.length - 1] ?? null, isLoop: shared.loop });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Геолокация при первом заходе — старт по умолчанию. В режиме чужой
  // прогулки (?l=) геолокация не нужна: не показываем ошибку «не дали
  // геолокацию» поверх восстановленного маршрута (найдено UX-скептиком).
  // Проверяем сам параметр ?l=, а не sharedView: эффект гидрации меняет
  // состояние после первого рендера, этой же проверки достаточно.
  useEffect(() => {
    if (start) return;
    if (searchParams.get("l")) return;
    getCurrentStart()
      .then((coords) => {
        setStart(coords);
        setStartLabel(t("lineMyLocation"));
        setGeoDenied(false);
      })
      .catch(() => setGeoDenied(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const build = useCallback(async () => {
    if (!start) {
      setGeoDenied(true);
      return;
    }
    if (form === "a2b" && !end) {
      // Раньше сообщение ложилось в error, но phase оставался idle и блок
      // ошибки не рендерился — кнопка «ничего не делала» (UX P0).
      setPhase("error");
      setError(t("lineNeedEnd"));
      requestAnimationFrame(() => endInputRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }));
      return;
    }
    const seq = ++requestSeq.current;
    // Старый результат гаснет на время новой сборки: иначе под переключателем
    // «До места» висели метрики прежней петли (арт-аудит).
    setPhase("building");
    setError(null);
    setPlans(null);
    setPlanIndex(0);
    // Пунктирная зона поиска на карте на время сборки (building-фаза жила в
    // useMapRoute/MapCanvas, но её никто не включал — TV из ревизора).
    setBuilding({
      start,
      radiusMeters: Math.min(3000, Math.max(500, Math.round(((4.5 * 1000 * normalizeBudget(minutes)) / 60 / 2) * 0.9))),
    });
    try {
      let axes: { quiet?: number; courtyard?: number; nature?: number; relief?: "flat" | "any" | "climb" } | undefined;
      if (text.trim()) axes = await extractModelAxes(text);
      const res = await buildLineAction({
        text,
        start,
        axes,
        budgetMinutes: normalizeBudget(minutes),
        end: form === "a2b" ? end ?? undefined : undefined,
      });
      if (seq !== requestSeq.current) return;
      if (!res.ok || !res.plan) {
        setBuilding(null);
        setPhase("error");
        setError(res.error ?? t("lineBuildError"));
        return;
      }
      const all = [res.plan, ...res.plan.alternatives];
      setPlans(all);
      setPlanIndex(0);
      setPhase("ready");
      setWalk(res.plan.geometry, "", [], { fit: true, endPoint: res.plan.loop ? null : res.plan.geometry[res.plan.geometry.length - 1] ?? null, isLoop: res.plan.loop });
    } catch (e) {
      if (seq !== requestSeq.current) return;
      setBuilding(null);
      setPhase("error");
      setError(e instanceof Error ? e.message : t("lineBuildError"));
    }
  }, [start, end, form, text, minutes, t, setWalk, setBuilding]);

  const showPlan = useCallback(
    (index: number) => {
      if (!plans) return;
      const next = plans[index];
      if (!next) return;
      setPlanIndex(index);
      setWalk(next.geometry, "", [], { fit: false, endPoint: next.loop ? null : next.geometry[next.geometry.length - 1] ?? null, isLoop: next.loop });
    },
    [plans, setWalk],
  );

  const nextVariant = useCallback(() => {
    if (!plans || plans.length < 2) return;
    showPlan((planIndex + 1) % plans.length);
  }, [plans, planIndex, showPlan]);

  const onStartSelect = useCallback((coords: [number, number], address: string) => {
    setStart(coords);
    setStartLabel(address);
    setGeoDenied(false);
  }, []);

  const onEndSelect = useCallback((coords: [number, number]) => {
    setEnd(coords);
    setError(null);
  }, []);

  const onMinutesChange = useCallback((raw: string) => {
    setMinutesText(raw);
    const num = Number.parseInt(raw, 10);
    if (Number.isFinite(num)) setMinutes(normalizeBudget(num));
    // Ручная правка поля не должна быть затёрта следующей правкой текста
    // (P1 ревизора: поле времени откатывалось на каждую букву в тексте).
    manualMinutesRef.current = true;
  }, []);

  // Время, сказанное в тексте («45 минут», «полтора часа»), подтягивает поле,
  // но только когда в тексте появилось НОВОЕ время: ручная правка поля
  // сохраняется при редактировании остального текста.
  useEffect(() => {
    const fromText = parseBudgetMinutes(text);
    if (fromText !== null && fromText !== lastTextBudgetRef.current) {
      lastTextBudgetRef.current = fromText;
      manualMinutesRef.current = false;
      setMinutes(fromText);
      setMinutesText(String(fromText));
    }
  }, [text]);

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
    <RoutePanel
      isNavigationOpen={isNavigationOpen}
      phase={phase === "idle" ? "idle" : phase === "building" ? "building" : phase === "ready" ? "ready" : "error"}
    >
      <div className="font-atlas-body text-atlas-ink flex flex-col gap-5">
        {/* Поле намерения */}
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

        {/* Время: произвольное число минут + быстрые пресеты */}
        <div>
          <div className="font-atlas-mono text-[11px] uppercase tracking-wider text-atlas-ink-muted mb-2">
            {t("timeLegend")}
          </div>
          <div className="flex flex-wrap gap-2 mb-2">
            {TIME_CHIPS.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setMinutes(m);
                  setMinutesText(String(m));
                  manualMinutesRef.current = true;
                }}
                className={
                  "rounded-full border px-3 py-1.5 text-sm transition-colors " +
                  (minutes === m
                    ? "bg-atlas-ink text-atlas-paper border-atlas-ink"
                    : "bg-transparent text-atlas-ink border-[#cbbd9f] hover:border-atlas-ink")
                }
              >
                {t("timeChip", { minutes: m })}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="number"
              inputMode="numeric"
              min={MIN_BUDGET}
              max={MAX_BUDGET}
              value={minutesText}
              onChange={(e) => onMinutesChange(e.target.value)}
              onBlur={() => setMinutesText(String(normalizeBudget(minutes)))}
              aria-label={t("lineTimeCustomLabel")}
              className="w-24 rounded-xl border border-[#cbbd9f] bg-[#fbf8ee] px-3 py-2 text-base outline-none focus:border-atlas-ink font-atlas-mono"
            />
            <span className="text-sm text-atlas-ink-muted">{t("lineTimeCustomHint", { min: MIN_BUDGET, max: MAX_BUDGET })}</span>
          </div>
        </div>

        {/* Вид прогулки */}
        <div>
          <div className="font-atlas-mono text-[11px] uppercase tracking-wider text-atlas-ink-muted mb-2">
            {t("lineFormLegend")}
          </div>
          <div className="grid grid-cols-2 gap-2">
            {(["loop", "a2b"] as const).map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setForm(id);
                  // Старый результат не соответствует новой форме — сбрасываем.
                  setPlans(null);
                  setPhase("idle");
                  setError(null);
                }}
                className={
                  "rounded-xl border px-3 py-2 text-sm transition-colors " +
                  (form === id
                    ? "bg-atlas-ink text-atlas-paper border-atlas-ink"
                    : "bg-transparent text-atlas-ink border-[#cbbd9f] hover:border-atlas-ink")
                }
              >
                {id === "loop" ? t("lineFormLoop") : t("lineFormA2B")}
              </button>
            ))}
          </div>
        </div>

        {/* Откуда */}
        <div>
          <div className="font-atlas-mono text-[11px] uppercase tracking-wider text-atlas-ink-muted mb-2 flex items-center gap-1">
            <MapPin size={12} /> {t("lineStartLegend")}
            {startLabel ? <span className="normal-case tracking-normal text-atlas-ink truncate max-w-[65%]"> — {startLabel}</span> : null}
          </div>
          <AddressInput
            placeholder={t("lineStartPlaceholder")}
            onSelect={onStartSelect}
            errorText={geoDenied && !start ? t("lineGeoHelp") : null}
            near={start}
          />
        </div>

        {/* Куда — только для А→Б */}
        {form === "a2b" && (
          <div ref={endInputRef}>
            <div className="font-atlas-mono text-[11px] uppercase tracking-wider text-atlas-ink-muted mb-2 flex items-center gap-1">
              <MapPin size={12} /> {t("lineEndLegend")}
            </div>
            <AddressInput placeholder={t("lineEndPlaceholder")} onSelect={onEndSelect} near={start} />
          </div>
        )}

        {/* Кнопка */}
        <button
          type="button"
          onClick={() => void build()}
          disabled={building || (!start && !sharedView)}
          className="flex items-center justify-center gap-2 rounded-xl bg-atlas-accent px-4 py-3 text-base font-semibold text-white transition-opacity disabled:opacity-50 hover:opacity-90"
        >
          {building ? <Loader2 size={18} className="animate-spin" /> : <Navigation size={18} />}
          {building ? t("lineBuildingCta") : t("lineStartCta")}
        </button>

        {/* Результат */}
        {phase === "ready" && plan && (
          <div className="rounded-xl border border-[#cbbd9f] bg-[#fbf8ee] p-4 flex flex-col gap-3">
            {sharedView && (
              <div className="font-atlas-mono text-[11px] uppercase tracking-wider text-atlas-ink-muted">
                {t("lineSharedBadge")}
              </div>
            )}
            <div className="font-atlas-display text-3xl leading-none">{metrics}</div>
            {!plan.allGatesPass && (
              <div className="text-xs text-atlas-accent">{t("lineBudgetNotice")}</div>
            )}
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
          <div ref={errorRef} className="rounded-xl border border-atlas-accent/40 bg-[#fbf1ea] px-3 py-2.5 text-sm text-atlas-accent">
            {error}
          </div>
        )}
      </div>
    </RoutePanel>
  );
}
