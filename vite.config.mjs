import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "./",
  build: {
    outDir: "dist/client",
  },
  optimizeDeps: {
    include: ["react", "react-dom/client"],
  },
  server: {
    host: "0.0.0.0",
    allowedHosts: ["terminal.local"],
    proxy: {
      "/api": {
        // The local API and the Electron shell both use 8234. Keeping the
        // browser proxy on the same port prevents the web preview from
        // reporting a misleading "Failed to fetch" while the API is healthy.
        target: "http://127.0.0.1:8234",
        xfwd: true,
      },
    },
    warmup: {
      clientFiles: ["./src/main.jsx"],
    },
  },
  plugins: [react()],
});
