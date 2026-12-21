import type { AuditAndProvenance } from "../../lib/types";
import { LockIcon } from "../Icons";

interface AuditTabProps {
  data: AuditAndProvenance;
}

export function AuditTab({ data }: AuditTabProps) {
  const totalRedactions = data.auditEvents.reduce(
    (sum, evt) =>
      sum + Object.values(evt.redacted_entities).reduce((inner, count) => inner + count, 0),
    0,
  );

  return (
    <div className="stack animate-enter">
      <div className="row-between">
        <div>
          <h2 className="heading-md">Audit Events &amp; AI Provenance</h2>
          <p className="muted text-sm">
            Append-only SQLite <code>audit_events</code> (SHA-256 digests only) and{" "}
            <code>ai_provenance_tags</code>.
          </p>
        </div>
        <div className="row">
          <span className="pill pill-emerald">
            <LockIcon size={12} /> {totalRedactions} entities redacted
          </span>
          <span className="pill pill-cyan">{data.provenanceTags.length} provenance tags</span>
        </div>
      </div>

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Event / Time</th>
              <th>Actor &amp; Agent</th>
              <th>Profile</th>
              <th>Prompt SHA-256</th>
              <th>Redactions</th>
            </tr>
          </thead>
          <tbody>
            {data.auditEvents.map((evt) => {
              const entries = Object.entries(evt.redacted_entities);
              return (
                <tr key={evt.event_id} data-testid="audit-event-row">
                  <td className="mono text-xs">
                    <strong>{evt.event_id}</strong>
                    <div className="muted">{evt.created_at.slice(0, 19).replace("T", " ")}</div>
                  </td>
                  <td className="text-xs">
                    <div>{evt.actor_user_id} <span className="muted">({evt.sso_group})</span></div>
                    <div className="mono text-cyan">{evt.agent_id ?? "system"}</div>
                  </td>
                  <td>
                    <span className="pill">{evt.model_profile_id}</span>
                  </td>
                  <td className="mono text-xs muted">
                    {evt.prompt_sha256 ? `${evt.prompt_sha256.slice(0, 16)}...` : "none"}
                  </td>
                  <td>
                    {entries.length === 0 ? (
                      <span className="muted text-xs">0</span>
                    ) : (
                      <div className="row" style={{ gap: "4px" }}>
                        {entries.map(([key, count]) => (
                          <span key={key} className="pill pill-amber">
                            {key}: {count}
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="stack-sm">
        <span className="mono text-xs muted">AI PROVENANCE TAGS</span>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>File</th>
                <th>Lines</th>
                <th>Agent</th>
                <th>Profile</th>
                <th>Commit / PR</th>
                <th>Rule Pack</th>
              </tr>
            </thead>
            <tbody>
              {data.provenanceTags.map((tag) => (
                <tr key={tag.tag_id} data-testid="provenance-row">
                  <td className="mono text-xs">{tag.file_path}</td>
                  <td className="mono text-xs muted">
                    {tag.line_ranges.map(([s, e]) => `${s}-${e}`).join(", ") || "-"}
                  </td>
                  <td className="mono text-xs text-cyan">{tag.agent_id}</td>
                  <td><span className="pill">{tag.model_profile_id}</span></td>
                  <td className="mono text-xs muted">
                    {tag.commit_sha ?? "-"} / {tag.pr_ref ?? "-"}
                  </td>
                  <td className="mono text-xs">v{tag.rule_pack_version}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
