import type { Finding } from "../../lib/types";

interface BottomProblemsDrawerProps {
  open: boolean;
  findings: Finding[];
  onToggle: () => void;
  onSelectProblem: (finding: Finding) => void;
}

export function BottomProblemsDrawer({
  open,
  findings,
  onToggle,
  onSelectProblem,
}: BottomProblemsDrawerProps) {
  if (!open) {
    return null;
  }

  return (
    <section
      className="ide-drawer"
      data-testid="bottom-problems-drawer"
      aria-label="Problems and Security Diagnostics"
    >
      <div className="ide-drawer-head">
        <div className="row" style={{ gap: "8px" }}>
          <strong>PROBLEMS</strong>
          <span className="pill pill-cyan">{findings.length}</span>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onToggle}>
          Hide (Ctrl+J)
        </button>
      </div>

      <div className="ide-drawer-body">
        {findings.length === 0 ? (
          <div className="muted text-xs" style={{ padding: "8px" }}>
            No security or best-practice problems detected in active scan.
          </div>
        ) : (
          findings.map((f) => (
            <button
              key={f.finding_id}
              type="button"
              className="problem-row"
              data-testid={`problem-row-${f.rule_id}-${f.line_start}`}
              onClick={() => onSelectProblem(f)}
            >
              <div className="row" style={{ gap: "8px", minWidth: 0 }}>
                <span className={`pill ${f.severity === "critical" ? "pill-red" : f.severity === "high" ? "pill-amber" : "pill-cyan"}`}>
                  {f.rule_id}
                </span>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {f.message}
                </span>
              </div>
              <span className="mono text-xs muted">
                {f.file_path}:{f.line_start}
              </span>
            </button>
          ))
        )}
      </div>
    </section>
  );
}
