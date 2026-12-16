import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  server: {
    host: true,
    // Cloudflare quick tunnels (npm run tunnel) for HTTPS on phones.
    allowedHosts: [".trycloudflare.com"],
  },
  preview: {
    host: true,
    allowedHosts: [".trycloudflare.com"],
  },
  build: {
    target: "es2022",
    // Eruda (lazy, ?debug only) is ~500 kB on its own.
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      input: {
        main: "index.html",
        contactSheet: "dev/contact-sheet.html",
        replay: "dev/replay.html",
        rate: "dev/rate.html",
      },
    },
  },
  plugins: [
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: "auto",
      includeAssets: ["icons/*.svg", "icons/*.png"],
      manifest: {
        name: "Air Kana Tutor",
        short_name: "Air Kana",
        description: "Learn hiragana and katakana by drawing them in the air.",
        start_url: "./",
        display: "standalone",
        orientation: "any",
        background_color: "#14161a",
        theme_color: "#14161a",
        icons: [
          { src: "icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icons/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any maskable" },
        ],
      },
      workbox: {
        // App shell, kana data, the hand model and the MediaPipe WASM, so the app works offline.
        globPatterns: ["**/*.{js,css,html,svg,png,json,wasm,task}"],
        // Eruda (debug console) and the WASM variants this app never loads stay out of the precache.
        globIgnores: ["**/vision_wasm_nosimd_internal.*", "**/vision_wasm_module_internal.*", "**/eruda-*.js"],
        maximumFileSizeToCacheInBytes: 16 * 1024 * 1024,
        navigateFallbackDenylist: [/^\/dev\//],
      },
    }),
  ],
});
