"use client";

// src/components/map/maplibre/MapCanvas.tsx
// Канва главного сценария «линия» на maplibre: геолокация, пин «вы здесь»,
// линия прогулки из useQuickWalkMapStore (данные задаёт LinePanel), стартовый
// пин, пикер точек (эксперт-режим), язык подписей. Эксперт-режим остаётся на
// Яндексе — переключение стеков решает RouteMapLoader по mapStack.shouldRenderMaplibre.
//
// Ревизия 2026-12-29 (docs/PRODUCT.md «линия»): пины-остановки и карточки
// остановок удалены вместе с POI-конвейером — прогулка это линия, а не места.
//
// Честная деградация (M7): тайлы не загрузились — серая канва + плашка
// «Карта недоступна»; WebGL недоступен — канва не рендерится вовсе, панель
// разворачивается на весь экран (useMapStatusStore).
import { useCallback, useEffect, useRef, useState } from "react";
import { Map as MaplibreMap, setWorkerUrl } from "maplibre-gl";
import type { MapMouseEvent } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useTranslations } from "next-intl";
import { Compass } from "lucide-react";
import { useRouteStore } from "@/store/useRouteStore";
import { useQuickWalkMapStore } from "@/store/useQuickWalkMapStore";
import { useMapStatusStore } from "@/store/useMapStatusStore";
import { usePreferences } from "@/contexts/PreferencesContext";
import { reverseGeocode } from "@/actions/geocoder";
import type { Coordinates } from "@/types/map";
import type { FormWaypoint } from "@/store/useRouteStore";
import { loadStyleOrFallback } from "./style";
import { useMapRoute } from "./useMapRoute";
import { FinishPinFace, StartPinFace, useMapUserPin } from "./useMapPins";
import { useMapLocale } from "./useMapLocale";

/** Окно ожидания первого успешного рендера тайлов до плашки недоступности (M7). */
const TILE_AVAILABILITY_WINDOW_MS = 8000;

/**
 * Воркер maplibre v6 резолвится через import.meta.url бандла — после упаковки
 * Next/Turbopack путь «./maplibre-gl-worker.mjs» уходит в чанки, fetch воркера
 * падает и канва навсегда остаётся без тайлов. Явный путь на копию воркера
 * в public/ui (обновлять вместе с dep) чинит резолв на любом бандлере.
 */
setWorkerUrl("/ui/maplibre-gl-worker.mjs");

export function MapCanvas() {
  const { mapLocale } = usePreferences();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [map, setMap] = useState<MaplibreMap | null>(null);
  const [styleLoaded, setStyleLoaded] = useState(false);
  const setStatus = useMapStatusStore((s) => s.setStatus);
  const resetStatus = useMapStatusStore((s) => s.reset);

  // Геолокация при монтировании (M1.1): bias подсказок AddressInput опирается
  // на useRouteStore.userLocation — тот же контракт, что у RouteMap.
  const setStoreUserLocation = useRouteStore((s) => s.setUserLocation);
  const [userLocation, setUserLocation] = useState<Coordinates | null>(null);

  useEffect(() => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const coords: Coordinates = [position.coords.latitude, position.coords.longitude];
        setUserLocation(coords);
        setStoreUserLocation(coords);
      },
      () => {
        // Отказ геолокации разбирает LinePanel (поле адреса старта).
      },
      { enableHighAccuracy: false, timeout: 5000, maximumAge: 300000 },
    );
  }, [setStoreUserLocation]);

  // Пикер точек (M1): клик по карте → координата + reverse geocoding — тот же
  // контракт, что у Яндекса в RouteMap (start / end / waypoint по target).
  const isMapPickerActive = useRouteStore((s) => s.isMapPickerActive);
  const mapPickerTarget = useRouteStore((s) => s.mapPickerTarget);
  const {
    setStartPoint, setStartPointName, setEndPoint, setEndPointName, setWaypoints, setMapPickerActive,
  } = useRouteStore();
  const pickerRefs = useRef({
    isMapPickerActive, mapPickerTarget,
    setStartPoint, setStartPointName, setEndPoint, setEndPointName, setWaypoints, setMapPickerActive,
  });
  // Запись ref'а во время рендера запрещена компилятором — синхронизируем эффектом.
  useEffect(() => {
    pickerRefs.current = {
      isMapPickerActive, mapPickerTarget,
      setStartPoint, setStartPointName, setEndPoint, setEndPointName, setWaypoints, setMapPickerActive,
    };
  }, [isMapPickerActive, mapPickerTarget, setStartPoint, setStartPointName, setEndPoint, setEndPointName, setWaypoints, setMapPickerActive]);

  // Создание канвы — один раз. Стиль префетчится ДО конструктора: недоступный
  // positron сразу заменяется фолбэк-растром (style.ts), а не агрессивным
  // setStyle по любому 'error'. Конструктор бросает без WebGL → M7.
  useEffect(() => {
    let disposed = false;
    const container = containerRef.current;
    if (!container || map) return;
    let instance: MaplibreMap | null = null;
    let created: MaplibreMap | null = null;
    void (async () => {
      const style = await loadStyleOrFallback();
      if (disposed) return;
      try {
        instance = new MaplibreMap({
          container,
          style,
          center: [37.61, 55.75], // [lng, lat]: Москва — центр по умолчанию, как у RouteMap
          zoom: 12,
          pitch: 0,
          attributionControl: { compact: true },
        });
      } catch {
        // WebGL недоступен: карта скрыта, панель на весь экран.
        setStatus("webgl");
        return;
      }
      resetStatus();
      created = instance;
      created.on("load", () => setStyleLoaded(true));
      setMap(created);
    })();
    return () => {
      disposed = true;
      created?.remove();
      setMap(null);
      setStyleLoaded(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Центр на юзере, пока прогулки нет.
  useMapLocale(map, mapLocale);

  const quickWalk = useQuickWalkMapStore();
  useEffect(() => {
    if (!map || !userLocation) return;
    if (quickWalk.isActive) return;
    map.easeTo({ center: [userLocation[1], userLocation[0]], zoom: 13, duration: 500 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, userLocation]);

  // --- Здоровье тайлов (M7): стиль выбирается префетчем до создания канвы
  // (style.ts); здесь остаётся честная плашка после окна ожидания без единого
  // успешного рендера.
  useEffect(() => {
    if (!map) return;
    let sawRenderedData = false;
    let sawTileError = false;
    const onError = () => {
      sawTileError = true;
    };
    const onData = (event: { dataType?: string }) => {
      if (event.dataType === "source" && map.areTilesLoaded()) sawRenderedData = true;
    };
    map.on("error", onError);
    map.on("data", onData);
    const timer = window.setTimeout(() => {
      if (!sawRenderedData && sawTileError) setStatus("tiles");
    }, TILE_AVAILABILITY_WINDOW_MS);
    return () => {
      map.off("error", onError);
      map.off("data", onData);
      window.clearTimeout(timer);
    };
  }, [map, setStatus, styleLoaded]);

  // --- Линия прогулки + building-петля (useMapRoute), пин юзера.
  const quickWalkState = {
    isActive: quickWalk.isActive,
    geometry: quickWalk.geometry,
    fitNonce: quickWalk.fitNonce,
    building: quickWalk.building,
    walkAlongMeters: quickWalk.walkProgress?.alongMeters ?? null,
    follow: quickWalk.follow,
    walkPosition: quickWalk.walkPosition,
  };
  useMapRoute(map, quickWalkState);
  useMapUserPin(map, quickWalk.walking && quickWalk.walkPosition ? quickWalk.walkPosition : userLocation);

  // --- «В путь»: слежение watchPosition, пока идёт прогулка.
  // Сессия (walkSession) перезапускает слежение по «Повторить» после отказа.
  const updateWalkPosition = useQuickWalkMapStore((s) => s.updateWalkPosition);
  const setWalkError = useQuickWalkMapStore((s) => s.setWalkError);
  useEffect(() => {
    if (!quickWalk.walking) return;
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setWalkError("unavailable");
      return;
    }
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        updateWalkPosition([pos.coords.latitude, pos.coords.longitude]);
      },
      (err) => {
        setWalkError(err.code === err.PERMISSION_DENIED ? "denied" : "unavailable");
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 },
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [quickWalk.walking, quickWalk.walkSession, updateWalkPosition, setWalkError]);

  // Ручной жест по карте выключает следование (человек сам смотрит вокруг);
  // кнопка «За мной» в баре возвращает follow. Только dragstart: наш easeTo
  // не должен сбрасывать следование.
  const setFollow = useQuickWalkMapStore((s) => s.setFollow);
  useEffect(() => {
    if (!map || !quickWalk.walking) return;
    const onDrag = () => setFollow(false);
    map.on("dragstart", onDrag);
    return () => {
      map.off("dragstart", onDrag);
    };
  }, [map, quickWalk.walking, setFollow]);

  // Building-фаза: зона поиска может быть далеко от дефолтного центра — камера
  // едет к старту, чтобы пунктирная петля была в кадре (M1/S1).
  useEffect(() => {
    if (!map) return;
    const zone = quickWalk.building;
    if (!zone) return;
    map.easeTo({ center: [zone.start[1], zone.start[0]], zoom: 12.5, duration: 800 });
  }, [map, quickWalk.building]);

  // Проекция координат в пиксели контейнера канвы: map.project возвращает
  // пиксели относительно контейнера. Чистое чтение внешней канвы.
  const projectToContainer = useCallback(
    (coords: [number, number]) => {
      if (!map) return null;
      try {
        const point = map.project([coords[1], coords[0]]); // maplibre живёт в [lng,lat]
        return { x: Math.round(point.x), y: Math.round(point.y) };
      } catch {
        return null;
      }
    },
    [map],
  );

  // Пикер точек: обработчик клика канвы (эксперт-режим).
  useEffect(() => {
    if (!map) return;
    if (!pickerRefs.current.isMapPickerActive) return;
    const handleMapClick = async (event: MapMouseEvent) => {
      try {
        const { lng, lat } = event.lngLat;
        const coords: Coordinates = [lat, lng];
        const { name, address } = await reverseGeocode(coords);
        const target = pickerRefs.current.mapPickerTarget;
        if (target === "start") {
          pickerRefs.current.setStartPoint(coords);
          pickerRefs.current.setStartPointName(address || name);
        } else if (target === "end") {
          pickerRefs.current.setEndPoint(coords);
          pickerRefs.current.setEndPointName(address || name);
        } else if (target) {
          pickerRefs.current.setWaypoints((prev: FormWaypoint[]) =>
            prev.map((wp) =>
              wp.id === target
                ? {
                    ...wp,
                    type: "address" as const,
                    coords,
                    value: address || name,
                    address: address || name,
                    resolvedName: name,
                  }
                : wp,
            ),
          );
        }
        pickerRefs.current.setMapPickerActive(false);
      } catch (error) {
        console.error("Map picker error:", error);
      }
    };
    map.on("click", handleMapClick);
    return () => {
      map.off("click", handleMapClick);
    };
  }, [map, isMapPickerActive]);

  // Building: пин старта ставится до линии — глаз видит, откуда пойдём.
  const pinStart = quickWalk.building?.start ?? (quickWalk.isActive ? quickWalk.start : null);
  // Финиш линии А→Б: последняя точка геометрии — киноварный флажок на канве.
  const pinEnd = quickWalk.isActive && !quickWalk.isLoop ? (quickWalk.endPoint ?? quickWalk.geometry[quickWalk.geometry.length - 1] ?? null) : null;

  return (
    <div ref={containerRef} className="relative w-full h-full">
      {/* Пин старта поверх канвы: позиция — map.project, пересчитывается на move. */}
      <div className="pointer-events-none absolute inset-0 z-[5]">
        {pinStart && (() => {
          const p = projectToContainer(pinStart);
          return p ? (
            <div className="absolute" style={{ left: p.x, top: p.y }} data-testid="pin-start">
              <div className="-translate-x-1/2 -translate-y-1/2">
                <StartPinFace label={quickWalk.startName} />
              </div>
            </div>
          ) : null;
        })()}
        {pinEnd && (() => {
          const p = projectToContainer(pinEnd);
          return p ? (
            <div className="absolute" style={{ left: p.x, top: p.y }} data-testid="pin-finish">
              <div className="-translate-x-1/2 -translate-y-1/2">
                <FinishPinFace />
              </div>
            </div>
          ) : null;
        })()}
      </div>

      {/* Тайлы недоступны (M7): серая канва + честная плашка. */}
      <UnavailablePlate />
    </div>
  );
}

function UnavailablePlate() {
  const t = useTranslations("WalkUI");
  const status = useMapStatusStore((s) => s.status);
  if (status !== "tiles") return null;
  return (
    <div className="absolute inset-0 z-10 flex items-center justify-center bg-atlas-paper-deep">
      <div className="mx-4 flex max-w-xs flex-col items-center gap-2 rounded-2xl border border-[#cbbd9f] bg-atlas-paper px-5 py-4 text-center shadow-float">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#e3d5b4] text-atlas-ink">
          <Compass size={20} />
        </span>
        <p className="text-sm font-semibold text-atlas-ink">{t("mapUnavailableTitle")}</p>
        <p className="text-xs leading-relaxed text-atlas-ink-muted">{t("mapUnavailableHint")}</p>
      </div>
    </div>
  );
}
