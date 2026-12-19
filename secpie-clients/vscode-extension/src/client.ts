import * as fs from "fs";
import * as http from "http";
import * as path from "path";

export interface SecPieFinding {
  finding_id: string;
  rule_id: string;
  rule_pack: string;
  source_engine: string;
  file_path: string;
  line_start: number;
  severity: "critical" | "high" | "medium" | "low";
  message: string;
}

export class SecPieClient {
  constructor(
    private readonly baseUrl: string,
    private readonly tokenFile: string,
  ) {}

  private readToken(): string | undefined {
    const candidate = this.tokenFile.trim();
    if (!candidate || !fs.existsSync(candidate)) {
      return undefined;
    }
    const line = fs
      .readFileSync(candidate, "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0 && !l.startsWith("#"));
    return line;
  }

  public request<T>(method: "GET" | "POST", route: string, body?: unknown): Promise<T> {
    const url = new URL(route, this.baseUrl);
    if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost" && url.hostname !== "::1") {
      return Promise.reject(new Error(`Air-gap guard blocked non-loopback host: ${url.hostname}`));
    }
    const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body), "utf8");
    const headers: Record<string, string> = {};
    if (payload) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = String(payload.length);
    }
    const token = this.readToken();
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }

    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: url.hostname,
          port: url.port || 8080,
          path: path.posix.join(url.pathname) + url.search,
          method,
          headers,
          timeout: 60000,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            if ((res.statusCode ?? 500) >= 400) {
              reject(new Error(`SecPie gateway HTTP ${res.statusCode}: ${text}`));
              return;
            }
            try {
              resolve(JSON.parse(text) as T);
            } catch (err) {
              reject(new Error(`Invalid JSON from gateway: ${String(err)}`));
            }
          });
        },
      );
      req.on("error", reject);
      req.on("timeout", () => req.destroy(new Error("SecPie gateway request timed out")));
      if (payload) {
        req.write(payload);
      }
      req.end();
    });
  }
}
