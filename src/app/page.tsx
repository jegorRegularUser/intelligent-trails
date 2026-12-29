import type { Metadata } from "next";
import { getLocale } from "next-intl/server";
import { RouteSidebarManager } from '@/components/features/RouteSidebarManager';
import { RouteMapLoader } from '@/components/map/RouteMapLoader';
import { MapPickerOverlay } from '@/components/map/MapPickerOverlay';

// Главный экран (docs/PRODUCT.md, ревизия 2026-12-29 «линия»): карта +
// панель «Куда и как гулять?» открываются сразу. Лендинг — на /about,
// старые ссылки /map?... перенаправляются сюда с сохранением query.
export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  const ru = locale !== "en";
  return {
    title: ru
      ? "Генератор прогулок по реальным улицам"
      : "A walk generator on real streets",
    description: ru
      ? "Напиши своими словами, как хочешь гулять, — и сайт найдёт линию по реальным улицам города: время, дистанция, другие варианты."
      : "Say in your own words how you want to walk — and the site finds a line through the city: time, distance, other variants.",
  };
}

// ?l= — шареная прогулка (линия на карте), ?r= — легаси-экспертный маршрут.
export default async function MainPage() {
  return (
    <main className="relative w-full h-[100dvh] md:h-[calc(100vh-73px)] overflow-hidden">

      {/* Карта на заднем фоне (100% ширины и высоты) */}
      <div className="absolute inset-0 z-0">
        <RouteMapLoader />
      </div>

      {/* Единая панель «Куда и как гулять?» (fixed внутри себя) */}
      <RouteSidebarManager />

      {/* Оверлей для выбора точки на карте (легаси-эксперт) */}
      <MapPickerOverlay />

    </main>
  );
}
