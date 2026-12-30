// src/components/map/maplibre/useMapPins.tsx
// Лица брендовых пинов (docs/ux-human-wave.md M1): старт — тёмный брендовый
// кружок с Footprints, остановки — иконка вида (те же 9 lucide, что в
// таймлайне) + номер в белом бейдже.
//
// ПОЧЕМУ ПИНЫ — React-оверлей, а не maplibre-маркеры: маркер забирает элемент
// в пан канвы (reparent), и React reconciliation на следующем обновлении падает
// с insertBefore NotFoundError (ловилось живьём на клике по пину). Оверлей
// рендерится обычным React-деревом поверх канвы, позиции даёт map.project на
// move-тиках канвы (MapCanvas); юзер-точка «вы здесь» остаётся императивным
// маркером — её элемент создаётся вне React.
"use client";

import { useEffect, useRef } from "react";
import { Marker } from "maplibre-gl";
import type { Map as MaplibreMap } from "maplibre-gl";
import { Flag, Footprints } from "lucide-react";

/** Лицо финального пина (А→Б): киноварный кружок с флажком. */
export function FinishPinFace({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <div className="flex h-9 w-9 items-center justify-center rounded-full bg-atlas-accent text-white shadow-md ring-2 ring-white">
        <Flag size={16} />
      </div>
      {label ? (
        <span className="rounded-full bg-[#fbf8ee]/95 px-2 py-0.5 text-[11px] font-semibold text-atlas-ink shadow-sm ring-1 ring-[#cbbd9f]">
          {label}
        </span>
      ) : null}
    </div>
  );
}

export function StartPinFace({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <div className="flex h-9 w-9 items-center justify-center rounded-full bg-atlas-ink text-white shadow-md ring-2 ring-white">
        <Footprints size={16} />
      </div>
      {label ? (
        <span className="rounded-full bg-[#fbf8ee]/95 px-2 py-0.5 text-[11px] font-semibold text-atlas-ink shadow-sm ring-1 ring-[#cbbd9f]">
          {label}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Точка «вы здесь» (M1.2): императивный маркер вне React (DOM один на сессию),
 * двигается напрямую — геолокация приходит эффектом, а не деревом.
 */
export function useMapUserPin(
  map: MaplibreMap | null,
  userLocation: [number, number] | null,
): void {
  const markerRef = useRef<Marker | null>(null);
  useEffect(() => {
    if (!map || !userLocation) return;
    if (!markerRef.current) {
      const element = document.createElement("div");
      // Атлас: точка «вы здесь» — синька #1d6fa5 с бумажным кольцом (раньше
      // sky-500 из старой палитры). В режиме «В путь» это позиция человека.
      element.className =
        "h-3.5 w-3.5 rounded-full bg-atlas-accent2 ring-[3px] ring-[#f4efe2] shadow-md walk-pin-user";
      markerRef.current = new Marker({ element, anchor: "center" })
        .setLngLat([userLocation[1], userLocation[0]])
        .addTo(map);
      return;
    }
    markerRef.current.setLngLat([userLocation[1], userLocation[0]]);
  }, [map, userLocation]);
  // Размонтирование канвы — точка уходит вместе с картой (map.remove).
}
