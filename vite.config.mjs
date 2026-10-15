import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { localPreviewApiGuard, localPreviewApiProxy } from "./scripts/local-preview-api.mjs";

export default defineConfig(() => ({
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
      // Browser and Electron HTTP previews both use this same-origin gateway,
      // including when an existing production backend is reused.
      "/api": localPreviewApiProxy(),
    },
    warmup: {
      clientFiles: ["./src/main.jsx"],
    },
  },
  plugins: [localPreviewApiGuard(), react()],
}));
