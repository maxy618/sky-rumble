import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  plugins: [
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['favicon.svg', 'icons/*.png', 'assets/models/*.glb'],
      manifest: {
        name: 'Sky Rumble',
        short_name: 'Sky Rumble',
        description:
          'Игрушечный 3D авиасимулятор в стиле War Thunder — реальный И-16 тип 10, честная физика, разрушаемость и живой архипелаг.',
        start_url: './',
        scope: './',
        display: 'fullscreen',
        orientation: 'landscape',
        background_color: '#1b3b5c',
        theme_color: '#2b6cb0',
        categories: ['games'],
        icons: [
          {
            src: './icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: './icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: './icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        maximumFileSizeToCacheInBytes: 12 * 1024 * 1024,
        globPatterns: ['**/*.{js,css,html,glb,ogg,mp3,png,svg,json}'],
      },
    }),
  ],
  build: {
    target: 'es2022',
    sourcemap: false,
  },
});
