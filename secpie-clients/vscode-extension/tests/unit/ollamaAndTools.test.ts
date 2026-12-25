import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { validateLoopbackUrl, validateOllamaTag } from "../../src/ollamaClient";
import {
  canonicalJail,
  computeLineDiffStats,
  scanTextOffline,
  stripBidiChars,
} from "../../src/workspaceTools";

describe("ollamaClient security guards", () => {
  it("allows loopback URLs and rejects remote hosts and credentials", () => {
    expect(validateLoopbackUrl("http://127.0.0.1:11434").hostname).toBe("127.0.0.1");
    expect(validateLoopbackUrl("http://localhost:11434/v1/").pathname).toBe("/");
    expect(() => validateLoopbackUrl("http://192.168.1.5:11434")).toThrow(/loopback/i);
    expect(() => validateLoopbackUrl("https://api.openai.com/v1")).toThrow(/loopback/i);
    expect(() => validateLoopbackUrl("http://user:pass@127.0.0.1:11434")).toThrow(/credentials/i);
  });

  it("validates Ollama tags and rejects path traversal", () => {
    expect(validateOllamaTag("qwen2.5-coder:7b")).toBe("qwen2.5-coder:7b");
    expect(validateOllamaTag("deepseek-r1:8b")).toBe("deepseek-r1:8b");
    expect(() => validateOllamaTag("../evil")).toThrow();
    expect(() => validateOllamaTag("bad tag;rm -rf /")).toThrow();
  });
});

describe("workspaceTools safety & offline scanner", () => {
  it("enforces canonicalJail against traversal and UNC paths", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "secpie-jail-"));
    try {
      const ok = canonicalJail(tmp, "src/index.ts");
      expect(ok.startsWith(path.resolve(tmp))).toBe(true);
      expect(() => canonicalJail(tmp, "../escape.ts")).toThrow(/escapes/i);
      expect(() => canonicalJail(tmp, "\\\\server\\share\\file.ts")).toThrow(/UNC/i);
      expect(() => canonicalJail(tmp, "file.txt:ads")).toThrow(/colon/i);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("detects SECPIE rules in offline scanner", () => {
    const bidi = `// ok\u202Ecomment`;
    expect(scanTextOffline("src/a.ts", bidi).some((f) => f.ruleId === "SECPIE-SUP-001")).toBe(true);
    expect(scanTextOffline("src/q.rs", `format!("SELECT * FROM t WHERE id={}", id)`).some((f) => f.ruleId === "SECPIE-OWASP-001")).toBe(true);
    expect(scanTextOffline("src/e.ts", `eval(rawInput);`).some((f) => f.ruleId === "SECPIE-OWASP-002")).toBe(true);
    expect(scanTextOffline("src/r.rs", `let x = val.unwrap();`).some((f) => f.ruleId === "SECPIE-BP-001")).toBe(true);
    expect(scanTextOffline("src/t.ts", `const x: any = 1;`).some((f) => f.ruleId === "SECPIE-BP-002")).toBe(true);
  });

  it("strips hidden/bidi Unicode characters cleanly", () => {
    const dirty = "hello\u200B\u202Eworld\u2066!";
    expect(stripBidiChars(dirty)).toBe("helloworld!");
  });

  it("computes accurate line diff stats", () => {
    const stats = computeLineDiffStats("a\nb\nc", "a\nx\ny\nc");
    expect(stats.additions).toBe(2);
    expect(stats.deletions).toBe(1);
    expect(computeLineDiffStats("same", "same")).toEqual({ additions: 0, deletions: 0 });
  });
});
