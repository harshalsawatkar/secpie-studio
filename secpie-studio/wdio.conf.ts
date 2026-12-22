import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
let tauriDriver: ChildProcess | null = null;
let exiting = false;
const webviewDataDir =
  process.platform === "win32"
    ? fs.mkdtempSync(path.join(os.tmpdir(), "secpie-wv2-"))
    : null;

function resolveAppBinary(): string {
  if (process.env.SECPIE_BINARY_PATH) {
    return process.env.SECPIE_BINARY_PATH;
  }
  const ext = process.platform === "win32" ? ".exe" : "";
  const releaseBin = path.resolve(here, "src-tauri", "target", "release", `secpie-studio${ext}`);
  const debugBin = path.resolve(here, "src-tauri", "target", "debug", `secpie-studio${ext}`);

  if (process.env.SECPIE_NATIVE_RELEASE === "1" && fs.existsSync(releaseBin)) {
    return releaseBin;
  }
  if (fs.existsSync(debugBin)) {
    return debugBin;
  }
  if (fs.existsSync(releaseBin)) {
    return releaseBin;
  }
  return debugBin;
}

function resolveTauriDriverCommand(): string {
  const ext = process.platform === "win32" ? ".exe" : "";
  const cargoBin = path.resolve(os.homedir(), ".cargo", "bin", `tauri-driver${ext}`);
  return fs.existsSync(cargoBin) ? cargoBin : `tauri-driver${ext}`;
}

function waitForPort(host: string, port: number, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const probe = () => {
      const socket = net.createConnection({ host, port });
      socket.once("connect", () => {
        socket.end();
        resolve();
      });
      socket.once("error", () => {
        socket.destroy();
        if (Date.now() >= deadline) {
          reject(new Error(`Timed out waiting for tauri-driver on ${host}:${port}`));
          return;
        }
        setTimeout(probe, 150);
      });
    };
    probe();
  });
}

function stopDriver(): void {
  if (tauriDriver && !tauriDriver.killed) {
    tauriDriver.kill();
    tauriDriver = null;
  }
  if (webviewDataDir && fs.existsSync(webviewDataDir)) {
    try {
      fs.rmSync(webviewDataDir, { recursive: true, force: true });
    } catch (err) {
      process.stderr.write(`[wdio] temp WebView2 cleanup skipped: ${String(err)}\n`);
    }
  }
}

export const config = {
  runner: "local",
  hostname: "127.0.0.1",
  port: 4444,
  specs: ["./tests/e2e-native/**/*.spec.ts"],
  maxInstances: 1,
  capabilities: [
    {
      maxInstances: 1,
      "tauri:options": {
        application: resolveAppBinary(),
      },
    },
  ],
  logLevel: "warn",
  framework: "mocha",
  reporters: ["spec"],
  mochaOpts: {
    ui: "bdd",
    timeout: 60_000,
  },
  onPrepare: async () => {
    const driverCmd = resolveTauriDriverCommand();
    const env = webviewDataDir
      ? { ...process.env, WEBVIEW2_USER_DATA_FOLDER: webviewDataDir }
      : process.env;
    tauriDriver = spawn(driverCmd, ["--port", "4444"], {
      stdio: ["ignore", "pipe", "pipe"],
      env,
    });
    tauriDriver.stderr?.on("data", (chunk: Buffer) => {
      process.stderr.write(`[tauri-driver] ${chunk.toString()}`);
    });
    tauriDriver.on("exit", (code) => {
      if (!exiting && code !== 0 && code !== null) {
        process.stderr.write(`tauri-driver exited early with code ${code}\n`);
      }
    });
    await waitForPort("127.0.0.1", 4444, 15_000);
  },
  onComplete: () => {
    exiting = true;
    stopDriver();
  },
};

for (const signal of ["SIGINT", "SIGTERM", "exit"] as const) {
  process.on(signal, () => {
    exiting = true;
    stopDriver();
  });
}
