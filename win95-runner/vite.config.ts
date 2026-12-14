/// <reference types="vitest" />
import { defineConfig, type UserConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: '/PlokminFun/win95/',
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon-192.png', 'icon-512.png', 'bios/*.bin'],
      manifest: {
        name: 'Retro PC — x86 Image Runner',
        short_name: 'Retro PC',
        description: 'Boot your own Windows 95, DOS or other x86 images in the browser, offline.',
        theme_color: '#008080',
        background_color: '#008080',
        display: 'standalone',
        orientation: 'any',
        scope: '/PlokminFun/win95/',
        start_url: '/PlokminFun/win95/',
        icons: [
          {
            src: '/PlokminFun/win95/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: '/PlokminFun/win95/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        // The emulator core (~2 MB wasm) and BIOS ROMs must be precached to boot offline.
        globPatterns: ['**/*.{js,css,html,ico,png,svg,wasm,bin}'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
      },
    }),
  ],
  test: {
    environment: 'jsdom',
  },
} as UserConfig);
