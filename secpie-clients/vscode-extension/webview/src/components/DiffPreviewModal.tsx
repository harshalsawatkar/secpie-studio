import type { PendingFileEdit } from "../types";

interface DiffPreviewModalProps {
  edit: PendingFileEdit | null;
  onKeep: (relPath: string) => void;
  onRevert: (relPath: string) => void;
  onClose: () => void;
}

interface DiffLine {
  kind: "same" | "add" | "del";
  text: string;
}

function buildUnifiedLines(original: string, proposed: string): DiffLine[] {
  const origLines = original.split("\n");
  const nextLines = proposed.split("\n");
  const maxLen = Math.max(origLines.length, nextLines.length);
  const out: DiffLine[] = [];
  for (let i = 0; i < maxLen; i += 1) {
    const a = origLines[i];
    const b = nextLines[i];
    if (a === b) {
      if (a !== undefined) out.push({ kind: "same", text: a });
    } else {
      if (a !== undefined) out.push({ kind: "del", text: a });
      if (b !== undefined) out.push({ kind: "add", text: b });
    }
  }
  return out;
}

export function DiffPreviewModal({ edit, onKeep, onRevert, onClose }: DiffPreviewModalProps) {
  if (!edit) return null;
  const lines = buildUnifiedLines(edit.originalContent, edit.proposedContent);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={`Diff for ${edit.relPath}`} data-testid="diff-preview-modal">
      <div className="diff-modal">
        <div className="diff-modal-head">
          <div className="row">
            <strong className="mono">{edit.relPath}</strong>
            <span className="diff-add">+{edit.additions}</span>
            <span className="diff-del">-{edit.deletions}</span>
          </div>
          <div className="row">
            <button type="button" className="btn btn-primary btn-sm" onClick={() => { onKeep(edit.relPath); onClose(); }}>Keep</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { onRevert(edit.relPath); onClose(); }}>Revert</button>
            <button type="button" className="btn btn-ghost btn-sm" data-testid="diff-close-btn" onClick={onClose}>Close</button>
          </div>
        </div>
        <pre className="diff-modal-body mono">
          {lines.map((line, idx) => (
            <div key={idx} className={`diff-line ${line.kind === "add" ? "is-add" : line.kind === "del" ? "is-del" : "is-ctx"}`}>
              <span>{line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}</span> {line.text}
            </div>
          ))}
        </pre>
      </div>
    </div>
  );
}
