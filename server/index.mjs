import http from "node:http";
import { handleApi } from "./app.mjs";

const port = Number(process.env.YINGYAN_API_PORT || 8787);
const host = process.env.YINGYAN_API_HOST || "127.0.0.1";

const server = http.createServer(handleApi);
server.listen(port, host, () => {
  process.stdout.write(`YINGYAN_API_READY http://${host}:${port}\n`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
