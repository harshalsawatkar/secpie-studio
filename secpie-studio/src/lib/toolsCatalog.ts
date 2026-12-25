export interface ToolDownloadAction {
  toolName: string;
  url: string;
  opened: boolean;
  message: string;
}

export interface ToolInstallProbe {
  toolName: string;
  installed: boolean;
  binaryPath: string | null;
  installerDownloaded: boolean;
  installerPath: string | null;
  running: boolean;
  statusLabel: string;
}

export interface ToolGuidance {
  name: string;
  roleLabel: string;
  required: boolean;
  installCmd: string;
  downloadUrl: string;
  downloadLabel: string;
  description: string;
}

const TOOL_GUIDANCE_MAP: Record<string, ToolGuidance> = {
  zed: {
    name: "zed",
    roleLabel: "Optional External Editor",
    required: false,
    installCmd: "winget install ZedIndustries.Zed",
    downloadUrl: "https://zed.dev/download",
    downloadLabel: "Download Zed",
    description: "Stock Zed IDE with ACP integration (SecPie Studio edits directly too).",
  },
  "llama-server": {
    name: "llama-server",
    roleLabel: "Local GGUF Runtime",
    required: false,
    installCmd: "winget install ggml-org.llama.cpp",
    downloadUrl: "https://github.com/ggml-org/llama.cpp/releases",
    downloadLabel: "Download llama.cpp",
    description: "Local CUDA/CPU llama.cpp loopback inference server.",
  },
  ollama: {
    name: "ollama",
    roleLabel: "Local Multi-Slot Runtime",
    required: false,
    installCmd: "winget install Ollama.Ollama",
    downloadUrl: "https://ollama.com/download/OllamaSetup.exe",
    downloadLabel: "Download Ollama",
    description: "Loopback Ollama runtime on 127.0.0.1:11434 for 3-slot model orchestration.",
  },
  cargo: {
    name: "cargo",
    roleLabel: "Source Build Toolchain",
    required: false,
    installCmd: "winget install Rustlang.Rustup",
    downloadUrl: "https://rustup.rs/",
    downloadLabel: "Download Rustup",
    description: "Rust compiler & Cargo (only needed when building from source).",
  },
  opengrep: {
    name: "opengrep",
    roleLabel: "Optional SAST Engine",
    required: false,
    installCmd: "Download pinned opengrep release from https://github.com/opengrep/opengrep/releases and verify SHA-256",
    downloadUrl: "https://github.com/opengrep/opengrep/releases",
    downloadLabel: "Download Opengrep",
    description: "Extended offline SARIF rule engine alongside bundled secpie-scanner.",
  },
  gitleaks: {
    name: "gitleaks",
    roleLabel: "Optional Secret Scanner",
    required: false,
    installCmd: "winget install Gitleaks.Gitleaks",
    downloadUrl: "https://github.com/gitleaks/gitleaks/releases",
    downloadLabel: "Download Gitleaks",
    description: "Git commit history secret scanner.",
  },
  "osv-scanner": {
    name: "osv-scanner",
    roleLabel: "Optional Dependency Audit",
    required: false,
    installCmd: "winget install Google.OSVScanner",
    downloadUrl: "https://github.com/google/osv-scanner/releases",
    downloadLabel: "Download OSV-Scanner",
    description: "Offline vulnerability DB audit for lockfiles.",
  },
};

export function getToolGuidance(name: string): ToolGuidance {
  const known = TOOL_GUIDANCE_MAP[name];
  if (known) {
    return known;
  }
  return {
    name,
    roleLabel: "Optional Tool",
    required: false,
    installCmd: `winget search ${name}`,
    downloadUrl: `https://github.com/search?q=${encodeURIComponent(name)}`,
    downloadLabel: `Download ${name}`,
    description: "Optional local developer tool.",
  };
}

export function isLoopbackUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

export function sanitizeTestIdSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._/-]/g, "_");
}
