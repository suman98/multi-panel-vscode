import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import process from "node:process";
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [react()],

  build: {
    // The UI only ever runs in the system webview — WKWebView on macOS,
    // WebView2 (Chromium) on Windows — so target those engines directly
    // instead of Vite's broad default and skip down-levelling we never need.
    target: process.env.TAURI_ENV_PLATFORM === "windows" ? "chrome111" : "safari16",
    cssTarget: process.env.TAURI_ENV_PLATFORM === "windows" ? "chrome111" : "safari16",
    // Loaded from disk, never over a network: source maps and gzip reports
    // only slow the build down.
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
    reportCompressedSize: false,
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
