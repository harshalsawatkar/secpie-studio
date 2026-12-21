import type { Extension } from "@codemirror/state";

function extensionOf(relPath: string): string {
  const clean = relPath.trim().toLowerCase();
  const idx = clean.lastIndexOf(".");
  return idx >= 0 ? clean.slice(idx) : "";
}

export function detectLanguageLabel(relPath: string): string {
  switch (extensionOf(relPath)) {
    case ".rs":
      return "Rust";
    case ".ts":
      return "TypeScript";
    case ".tsx":
      return "TSX";
    case ".js":
    case ".mjs":
      return "JavaScript";
    case ".jsx":
      return "JSX";
    case ".py":
      return "Python";
    case ".json":
      return "JSON";
    case ".md":
      return "Markdown";
    case ".yml":
    case ".yaml":
      return "YAML";
    case ".css":
      return "CSS";
    case ".html":
      return "HTML";
    default:
      return "Plain Text";
  }
}

export async function loadLanguageExtension(relPath: string): Promise<Extension> {
  const ext = extensionOf(relPath);
  switch (ext) {
    case ".rs": {
      const mod = await import("@codemirror/lang-rust");
      return mod.rust();
    }
    case ".ts":
    case ".tsx":
    case ".js":
    case ".jsx":
    case ".mjs": {
      const mod = await import("@codemirror/lang-javascript");
      return mod.javascript({
        typescript: ext === ".ts" || ext === ".tsx",
        jsx: ext === ".tsx" || ext === ".jsx",
      });
    }
    case ".py": {
      const mod = await import("@codemirror/lang-python");
      return mod.python();
    }
    case ".json": {
      const mod = await import("@codemirror/lang-json");
      return mod.json();
    }
    case ".md": {
      const mod = await import("@codemirror/lang-markdown");
      return mod.markdown();
    }
    case ".yml":
    case ".yaml": {
      const mod = await import("@codemirror/lang-yaml");
      return mod.yaml();
    }
    case ".css": {
      const mod = await import("@codemirror/lang-css");
      return mod.css();
    }
    case ".html": {
      const mod = await import("@codemirror/lang-html");
      return mod.html();
    }
    default:
      return [];
  }
}
