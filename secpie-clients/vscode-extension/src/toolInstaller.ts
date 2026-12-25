import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { findOllamaBinary, getOllamaStatus } from "./ollamaClient";
import type { OllamaInstallProbe } from "./protocol";

const MAX_DOWNLOAD_ENTRIES = 512;

export function getOllamaDownloadUrl(): string {
  return process.platform === "win32"
    ? "https://ollama.com/download/OllamaSetup.exe"
    : "https://ollama.com/download";
}

export function getUserDownloadsDir(): string | null {
  const home = process.env.USERPROFILE || process.env.HOME || os.homedir();
  return home ? path.join(home, "Downloads") : null;
}

function assertCleanPathSyntax(raw: string): void {
  const upper = raw.toUpperCase();
  if (upper.startsWith("\\\\?\\UNC\\") || (raw.startsWith("\\\\") && !raw.startsWith("\\\\?\\"))) {
    throw new Error(`UNC network path rejected: ${raw}`);
  }
  const afterVerbatim = upper.startsWith("\\\\?\\") ? raw.slice(4) : raw;
  const checkPart = /^[A-Za-z]:/.test(afterVerbatim) ? afterVerbatim.slice(2) : afterVerbatim;
  if (checkPart.includes(":")) {
    throw new Error(`Alternate data stream or illegal colon rejected: ${raw}`);
  }
}

function canonicalJailPath(rootDir: string, candidatePath: string): string {
  assertCleanPathSyntax(rootDir);
  assertCleanPathSyntax(candidatePath);
  const relCheck = path.relative(rootDir, candidatePath);
  if (relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
    throw new Error(`Path escapes Downloads jail: ${candidatePath}`);
  }
  const realRoot = fs.realpathSync(rootDir);
  const realTarget = fs.realpathSync(candidatePath);
  const relReal = path.relative(realRoot, realTarget);
  if (relReal.startsWith("..") || path.isAbsolute(relReal)) {
    throw new Error(`Symlink target escapes Downloads jail: ${candidatePath}`);
  }
  return realTarget;
}

function matchesOllamaInstaller(lowerName: string): boolean {
  if (process.platform === "win32") {
    return lowerName.startsWith("ollamasetup") && lowerName.endsWith(".exe");
  }
  return (
    lowerName.startsWith("ollama") &&
    (lowerName.endsWith(".dmg") || lowerName.endsWith(".tgz") || lowerName.endsWith(".tar.gz"))
  );
}

export function findDownloadedOllamaInstaller(downloadsDir?: string): string | null {
  const dir = downloadsDir ?? getUserDownloadsDir();
  if (!dir || !fs.existsSync(dir)) {
    return null;
  }
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true }).slice(0, MAX_DOWNLOAD_ENTRIES);
  } catch {
    return null;
  }
  let bestPath: string | null = null;
  let bestMtime = -1;
  for (const entry of entries) {
    if (!entry.isFile()) {
      continue;
    }
    const lower = entry.name.toLowerCase();
    if (!matchesOllamaInstaller(lower)) {
      continue;
    }
    const fullPath = path.join(dir, entry.name);
    try {
      const mtime = fs.statSync(fullPath).mtimeMs;
      if (mtime > bestMtime) {
        bestMtime = mtime;
        bestPath = fullPath;
      }
    } catch {
      continue;
    }
  }
  return bestPath;
}

export async function openOllamaDownload(
  openExternalFn: (url: string) => Promise<boolean> | boolean,
): Promise<{ url: string; opened: boolean }> {
  const url = getOllamaDownloadUrl();
  const opened = Boolean(await openExternalFn(url));
  return { url, opened };
}

export async function checkOllamaInstallProbe(
  baseUrl?: string,
  downloadsDir?: string,
): Promise<OllamaInstallProbe> {
  const binaryPath = findOllamaBinary();
  const installerPath = findDownloadedOllamaInstaller(downloadsDir);
  const installerDownloaded = installerPath !== null;
  const status = await getOllamaStatus(baseUrl);
  const running = status.running;
  const installed = binaryPath !== null || running;

  const statusLabel = running
    ? "Installed & Running"
    : installed
      ? "Installed (Stopped)"
      : installerDownloaded
        ? "Installer Downloaded"
        : "Not Downloaded";

  return {
    installed,
    binaryPath: binaryPath ?? status.binaryPath,
    installerDownloaded,
    installerPath,
    running,
    statusLabel,
  };
}

export async function launchOllamaInstaller(downloadsDir?: string): Promise<string> {
  const dir = downloadsDir ?? getUserDownloadsDir();
  if (!dir) {
    throw new Error("Could not locate user Downloads directory.");
  }
  const candidate = findDownloadedOllamaInstaller(dir);
  if (!candidate) {
    throw new Error("No Ollama installer found in Downloads.");
  }
  const jailed = canonicalJailPath(dir, candidate);
  const child = spawn(jailed, [], {
    detached: true,
    stdio: "ignore",
    shell: false,
    windowsHide: false,
  });
  child.unref();
  return jailed;
}
