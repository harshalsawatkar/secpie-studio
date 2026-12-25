import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as https from "node:https";
import * as net from "node:net";
import * as path from "node:path";
import type { ChatMetrics, OllamaModelInfo, OllamaStatus, PullProgress } from "./protocol";

export const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";
const OLLAMA_TAG_REGEX = /^[a-zA-Z0-9._:/-]{1,128}$/;
const MIN_NUM_CTX = 2048;
const MAX_NUM_CTX = 32768;
const DEFAULT_NUM_CTX = 8192;

export interface OllamaToolCall {
  function: {
    name: string;
    arguments: Record<string, unknown>;
  };
}

export interface OllamaApiMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: OllamaToolCall[];
}

export interface OllamaChatInput {
  baseUrl?: string;
  model: string;
  messages: OllamaApiMessage[];
  tools?: Record<string, unknown>[];
  numCtx?: number;
  keepAlive?: string | number;
  signal?: AbortSignal;
  onDelta?: (delta: string) => void;
  onToolCall?: (call: OllamaToolCall) => void;
}

export interface OllamaChatResult {
  content: string;
  toolCalls: OllamaToolCall[];
  metrics: ChatMetrics;
}

function isLoopbackHost(rawHost: string): boolean {
  const host = rawHost.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host === "::1" || host === "127.0.0.1") {
    return true;
  }
  const ipVer = net.isIP(host);
  return ipVer === 4 && host.startsWith("127.");
}

export function validateLoopbackUrl(rawUrl: string): URL {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid Ollama URL: ${trimmed}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported Ollama URL scheme: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error("Ollama URL must not include credentials.");
  }
  if (!isLoopbackHost(parsed.hostname)) {
    throw new Error(`Air-gap violation: Ollama endpoint '${parsed.hostname}' must be loopback-only.`);
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, "").replace(/\/v1$/i, "");
  parsed.pathname = cleanPath || "/";
  parsed.search = "";
  parsed.hash = "";
  return parsed;
}

export function validateOllamaTag(tag: string): string {
  const trimmed = tag.trim();
  if (trimmed.includes("..") || !OLLAMA_TAG_REGEX.test(trimmed)) {
    throw new Error(`Invalid Ollama model tag '${trimmed}': must match ^[a-zA-Z0-9._:/-]{1,128}$ without '..'.`);
  }
  return trimmed;
}

function normalizedBaseString(baseUrl?: string): string {
  const parsed = validateLoopbackUrl(baseUrl?.trim() || DEFAULT_OLLAMA_URL);
  return parsed.toString().replace(/\/+$/, "");
}

function handleStatusLines(res: http.IncomingMessage, statusCode: number, chunks: Buffer[], onLine: (line: string) => void): void {
  let pending = Buffer.alloc(0);
  res.on("data", (chunk: Buffer) => {
    if (statusCode < 200 || statusCode >= 300) { chunks.push(chunk); return; }
    pending = Buffer.concat([pending, chunk]);
    let idx = pending.indexOf(0x0a);
    while (idx !== -1) {
      const line = pending.subarray(0, idx).toString("utf8").trim();
      pending = pending.subarray(idx + 1);
      if (line) { onLine(line); }
      idx = pending.indexOf(0x0a);
    }
  });
  res.on("end", () => {
    if (statusCode >= 200 && statusCode < 300) {
      const tail = pending.toString("utf8").trim();
      if (tail) { onLine(tail); }
    }
  });
}

function requestStream(
  url: URL, method: "GET" | "POST", bodyJson: string | undefined, timeoutMs: number, signal: AbortSignal | undefined, onLine: (line: string) => void,
): Promise<{ statusCode: number; rawBody: string }> {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === "https:" ? https : http;
    const headers: Record<string, string | number> = bodyJson !== undefined
      ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(bodyJson) }
      : {};
    const req = transport.request(url, { method, headers, timeout: timeoutMs }, (res) => {
      const statusCode = res.statusCode ?? 0;
      const chunks: Buffer[] = [];
      handleStatusLines(res, statusCode, chunks, onLine);
      res.on("end", () => resolve({ statusCode, rawBody: Buffer.concat(chunks).toString("utf8") }));
      res.on("error", reject);
    });
    const onAbort = () => req.destroy(new Error("Request aborted."));
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener("abort", onAbort, { once: true });
    req.on("timeout", () => req.destroy(new Error(`Ollama request timed out after ${timeoutMs}ms.`)));
    req.on("error", (err) => { signal?.removeEventListener("abort", onAbort); reject(err); });
    req.on("close", () => signal?.removeEventListener("abort", onAbort));
    if (bodyJson !== undefined) { req.write(bodyJson); }
    req.end();
  });
}

async function fetchJson<T>(urlStr: string, method: "GET" | "POST", body?: unknown, timeoutMs = 5000): Promise<T> {
  const url = validateLoopbackUrl(urlStr);
  const lines: string[] = [];
  const resp = await requestStream(
    url,
    method,
    body !== undefined ? JSON.stringify(body) : undefined,
    timeoutMs,
    undefined,
    (line) => lines.push(line),
  );
  if (resp.statusCode < 200 || resp.statusCode >= 300) {
    throw new Error(`Ollama ${url.pathname} returned ${resp.statusCode}: ${resp.rawBody.slice(0, 240)}`);
  }
  return JSON.parse(lines.join("\n")) as T;
}

export function findOllamaBinary(): string | null {
  const exe = process.platform === "win32" ? "ollama.exe" : "ollama";
  const pathEnv = process.env.PATH ?? "";
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) {
      continue;
    }
    const candidate = path.join(dir, exe);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  if (process.platform === "win32") {
    const candidates = [
      process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Programs", "Ollama", "ollama.exe") : "",
      "C:\\Program Files\\Ollama\\ollama.exe",
    ];
    for (const candidate of candidates) {
      if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    }
  }
  return null;
}

export async function getOllamaStatus(baseUrl?: string): Promise<OllamaStatus> {
  const binaryPath = findOllamaBinary();
  const installed = binaryPath !== null;
  let base: string;
  try {
    base = normalizedBaseString(baseUrl);
  } catch (err) {
    return {
      installed,
      binaryPath,
      running: false,
      baseUrl: baseUrl?.trim() || DEFAULT_OLLAMA_URL,
      version: null,
      installedModels: [],
      loadedModels: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
  try {
    const ver = await fetchJson<{ version?: string }>(`${base}/api/version`, "GET");
    const tagsResp = await fetchJson<{
      models?: { name: string; size?: number; digest?: string; modified_at?: string; details?: { parameter_size?: string; quantization_level?: string } }[];
    }>(`${base}/api/tags`, "GET").catch(() => ({ models: [] }));
    const psResp = await fetchJson<{
      models?: { name: string; size_vram?: number; expires_at?: string }[];
    }>(`${base}/api/ps`, "GET").catch(() => ({ models: [] }));

    const installedModels: OllamaModelInfo[] = (tagsResp.models ?? []).map((m) => ({
      name: m.name,
      sizeBytes: m.size ?? 0,
      digest: m.digest ?? "",
      modifiedAt: m.modified_at ?? "",
      parameterSize: m.details?.parameter_size,
      quantizationLevel: m.details?.quantization_level,
    }));
    const loadedModels = (psResp.models ?? []).map((m) => ({
      name: m.name,
      sizeVramBytes: m.size_vram ?? 0,
      expiresAt: m.expires_at ?? "",
    }));
    return {
      installed: true,
      binaryPath,
      running: true,
      baseUrl: base,
      version: ver.version ?? null,
      installedModels,
      loadedModels,
      error: null,
    };
  } catch (err) {
    return {
      installed, binaryPath, running: false, baseUrl: base, version: null,
      installedModels: [], loadedModels: [], error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function startOllamaDaemon(baseUrl?: string): Promise<OllamaStatus> {
  const base = normalizedBaseString(baseUrl);
  const current = await getOllamaStatus(base);
  if (current.running) {
    return current;
  }
  const bin = findOllamaBinary();
  if (!bin) {
    throw new Error("Ollama is not installed. Click Download Ollama to install it locally.");
  }
  const child = spawn(bin, ["serve"], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    shell: false,
  });
  child.unref();

  for (let i = 0; i < 20; i += 1) {
    await new Promise((r) => setTimeout(r, 250));
    try {
      await fetchJson<{ version?: string }>(`${base}/api/version`, "GET", undefined, 1000);
      break;
    } catch (err) {
      if (i === 19 && err instanceof Error) {
        break;
      }
    }
  }
  return getOllamaStatus(base);
}

export async function pullModel(
  baseUrl: string,
  tag: string,
  onProgress?: (progress: PullProgress) => void,
  signal?: AbortSignal,
): Promise<{ ok: boolean; modelTag: string; status: string }> {
  const base = normalizedBaseString(baseUrl);
  const validTag = validateOllamaTag(tag);
  let lastStatus = "pulling";
  let streamError: string | null = null;
  const resp = await requestStream(
    validateLoopbackUrl(`${base}/api/pull`),
    "POST",
    JSON.stringify({ name: validTag, stream: true }),
    30 * 60 * 1000,
    signal,
    (line) => {
      try {
        const val = JSON.parse(line) as { status?: string; completed?: number; total?: number; error?: string };
        if (val.error) {
          streamError = val.error;
          return;
        }
        const status = val.status ?? "pulling";
        const total = val.total ?? 0;
        const completed = val.completed ?? 0;
        const percent = total > 0 ? Math.min(100, Math.max(0, (completed / total) * 100)) : status === "success" ? 100 : 0;
        lastStatus = status;
        onProgress?.({ modelTag: validTag, status, percent, done: status === "success" });
      } catch (err) {
        if (err instanceof Error) {
          streamError = err.message;
        }
      }
    },
  );
  if (resp.statusCode < 200 || resp.statusCode >= 300) {
    throw new Error(`Ollama /api/pull returned ${resp.statusCode}: ${resp.rawBody.slice(0, 240)}`);
  }
  if (streamError) {
    throw new Error(`Ollama pull failed: ${streamError}`);
  }
  return { ok: true, modelTag: validTag, status: lastStatus };
}

export async function unloadModel(baseUrl: string, tag: string): Promise<void> {
  const base = normalizedBaseString(baseUrl);
  const validTag = validateOllamaTag(tag);
  await fetchJson<Record<string, unknown>>(
    `${base}/api/chat`,
    "POST",
    { model: validTag, messages: [], stream: false, keep_alive: 0 },
    10_000,
  );
}

function parseToolCalls(raw: unknown): OllamaToolCall[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: OllamaToolCall[] = [];
  for (const item of raw) {
    const fn = (item as { function?: { name?: unknown; arguments?: unknown } })?.function;
    if (!fn || typeof fn.name !== "string") {
      continue;
    }
    let args: Record<string, unknown> = {};
    if (typeof fn.arguments === "string") {
      try {
        args = JSON.parse(fn.arguments) as Record<string, unknown>;
      } catch {
        args = { raw: fn.arguments };
      }
    } else if (fn.arguments && typeof fn.arguments === "object") {
      args = fn.arguments as Record<string, unknown>;
    }
    out.push({ function: { name: fn.name, arguments: args } });
  }
  return out;
}

function applyChatChunk(
  line: string,
  state: { content: string; toolCalls: OllamaToolCall[]; metrics: ChatMetrics; error: string | null },
  input: OllamaChatInput,
): void {
  let val: {
    error?: string;
    message?: { content?: string; tool_calls?: unknown };
    done?: boolean;
    prompt_eval_duration?: number;
    eval_duration?: number;
    prompt_eval_count?: number;
    eval_count?: number;
  };
  try {
    val = JSON.parse(line);
  } catch (err) {
    state.error = err instanceof Error ? err.message : "Invalid JSON from Ollama stream";
    return;
  }
  if (val.error) {
    state.error = val.error;
    return;
  }
  const delta = val.message?.content ?? "";
  if (delta) {
    state.content += delta;
    input.onDelta?.(delta);
  }
  for (const tc of parseToolCalls(val.message?.tool_calls)) {
    state.toolCalls.push(tc);
    input.onToolCall?.(tc);
  }
  if (val.done) {
    const evalNs = val.eval_duration ?? 0;
    const compTokens = val.eval_count ?? 0;
    state.metrics = {
      ttftMs: Math.floor((val.prompt_eval_duration ?? 0) / 1_000_000),
      tokensPerSec: evalNs > 0 ? compTokens / (evalNs / 1_000_000_000) : 0,
      promptTokens: val.prompt_eval_count ?? 0,
      completionTokens: compTokens,
    };
  }
}

export async function streamChat(input: OllamaChatInput): Promise<OllamaChatResult> {
  const base = normalizedBaseString(input.baseUrl);
  const model = validateOllamaTag(input.model);
  if (input.messages.length === 0 || input.messages.length > 128) {
    throw new Error("Ollama chat requires between 1 and 128 messages.");
  }
  const numCtx = Math.min(MAX_NUM_CTX, Math.max(MIN_NUM_CTX, input.numCtx ?? DEFAULT_NUM_CTX));
  const payload: Record<string, unknown> = {
    model, messages: input.messages, stream: true, options: { num_ctx: numCtx },
  };
  if (input.tools?.length) { payload.tools = input.tools; }
  if (input.keepAlive !== undefined) { payload.keep_alive = input.keepAlive === "0" ? 0 : input.keepAlive; }
  const state = {
    content: "", toolCalls: [] as OllamaToolCall[], error: null as string | null,
    metrics: { ttftMs: 0, tokensPerSec: 0, promptTokens: 0, completionTokens: 0 },
  };
  const resp = await requestStream(
    validateLoopbackUrl(`${base}/api/chat`), "POST", JSON.stringify(payload), 300_000, input.signal,
    (line) => applyChatChunk(line, state, input),
  );
  if (resp.statusCode < 200 || resp.statusCode >= 300) {
    throw new Error(`Ollama /api/chat returned ${resp.statusCode}: ${resp.rawBody.slice(0, 240)}`);
  }
  if (state.error) { throw new Error(`Ollama chat error: ${state.error}`); }
  return { content: state.content, toolCalls: state.toolCalls, metrics: state.metrics };
}

export const OllamaClient = {
  validateLoopbackUrl,
  validateOllamaTag,
  findOllamaBinary,
  getOllamaStatus,
  startOllamaDaemon,
  pullModel,
  unloadModel,
  streamChat,
};
