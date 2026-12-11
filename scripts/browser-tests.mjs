import { spawn } from "node:child_process";
import { once } from "node:events";
import { server } from "./serve.mjs";
if (!server.listening) await once(server, "listening");
try {
  const child = spawn(process.execPath, ["node_modules/@playwright/test/cli.js", "test", ...process.argv.slice(2)], { stdio: "inherit" });
  child.on("error", e => { console.error(e.message); process.exitCode = 1; });
  const [code] = await once(child, "exit");
  process.exitCode = code ?? 1;
} finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
