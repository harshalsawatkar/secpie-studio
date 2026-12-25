import { useRef, useState } from "preact/hooks";
import type {
  AgentRoleId, ContextChip, ContextReviewState, ImageAttachment,
  OllamaModelInfo, PermissionMode, SlashCommandDef,
} from "../types";
import { ContextReviewDrawer } from "./ContextReviewDrawer";

export const SLASH_COMMANDS: SlashCommandDef[] = [
  { command: "/plan", label: "Plan", description: "Read-only architecture & edit plan before changing files" },
  { command: "/edit", label: "Edit", description: "Switch to auto-edit mode and apply changes" },
  { command: "/ask", label: "Ask", description: "Switch to ask mode (approve writes & commands)" },
  { command: "/review", label: "Review", description: "Review active file or diff with reasoning model" },
  { command: "/security", label: "Security", description: "Run offline SECPIE-* static security scan" },
  { command: "/agent", label: "Agent", description: "Switch active specialist role (auto, frontend, ui-ux, backend, arch)" },
  { command: "/import-rules", label: "Import Rules", description: "Consolidate Cursor/Continue/AGENTS rules into .secpie/SECPIE.md" },
  { command: "/audit", label: "Audit", description: "Summarize AI provenance & redaction audit log" },
  { command: "/init", label: "Init", description: "Generate project SECPIE.md instructions" },
  { command: "/compact", label: "Compact", description: "Summarize conversation to free context window" },
  { command: "/models", label: "Models", description: "Open Hardware Capacity & Ollama Models view" },
  { command: "/rewind", label: "Rewind", description: "Show checkpoints and revert recent edits" },
  { command: "/clear", label: "Clear", description: "Clear the current conversation" },
];

const MODE_ORDER: PermissionMode[] = ["ask", "auto-edit", "plan", "bypass"];
const MODE_LABEL: Record<PermissionMode, string> = { ask: "Ask", "auto-edit": "Auto-Edit", plan: "Plan", bypass: "Bypass" };
const AGENT_OPTIONS: { id: AgentRoleId; label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "frontend-expert", label: "Frontend" },
  { id: "ui-ux-agent", label: "UI/UX" },
  { id: "backend-expert", label: "Backend" },
  { id: "architecture-agent", label: "Arch" },
];
const ALLOWED_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

interface PromptComposerProps {
  permissionMode: PermissionMode;
  activeAgentId: AgentRoleId;
  contextReview: ContextReviewState;
  installedModels: OllamaModelInfo[];
  activeModel: string;
  streaming: boolean;
  contextChips: ContextChip[];
  mentionResults: ContextChip[];
  contextTokensUsed: number;
  contextTokensMax: number;
  onChangeMode: (mode: PermissionMode) => void;
  onChangeAgent: (agentId: AgentRoleId) => void;
  onToggleContextItem: (itemId: string, included: boolean) => void;
  onImportRules: () => void;
  onChangeModel: (tag: string) => void;
  onSend: (text: string, chips: ContextChip[], images?: ImageAttachment[]) => void;
  onStop: () => void;
  onRunSlash: (command: string, args: string) => void;
  onSearchMentions: (query: string) => void;
  onRemoveChip: (id: string) => void;
}

function readImageFiles(files: File[], existingCount: number, onAdd: (att: ImageAttachment) => void): void {
  const slots = Math.max(0, MAX_IMAGES - existingCount);
  files.slice(0, slots).forEach((file) => {
    if (!ALLOWED_MIMES.has(file.type) || file.size > MAX_IMAGE_BYTES) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const base64 = result.includes(",") ? result.slice(result.indexOf(",") + 1) : result;
      if (!base64) return;
      onAdd({
        id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: file.name || "screenshot.png",
        mimeType: file.type as ImageAttachment["mimeType"],
        base64,
        bytes: file.size,
      });
    };
    reader.readAsDataURL(file);
  });
}

function SlashMenuPopup({ draft, onPick }: { draft: string; onPick: (cmd: string) => void }) {
  const items = SLASH_COMMANDS.filter((c) => c.command.startsWith(draft.trim().toLowerCase()));
  if (items.length === 0) return null;
  return (
    <div className="mention-menu" role="listbox" aria-label="Slash Commands" data-testid="slash-menu">
      {items.map((cmd) => (
        <button key={cmd.command} type="button" className="mention-item" data-testid={`slash-item-${cmd.command.slice(1)}`} onClick={() => onPick(cmd.command)}>
          <strong className="mono text-xs">{cmd.command}</strong>
          <span className="muted text-xs">{cmd.description}</span>
        </button>
      ))}
    </div>
  );
}

function MentionMenuPopup({ items, onPick }: { items: ContextChip[]; onPick: (item: ContextChip) => void }) {
  if (items.length === 0) return null;
  return (
    <div className="mention-menu" role="listbox" aria-label="Mention Suggestions" data-testid="mention-menu">
      {items.map((item) => (
        <button key={item.id} type="button" className="mention-item" data-testid={`mention-item-${item.label}`} onClick={() => onPick(item)}>
          <strong className="mono text-xs">{item.label}</strong>
          <span className="muted text-xs">{item.kind}</span>
        </button>
      ))}
    </div>
  );
}

function ContextChipBar({ chips, images, onRemoveChip, onRemoveImage }: {
  chips: ContextChip[]; images: ImageAttachment[]; onRemoveChip: (id: string) => void; onRemoveImage: (id: string) => void;
}) {
  if (chips.length === 0 && images.length === 0) return null;
  return (
    <div className="chip-row">
      {chips.map((chip) => (
        <span key={chip.id} className="context-chip">
          <span className="mono">{chip.label}</span>
          <button type="button" aria-label={`Remove ${chip.label}`} onClick={() => onRemoveChip(chip.id)}>x</button>
        </span>
      ))}
      {images.map((img) => (
        <span key={img.id} className="image-chip" data-testid="image-chip">
          <span className="mono">[img] {img.name}</span>
          <button type="button" aria-label={`Remove ${img.name}`} onClick={() => onRemoveImage(img.id)}>x</button>
        </span>
      ))}
    </div>
  );
}

function ComposerFooter({ p, pct, draft, onCycle, onSubmit, onAttachClick }: {
  p: PromptComposerProps; pct: number; draft: string; onCycle: () => void; onSubmit: () => void; onAttachClick: () => void;
}) {
  return (
    <div className="composer-foot">
      <div className="composer-actions">
        <button type="button" className="btn btn-ghost btn-sm btn-attach" data-testid="btn-attach-image" title="Attach screenshot (max 4, <= 4 MB)" aria-label="Attach image" onClick={onAttachClick}>
          📎
        </button>
        <button type="button" className="btn btn-ghost btn-sm" data-testid="permission-mode-btn" title="Cycle Permission Mode (Shift+Tab)" onClick={onCycle}>
          {MODE_LABEL[p.permissionMode]}
        </button>
        <select className="select agent-select" aria-label="Specialist Agent" data-testid="agent-role-select" value={p.activeAgentId} onChange={(e) => p.onChangeAgent((e.currentTarget as HTMLSelectElement).value as AgentRoleId)}>
          {AGENT_OPTIONS.map((opt) => <option key={opt.id} value={opt.id}>{opt.label}</option>)}
        </select>
        <select className="select composer-model-select" aria-label="Active Ollama Model" data-testid="composer-model-select" value={p.activeModel} disabled={p.installedModels.length === 0} onChange={(e) => p.onChangeModel((e.currentTarget as HTMLSelectElement).value)}>
          {p.installedModels.length === 0 ? <option value="">No models</option> : p.installedModels.map((m) => <option key={m.name} value={m.name}>{m.name}</option>)}
        </select>
        <span className="muted mono text-xs" title="Context window usage">{pct}%</span>
      </div>
      {p.streaming
        ? <button type="button" className="btn btn-ghost btn-sm" data-testid="btn-stop" onClick={p.onStop}>Stop</button>
        : <button type="button" className="btn btn-primary btn-sm" data-testid="btn-send" disabled={!draft.trim()} onClick={onSubmit}>Send</button>}
    </div>
  );
}

export function PromptComposer(p: PromptComposerProps) {
  const [draft, setDraft] = useState("");
  const [attached, setAttached] = useState<ContextChip[]>([]);
  const [images, setImages] = useState<ImageAttachment[]>([]);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [slashOpen, setSlashOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const allChips = [...p.contextChips, ...attached.filter((c) => !p.contextChips.some((x) => x.id === c.id))];
  const pct = p.contextTokensMax > 0 ? Math.min(100, Math.round((p.contextTokensUsed / p.contextTokensMax) * 100)) : 0;

  const cycleMode = () => p.onChangeMode(MODE_ORDER[(MODE_ORDER.indexOf(p.permissionMode) + 1) % MODE_ORDER.length]);
  const addImage = (att: ImageAttachment) => setImages((prev) => (prev.length >= MAX_IMAGES ? prev : [...prev, att]));
  const handleInput = (val: string) => {
    setDraft(val);
    if (val.startsWith("/") && !val.includes(" ")) { setSlashOpen(true); setMentionOpen(false); return; }
    setSlashOpen(false);
    const m = /@([A-Za-z0-9_./-]*)$/.exec(val);
    if (m) { setMentionOpen(true); p.onSearchMentions(m[1]); } else setMentionOpen(false);
  };
  const handlePaste = (e: ClipboardEvent) => {
    const items = Array.from(e.clipboardData?.files ?? []).filter((f) => ALLOWED_MIMES.has(f.type));
    if (items.length > 0) readImageFiles(items, images.length, addImage);
  };
  const submit = () => {
    const trimmed = draft.trim();
    if (!trimmed || p.streaming) return;
    if (trimmed.startsWith("/")) { const [cmd, ...rest] = trimmed.split(" "); p.onRunSlash(cmd, rest.join(" ")); }
    else p.onSend(trimmed, allChips, images.length > 0 ? images : undefined);
    setDraft(""); setAttached([]); setImages([]); setSlashOpen(false); setMentionOpen(false);
  };

  return (
    <div className="composer" data-testid="prompt-composer">
      {slashOpen && <SlashMenuPopup draft={draft} onPick={(cmd) => { setDraft(`${cmd} `); setSlashOpen(false); }} />}
      {mentionOpen && (
        <MentionMenuPopup items={p.mentionResults} onPick={(item) => {
          setDraft((prev) => prev.replace(/@[A-Za-z0-9_./-]*$/, `${item.label} `));
          setAttached((prev) => (prev.some((c) => c.id === item.id) ? prev : [...prev, item]));
          setMentionOpen(false);
        }} />
      )}
      <ContextChipBar chips={allChips} images={images} onRemoveChip={(id) => { setAttached((prev) => prev.filter((c) => c.id !== id)); p.onRemoveChip(id); }} onRemoveImage={(id) => setImages((prev) => prev.filter((i) => i.id !== id))} />
      <ContextReviewDrawer review={p.contextReview} onToggleItem={p.onToggleContextItem} onImportRules={p.onImportRules} />
      <input
        ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" multiple
        data-testid="image-file-input" style={{ display: "none" }}
        onChange={(e) => {
          const input = e.currentTarget as HTMLInputElement;
          readImageFiles(Array.from(input.files ?? []), images.length, addImage);
          input.value = "";
        }}
      />
      <textarea
        className="composer-input" rows={2} placeholder="Ask SecPie Code... (/ for commands, @ for context, paste screenshots)"
        data-testid="composer-input" value={draft}
        onPaste={handlePaste}
        onInput={(e) => handleInput((e.currentTarget as HTMLTextAreaElement).value)}
        onKeyDown={(e) => {
          if (e.key === "Tab" && e.shiftKey) { e.preventDefault(); cycleMode(); }
          else if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); }
          else if (e.key === "Escape" && p.streaming) { e.preventDefault(); p.onStop(); }
        }}
      />
      <ComposerFooter p={p} pct={pct} draft={draft} onCycle={cycleMode} onSubmit={submit} onAttachClick={() => fileRef.current?.click()} />
    </div>
  );
}
