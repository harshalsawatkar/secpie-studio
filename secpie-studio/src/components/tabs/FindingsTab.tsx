import { useMemo, useState } from "preact/hooks";
import type { Finding, Severity } from "../../lib/types";

interface FindingsTabProps {
  findings: Finding[];
  onSelectFinding?: (finding: Finding) => void;
}

function severityPillClass(severity: Severity): string {
  switch (severity) {
    case "critical":
      return "pill-red";
    case "high":
      return "pill-amber";
    case "medium":
      return "pill-cyan";
    case "low":
      return "pill-emerald";
  }
}

export function FindingsTab({ findings, onSelectFinding }: FindingsTabProps) {
  const [packFilter, setPackFilter] = useState("all");
  const [severityFilter, setSeverityFilter] = useState<"all" | Severity>("all");
  const [query, setQuery] = useState("");

  const packs = useMemo(() => {
    const unique = new Set<string>(findings.map((f) => f.rule_pack));
    return ["all", ...Array.from(unique).sort()];
  }, [findings]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return findings.filter((f) => {
      if (packFilter !== "all" && f.rule_pack !== packFilter) return false;
      if (severityFilter !== "all" && f.severity !== severityFilter) return false;
      if (!q) return true;
      return (
        f.rule_id.toLowerCase().includes(q) ||
        f.file_path.toLowerCase().includes(q) ||
        f.message.toLowerCase().includes(q)
      );
    });
  }, [findings, packFilter, severityFilter, query]);

  return (
    <div className="stack animate-enter">
      <div className="row-between">
        <div>
          <h2 className="heading-md">Security &amp; Best-Practice Findings</h2>
          <p className="muted text-sm">
            Filterable <code>SECPIE-*</code> and <code>SECPIE-BP-*</code> findings across all local packs.
          </p>
        </div>
        <span className="pill pill-cyan">{filtered.length} / {findings.length} shown</span>
      </div>

      <div className="glass-panel row" style={{ padding: "12px" }}>
        <input
          className="input"
          style={{ flex: "1", minWidth: "160px" }}
          type="search"
          data-testid="findings-filter-query"
          value={query}
          onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)}
          placeholder="Search rule ID, file, or message..."
          aria-label="Search findings"
        />
        <select
          className="select"
          value={packFilter}
          onChange={(e) => setPackFilter((e.currentTarget as HTMLSelectElement).value)}
          aria-label="Filter by rule pack"
        >
          {packs.map((pack) => (
            <option key={pack} value={pack}>
              {pack === "all" ? "All Packs" : pack}
            </option>
          ))}
        </select>
        <select
          className="select"
          data-testid="findings-filter-severity"
          value={severityFilter}
          onChange={(e) =>
            setSeverityFilter((e.currentTarget as HTMLSelectElement).value as "all" | Severity)
          }
          aria-label="Filter by severity"
        >
          <option value="all">All Severities</option>
          <option value="critical">Critical</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
      </div>

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Rule</th>
              <th>Severity</th>
              <th>Pack</th>
              <th>Location</th>
              <th>Detail</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={5} className="muted" style={{ textAlign: "center", padding: "24px" }}>
                  No findings match the active filters.
                </td>
              </tr>
            ) : (
              filtered.map((f) => (
                <tr
                  key={f.finding_id}
                  tabIndex={onSelectFinding ? 0 : undefined}
                  style={onSelectFinding ? { cursor: "pointer" } : undefined}
                  onClick={() => onSelectFinding?.(f)}
                  onKeyDown={(e) => {
                    if (onSelectFinding && (e.key === "Enter" || e.key === " ")) {
                      e.preventDefault();
                      onSelectFinding(f);
                    }
                  }}
                >
                  <td className="mono">
                    <strong>{f.rule_id}</strong>
                  </td>
                  <td>
                    <span className={`pill ${severityPillClass(f.severity)}`}>
                      {f.severity}
                    </span>
                  </td>
                  <td>
                    <span className="pill">{f.rule_pack}</span>
                  </td>
                  <td className="mono text-xs">
                    {f.file_path}:{f.line_start}
                  </td>
                  <td>
                    <div>{f.message}</div>
                    {f.excerpt && (
                      <code className="muted text-xs" style={{ display: "block", marginTop: "4px" }}>
                        {f.excerpt}
                      </code>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
