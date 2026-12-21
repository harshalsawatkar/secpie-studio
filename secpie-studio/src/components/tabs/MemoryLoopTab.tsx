import { useState } from "preact/hooks";
import type { FixAttempt, FixDecision, MemoryEntry } from "../../lib/types";
import { AlertIcon, CheckIcon, LockIcon } from "../Icons";

interface MemoryLoopTabProps {
  memories: MemoryEntry[];
  attempts: FixAttempt[];
}

function decisionPill(decision: FixDecision): string {
  if (decision === "approved") return "pill-emerald";
  if (decision === "rejected") return "pill-red";
  return "pill-amber";
}

export function MemoryLoopTab({ memories, attempts }: MemoryLoopTabProps) {
  const [decisions, setDecisions] = useState<Record<number, FixDecision>>(() => {
    const initial: Record<number, FixDecision> = {};
    for (const a of attempts) {
      initial[a.iteration] = a.decision;
    }
    return initial;
  });
  const [kindFilter, setKindFilter] = useState("all");

  const visibleMemories = memories.filter(
    (m) => kindFilter === "all" || m.kind === kindFilter,
  );

  const setDecision = (iteration: number, decision: FixDecision) => {
    setDecisions((prev) => ({ ...prev, [iteration]: decision }));
  };

  return (
    <div className="grid-2 animate-enter" style={{ alignItems: "start" }}>
      <div className="glass-panel stack" style={{ padding: "20px" }}>
        <div className="row-between">
          <div>
            <h2 className="heading-md">Encrypted Agent Memory</h2>
            <p className="muted text-xs">
              Scrubbed via <code>secpie_scrub</code> and encrypted at rest before SQLite write.
            </p>
          </div>
          <select
            className="select text-xs"
            value={kindFilter}
            onChange={(e) => setKindFilter((e.currentTarget as HTMLSelectElement).value)}
            aria-label="Filter memory kind"
          >
            <option value="all">All Kinds</option>
            <option value="VerifiedFix">VerifiedFix</option>
            <option value="Lesson">Lesson</option>
            <option value="Convention">Convention</option>
            <option value="UserCorrection">UserCorrection</option>
          </select>
        </div>

        <div className="stack-sm">
          {visibleMemories.map((mem) => (
            <article key={mem.entry_id} className="callout stack-sm" data-testid="memory-entry-card">
              <div className="row-between">
                <div className="row" style={{ gap: "6px" }}>
                  <span className="pill pill-cyan">{mem.kind}</span>
                  <span className="mono text-xs muted">{mem.agent_id}</span>
                </div>
                <span className="pill pill-emerald">
                  <LockIcon size={11} /> FieldCipher
                </span>
              </div>
              <p className="text-sm">{mem.content}</p>
              <div className="row-between text-xs muted mono">
                <div className="row" style={{ gap: "6px" }}>
                  {mem.tags.map((tag) => (
                    <span key={tag} className="pill">{tag}</span>
                  ))}
                </div>
                <span>conf {(mem.confidence * 100).toFixed(0)}% &middot; {mem.hits} hits</span>
              </div>
            </article>
          ))}
        </div>
      </div>

      <div className="glass-panel stack" style={{ padding: "20px" }}>
        <div className="row-between">
          <div>
            <h2 className="heading-md">Bounded Self-Fix Loop</h2>
            <p className="muted text-xs">
              <code>max_iterations=3</code> (hard cap 5) &middot; virtual scan only, human gate required.
            </p>
          </div>
          <span className="pill pill-cyan">Human-in-the-Loop</span>
        </div>

        <div className="timeline">
          {attempts.map((attempt) => {
            const currentDecision = decisions[attempt.iteration] ?? attempt.decision;
            const isBlocked = attempt.status === "blocked_protected";
            const isFixed = attempt.status === "fixed";
            return (
              <div key={attempt.iteration} className="timeline-item">
                <div
                  className={`timeline-badge ${
                    isBlocked ? "text-red" : isFixed ? "text-emerald" : "text-amber"
                  }`}
                >
                  #{attempt.iteration}
                </div>
                <div className="timeline-body">
                  <div className="row-between">
                    <span className="mono text-xs">
                      {attempt.proposedFile} ({attempt.iteration}/{attempt.maxIterations})
                    </span>
                    <span
                      className={`pill ${
                        isBlocked ? "pill-red" : isFixed ? "pill-emerald" : "pill-amber"
                      }`}
                    >
                      {isBlocked ? <AlertIcon size={11} /> : isFixed ? <CheckIcon size={11} /> : null}
                      {attempt.status.replace("_", " ")}
                    </span>
                  </div>
                  <p className="muted text-xs">{attempt.note}</p>
                  <pre className="callout mono text-xs" style={{ overflowX: "auto", whiteSpace: "pre-wrap" }}>
                    {attempt.diffSummary}
                  </pre>
                  <div className="row-between">
                    <span className={`pill ${decisionPill(currentDecision)}`}>
                      decision: {currentDecision}
                    </span>
                    <div className="row" style={{ gap: "8px" }}>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        data-testid={`autofix-approve-btn-${attempt.iteration}`}
                        disabled={isBlocked}
                        onClick={() => setDecision(attempt.iteration, "approved")}
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        data-testid={`autofix-reject-btn-${attempt.iteration}`}
                        disabled={isBlocked}
                        onClick={() => setDecision(attempt.iteration, "rejected")}
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
