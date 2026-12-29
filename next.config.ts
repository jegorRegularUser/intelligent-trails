import type { NextConfig } from "next";
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n.ts');

const nextConfig = {
    reactCompiler: true,
    // Next dev-индикатор (N) перекрывал кнопки шторки на 390px (UX-скептик
    // P2) — в dev сдвигаем его в правый нижний угол, подальше от панели.
    devIndicators: { position: 'bottom-right' as const },
};


export default withNextIntl(nextConfig);
