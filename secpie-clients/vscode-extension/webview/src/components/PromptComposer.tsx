import { useState } from "preact/hooks";
import type {
  AgentRoleId,
  ContextChip,
  ContextReviewState,
  OllamaModelInfo,
  PermissionMode,
  SlashCommandDef,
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
  onSend: (text: string, chips: ContextChip[]) => void;
  onStop: () => void;
  onRunSlash: (command: string, args: string) => void;
  onSearchMentions: (query: string) => void;
  onRemoveChip: (id: string) => void;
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

function ContextChipBar({ chips, onRemove }: { chips: ContextChip[]; onRemove: (id: string) => void }) {
  if (chips.length === 0) return null;
  return (
    <div className="chip-row">
      {chips.map((chip) => (
        <span key={chip.id} className="context-chip">
          <span className="mono">{chip.label}</span>
          <button type="button" aria-label={`Remove ${chip.label}`} onClick={() => onRemove(chip.id)}>x</button>
        </span>
      ))}
    </div>
  );
}

function ComposerFooter({ p, pct, draft, onCycle, onSubmit }: {
  p: PromptComposerProps; pct: number; draft: string; onCycle: () => void; onSubmit: () => void;
}) {
  return (
    <div className="composer-foot">
      <div className="composer-actions">
        <button type="button" className="btn btn-ghost btn-sm" data-testid="permission-mode-btn" title="Cycle Permission Mode (Shift+Tab)" onClick={onCycle}>
          {MODE_LABEL[p.permissionMode]}
        </button>
        <select
          className="select agent-select" aria-label="Specialist Agent" data-testid="agent-role-select"
          value={p.activeAgentId}
          onChange={(e) => p.onChangeAgent((e.currentTarget as HTMLSelectElement).value as AgentRoleId)}
        >
          {AGENT_OPTIONS.map((opt) => <option key={opt.id} value={opt.id}>{opt.label}</option>)}
        </select>
        <select
          className="select composer-model-select" aria-label="Active Ollama Model" data-testid="composer-model-select"
          value={p.activeModel} disabled={p.installedModels.length === 0}
          onChange={(e) => p.onChangeModel((e.currentTarget as HTMLSelectElement).value)}
        >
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
  const [mentionOpen, setMentionOpen] = useState(false);
  const [slashOpen, setSlashOpen] = useState(false);
  const allChips = [...p.contextChips, ...attached.filter((c) => !p.contextChips.some((x) => x.id === c.id))];
  const pct = p.contextTokensMax > 0 ? Math.min(100, Math.round((p.contextTokensUsed / p.contextTokensMax) * 100)) : 0;

  const cycleMode = () => p.onChangeMode(MODE_ORDER[(MODE_ORDER.indexOf(p.permissionMode) + 1) % MODE_ORDER.length]);
  const handleInput = (val: string) => {
    setDraft(val);
    if (val.startsWith("/") && !val.includes(" ")) { setSlashOpen(true); setMentionOpen(false); return; }
    setSlashOpen(false);
    const m = /@([A-Za-z0-9_./-]*)$/.exec(val);
    if (m) { setMentionOpen(true); p.onSearchMentions(m[1]); } else setMentionOpen(false);
  };
  const submit = () => {
    const trimmed = draft.trim();
    if (!trimmed || p.streaming) return;
    if (trimmed.startsWith("/")) { const [cmd, ...rest] = trimmed.split(" "); p.onRunSlash(cmd, rest.join(" ")); }
    else p.onSend(trimmed, allChips);
    setDraft(""); setAttached([]); setSlashOpen(false); setMentionOpen(false);
  };

  return (
    <div className="composer" data-testid="prompt-composer">
      {slashOpen && <SlashMenuPopup draft={draft} onPick={(cmd) => { setDraft(`${cmd} `); setSlashOpen(false); }} />}
      {mentionOpen && (
        <MentionMenuPopup
          items={p.mentionResults}
          onPick={(item) => {
            setDraft((prev) => prev.replace(/@[A-Za-z0-9_./-]*$/, `${item.label} `));
            setAttached((prev) => (prev.some((c) => c.id === item.id) ? prev : [...prev, item]));
            setMentionOpen(false);
          }}
        />
      )}
      <ContextChipBar chips={allChips} onRemove={(id) => { setAttached((prev) => prev.filter((c) => c.id !== id)); p.onRemoveChip(id); }} />
      <ContextReviewDrawer review={p.contextReview} onToggleItem={p.onToggleContextItem} onImportRules={p.onImportRules} />
      <textarea
        className="composer-input" rows={2} placeholder="Ask SecPie Code... (/ for commands, @ for context, Shift+Tab for mode)"
        data-testid="composer-input" value={draft}
        onInput={(e) => handleInput((e.currentTarget as HTMLTextAreaElement).value)}
        onKeyDown={(e) => {
          if (e.key === "Tab" && e.shiftKey) { e.preventDefault(); cycleMode(); }
          else if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); }
          else if (e.key === "Escape" && p.streaming) { e.preventDefault(); p.onStop(); }
        }}
      />
      <ComposerFooter p={p} pct={pct} draft={draft} onCycle={cycleMode} onSubmit={submit} />
    </div>
  );
}
