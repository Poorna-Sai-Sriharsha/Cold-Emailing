import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": { target: "http://127.0.0.1:3001", changeOrigin: true },
      "/t": { target: "http://127.0.0.1:3001", changeOrigin: true },
      "/u": { target: "http://127.0.0.1:3001", changeOrigin: true },
    },
  },
  build: { outDir: "dist", emptyOutDir: true },
});
