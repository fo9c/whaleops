import { createServer } from "vite";
import react from "@vitejs/plugin-react";

const server = await createServer({
  root: process.cwd(), configFile: false, plugins: [react(), { name: "no-business-api", configureServer(vite) { vite.middlewares.use((request, response, next) => { if (!request.url?.startsWith("/api/")) return next(); response.writeHead(403, { "content-type": "application/json" }); response.end(JSON.stringify({ error: "Isolated report fixture: business APIs and model calls are disabled." })); }); } }],
  server: { host: "127.0.0.1", port: 0, strictPort: true, hmr: false }, logLevel: "error",
});
await new Promise((resolve, reject) => { server.httpServer.once("error", reject); server.httpServer.listen(Number(process.env.BREAKDOWN_QA_PORT) || 0, "127.0.0.1", resolve); });
console.log(`Isolated report fixture: http://127.0.0.1:${server.httpServer.address().port}/qa/breakdown-v2/report.html`);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, async () => { await server.close(); process.exit(0); });
