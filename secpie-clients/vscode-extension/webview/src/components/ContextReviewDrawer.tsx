import { useState } from "preact/hooks";
import type { ContextReviewState } from "../types";

interface ContextReviewDrawerProps {
  review: ContextReviewState;
  onToggleItem: (itemId: string, included: boolean) => void;
  onImportRules: () => void;
}

export function ContextReviewDrawer({ review, onToggleItem, onImportRules }: ContextReviewDrawerProps) {
  const [open, setOpen] = useState(false);
  const includedCount = review.items.filter((item) => item.included).length;

  return (
    <div className="ctx-review" data-testid="context-review-drawer">
      <button
        type="button"
        className="ctx-review-toggle"
        data-testid="context-review-toggle"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="ctx-review-label">
          <span className="tool-chevron" aria-hidden="true">{open ? "▾" : "▸"}</span>
          <span className="mono">Context: {includedCount} files · ~{review.totalTokensEst} tok</span>
        </span>
        {review.totalRedactions > 0 && (
          <span className="pill pill-warn" data-testid="context-redacted-pill">
            {review.totalRedactions} redacted
          </span>
        )}
      </button>

      {open && (
        <div className="ctx-review-list" data-testid="context-review-list">
          {review.items.length === 0 ? (
            <div className="muted text-xs" style={{ padding: "4px 6px" }}>No context items indexed yet.</div>
          ) : (
            review.items.map((item) => (
              <label key={item.id} className="ctx-review-row">
                <input
                  type="checkbox"
                  checked={item.included}
                  onChange={(e) => onToggleItem(item.id, (e.currentTarget as HTMLInputElement).checked)}
                />
                <span className="pill ctx-kind-pill">{item.kind}</span>
                <span className="ctx-item-name mono" title={item.relPath}>{item.label}</span>
                <span className="muted mono ctx-item-meta">
                  ~{item.tokensEst}t{item.redactedCount > 0 ? ` · ${item.redactedCount}r` : ""}
                </span>
              </label>
            ))
          )}
          <div className="ctx-review-foot">
            <span className="muted mono text-xs">agent: {review.activeAgentId}</span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              data-testid="btn-import-rules"
              onClick={onImportRules}
            >
              Import Rules
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
