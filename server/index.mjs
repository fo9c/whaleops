import http from "node:http";
import { closeApiResources, handleApi } from "./app.mjs";
import { registerLocalUiOrigin } from "./request-security.mjs";

if (process.send) process.on("message", message => {
  if (message?.type !== "whaleops:register-ui-origin") return;
  const ok = registerLocalUiOrigin(message.origin);
  if (process.connected) process.send({ type: "whaleops:ui-origin-ready", origin: message.origin, ok });
});

const configuredPort = Number(process.env.YINGYAN_API_PORT);
const port = Number.isFinite(configuredPort) && configuredPort >= 0 ? configuredPort : 8234;
const host = process.env.YINGYAN_API_HOST || "127.0.0.1";

const server = http.createServer(handleApi);
server.listen(port, host, () => {
  process.stdout.write(`YINGYAN_API_READY http://${host}:${server.address().port}\n`);
});

let closing = false;
function shutdown() {
  if (closing) return;
  closing = true;
  const forcedExit = setTimeout(() => process.exit(0), 5000);
  forcedExit.unref();
  // Close browsers even when an active media stream delays server.close().
  const stopped = new Promise(resolve => server.close(resolve));
  Promise.allSettled([stopped, closeApiResources()]).then(() => process.exit(0));
}
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, shutdown);
// The desktop owns this child. A crash/close of the parent must not leave
// an orphan API or collector occupying ports and profiles on the machine.
if (process.send) process.on("disconnect", shutdown);
