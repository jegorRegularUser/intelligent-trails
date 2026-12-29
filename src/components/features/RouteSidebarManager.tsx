"use client";

import { useEffect, useState, useRef } from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useRouteStore, MapRoutePoint, FormWaypoint } from "@/store/useRouteStore";
import { LinePanel } from "./line/LinePanel";
// Легаси-эксперт грузится динамически: статический импорт тянул весь
// экспертный бандл (next-auth useSession, actions/routes, routeCodec) в
// чанк главной страницы (найдено ревизором).
const RouteBuilderSidebar = dynamic(() => import("./RouteBuilderSidebar").then((m) => m.RouteBuilderSidebar), { ssr: false });
const RouteResultSidebar = dynamic(() => import("./RouteResultSidebar").then((m) => m.RouteResultSidebar), { ssr: false });
import { decodeRouteFromUrl } from "@/utils/routeCodec";
import { useNavigation } from "@/contexts/NavigationContext";


export function RouteSidebarManager({ sketch = false }: { sketch?: boolean } = {}) {
  const searchParams = useSearchParams();
  const routeParam = searchParams.get("r");
  const { isMobileMenuOpen } = useNavigation();

  const {
    setMapPoints, setStartPoint, setWaypoints,
    setEndPoint, setStartTransport, setStartPointName, setEndPointName,
    setEndPointType, setEndPointCategory,
    isRouteBuilt, setIsRouteBuilt, walkMode, setWalkMode
  } = useRouteStore();

  const [isInitializing, setIsInitializing] = useState(false);
  const lastProcessedUrl = useRef<string | null>(null);

  useEffect(() => {
    async function processUrlRoute() {
      // Нет параметра маршрута - показываем Builder
      if (!routeParam) {
        setIsRouteBuilt(false);
        return;
      }

      // Уже обработали этот URL
      if (isRouteBuilt || lastProcessedUrl.current === routeParam) return;

      setIsInitializing(true);
      lastProcessedUrl.current = routeParam;

      const decodedData = decodeRouteFromUrl(routeParam);
      if (!decodedData) {
        setIsInitializing(false);
        setIsRouteBuilt(false);
        return;
      }

      // ПРОВЕРКА: Все ли waypoints имеют координаты?
      const hasAllCoordinates = decodedData.waypoints.every((wp: any) => wp.coords);

      if (!hasAllCoordinates) {
        console.warn("URL содержит неполные данные, требуется перестроение маршрута");
        setIsInitializing(false);
        setIsRouteBuilt(false);
        return;
      }

      // FAST PATH: Все данные уже есть в URL, просто загружаем в store
      setStartPoint(decodedData.startPoint);
      setStartPointName(decodedData.startPointName);
      setStartTransport(decodedData.startTransport);
      setEndPoint(decodedData.endPoint);
      setEndPointName(decodedData.endPointName);
      setEndPointType(decodedData.endPointType);
      setEndPointCategory(decodedData.endPointCategory);

      // Формируем MapRoutePoint[] из декодированных данных
      const finalMapPoints: MapRoutePoint[] = [];

      // Старт
      finalMapPoints.push({
        coordinates: decodedData.startPoint,
        modeToNext: decodedData.startTransport,
        name: decodedData.startPointName,
        address: decodedData.startPointAddress,
        distanceToNext: decodedData.startDistanceToNext,
        durationToNext: decodedData.startDurationToNext,
      });

      // Промежуточные точки
      decodedData.waypoints.forEach((wp: any) => {
        finalMapPoints.push({
          coordinates: wp.coords,
          modeToNext: wp.modeToNext,
          name: wp.resolvedName,
          address: wp.address,
          alternatives: wp.alternatives,
          selectedAlternativeIndex: wp.selectedAlternativeIndex || 0,
          stayDuration: wp.stayDuration || 0,
          distanceToNext: wp.distanceToNext,
          durationToNext: wp.durationToNext,
        });
      });

      // Финиш
      if (decodedData.endPoint) {
        finalMapPoints.push({
          coordinates: decodedData.endPoint,
          modeToNext: "pedestrian",
          name: decodedData.endPointName,
          address: decodedData.endPointAddress,
        });
      }

      setWaypoints(decodedData.waypoints);
      setMapPoints(finalMapPoints);
      // Блокер B2 (docs/ux-human-wave.md): при гидрации ?r= стор остаётся
      // walkMode='quick' — выставляем 'route' там же, где заполняется mapPoints,
      // иначе лоадер отдаст maplibre-канву и эксперт останется без линии.
      // Инвариант: на ?r= карта — всегда Яндекс.
      setWalkMode('route');
      setIsRouteBuilt(true);
      setIsInitializing(false);
    }

    processUrlRoute();
  }, [routeParam, isRouteBuilt, setEndPoint, setEndPointCategory, setEndPointName, setEndPointType, setMapPoints, setStartPoint, setStartPointName, setStartTransport, setWaypoints, setIsRouteBuilt, setWalkMode]);

  if (isInitializing) {
    return (
      <div className="fixed left-4 right-4 bottom-28 md:absolute md:left-6 md:right-auto md:top-6 md:bottom-auto md:w-[400px] bg-[#fbf8ee] p-8 md:p-10 rounded-3xl shadow-float z-40 flex flex-col items-center gap-4">
         <div className="w-12 h-12 border-4 border-brand-100 border-t-brand-500 rounded-full animate-spin" />
         <p className="text-slate-600 font-bold text-lg">Загружаем маршрут...</p>
      </div>
    );
  }

  // Просмотр чужого маршрута по ссылке — приоритет над режимом панели
  if (isRouteBuilt && routeParam) {
    return <RouteResultSidebar isNavigationOpen={isMobileMenuOpen} />;
  }
  if (walkMode !== "route") {
    // Ревизия 2026-11-18: режим один — «Быстрая прогулка» (вкладка «Новый
    // город» убрана, чужой район решается полем адреса старта).
    return <LinePanel isNavigationOpen={isMobileMenuOpen} />;
  }
  return <RouteBuilderSidebar isNavigationOpen={isMobileMenuOpen} />;
}