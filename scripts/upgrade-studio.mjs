import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
process.chdir(root);

async function run(label, args, env = {}) {
  console.log("\n" + label);
  const child = spawn(process.execPath, args, {
    stdio: "inherit",
    env: { ...process.env, ...env },
  });
  const [code, signal] = await once(child, "exit");
  if (code !== 0) throw new Error(label + " failed (" + (signal || code) + ")");
}

async function verifyEditor() {
  const { default: next } = await import("next");
  const app = next({ dev: false, dir: root, hostname: "127.0.0.1" });
  const server = createServer(app.getRequestHandler());
  try {
    await app.prepare();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const env = { E2E_BASE_URL: "http://127.0.0.1:" + server.address().port };
    if (process.platform === "win32" && !process.env.CHROME_BIN) {
      env.CHROME_BIN = join(process.env.ProgramFiles, "Google/Chrome/Application/chrome.exe");
    }
    await run("Desktop studio checks", ["scripts/e2e-desktop-mock.mjs"], env);
  } finally {
    server.close();
    server.closeAllConnections();
    await app.close();
  }
}

await run("Rebuild stage runtime", ["scripts/build-vendor.mjs"]);
await run("Unit tests", ["--experimental-strip-types", "--test", "scripts/*.test.ts"]);
await run("Lint", ["node_modules/eslint/bin/eslint.js", "."]);
await run("Production build", ["node_modules/next/dist/bin/next", "build"]);
await verifyEditor();
console.log("Studio upgrade verified.");
