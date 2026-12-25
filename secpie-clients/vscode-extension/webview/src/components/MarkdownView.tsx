import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";

export type MarkdownBlock =
  | { kind: "heading"; level: 1 | 2 | 3; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "ul"; items: string[] }
  | { kind: "ol"; items: string[] }
  | { kind: "blockquote"; text: string }
  | { kind: "hr" }
  | { kind: "code"; lang: string; body: string };

function normalizeInlineLists(raw: string): string {
  return raw
    .split("\n")
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed || /^(\d+[.)]\s|[-*]\s|>|#)/.test(trimmed)) {
        // Still split jammed "1. Foo 2. Bar" within a single numbered line
        if (/^\d+[.)]\s.+\s\d+[.)]\s+/.test(trimmed)) {
          return line.replace(/(?<=\S)\s+(?=\d+[.)]\s+(?:\*\*|[A-Z`]))/g, "\n");
        }
        return line;
      }
      // Split "... here are options: 1. **A** ... 2. **B** ..."
      if (/\s1[.)]\s+.+\s2[.)]\s+/.test(line)) {
        return line.replace(/([:.;!?])\s+(?=\d+[.)]\s+)/g, "$1\n").replace(/(?<=\S)\s+(?=\d+[.)]\s+(?:\*\*|[A-Z`]))/g, "\n");
      }
      return line;
    })
    .join("\n");
}

function parseTextLines(chunk: string, out: MarkdownBlock[]): void {
  const lines = normalizeInlineLists(chunk).split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) { i++; continue; }
    if (/^(-{3,}|\*{3,})$/.test(trimmed)) { out.push({ kind: "hr" }); i++; continue; }
    const heading = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      out.push({ kind: "heading", level: heading[1].length as 1 | 2 | 3, text: heading[2].trim() });
      i++; continue;
    }
    if (trimmed.startsWith(">")) {
      const quote: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quote.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      out.push({ kind: "blockquote", text: quote.join(" ") });
      continue;
    }
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ""));
        i++;
      }
      out.push({ kind: "ul", items });
      continue;
    }
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ""));
        i++;
      }
      out.push({ kind: "ol", items });
      continue;
    }
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^(#{1,3}\s|>|[-*]\s+|\d+[.)]\s+|-{3,}$|\*{3,}$)/.test(lines[i].trim())
    ) {
      para.push(lines[i].trim());
      i++;
    }
    out.push({ kind: "paragraph", text: para.join(" ") });
  }
}

export function parseMarkdownBlocks(content: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  const fenceRegex = /```([\w+-]*)[ \t]*\r?\n([\s\S]*?)```/g;
  let last = 0;
  let match: RegExpExecArray | null = fenceRegex.exec(content);
  while (match !== null) {
    if (match.index > last) parseTextLines(content.slice(last, match.index), blocks);
    blocks.push({ kind: "code", lang: match[1] || "text", body: match[2].replace(/\r?\n$/, "") });
    last = match.index + match[0].length;
    match = fenceRegex.exec(content);
  }
  const rest = content.slice(last);
  const openFence = rest.match(/```([\w+-]*)[ \t]*\r?\n([\s\S]*)$/);
  if (openFence && openFence.index !== undefined) {
    if (openFence.index > 0) parseTextLines(rest.slice(0, openFence.index), blocks);
    blocks.push({ kind: "code", lang: openFence[1] || "text", body: openFence[2] });
  } else if (rest) {
    parseTextLines(rest, blocks);
  }
  return blocks;
}

function renderInline(text: string): ComponentChildren[] {
  const nodes: ComponentChildren[] = [];
  const tokenRegex = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*)/g;
  let last = 0;
  let match: RegExpExecArray | null = tokenRegex.exec(text);
  let key = 0;
  while (match !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const token = match[0];
    if (token.startsWith("`")) nodes.push(<code key={key++}>{token.slice(1, -1)}</code>);
    else if (token.startsWith("**")) nodes.push(<strong key={key++}>{renderInline(token.slice(2, -2))}</strong>);
    else nodes.push(<em key={key++}>{renderInline(token.slice(1, -1))}</em>);
    last = match.index + token.length;
    match = tokenRegex.exec(text);
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function CodeBlockCard({ lang, body, onInsert }: { lang: string; body: string; onInsert: (code: string) => void }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(body).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <div className="code-block">
      <div className="code-block-head">
        <span className="mono text-xs muted">{lang}</span>
        <div className="code-block-actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={copy}>{copied ? "Copied" : "Copy"}</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onInsert(body)}>Insert</button>
        </div>
      </div>
      <pre className="mono">{body}</pre>
    </div>
  );
}

export function MarkdownView({ content, onInsertCode }: { content: string; onInsertCode: (code: string) => void }) {
  const blocks = parseMarkdownBlocks(content);
  if (blocks.length === 0) return null;
  return (
    <div className="md-content">
      {blocks.map((block, idx) => {
        switch (block.kind) {
          case "heading":
            if (block.level === 1) return <h1 key={idx}>{renderInline(block.text)}</h1>;
            if (block.level === 2) return <h2 key={idx}>{renderInline(block.text)}</h2>;
            return <h3 key={idx}>{renderInline(block.text)}</h3>;
          case "paragraph":
            return <p key={idx}>{renderInline(block.text)}</p>;
          case "ul":
            return <ul key={idx}>{block.items.map((item, j) => <li key={j}>{renderInline(item)}</li>)}</ul>;
          case "ol":
            return <ol key={idx}>{block.items.map((item, j) => <li key={j}>{renderInline(item)}</li>)}</ol>;
          case "blockquote":
            return <blockquote key={idx}>{renderInline(block.text)}</blockquote>;
          case "hr":
            return <hr key={idx} />;
          case "code":
            return <CodeBlockCard key={idx} lang={block.lang} body={block.body} onInsert={onInsertCode} />;
        }
      })}
    </div>
  );
}
