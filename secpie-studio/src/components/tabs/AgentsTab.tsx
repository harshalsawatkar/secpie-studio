import type { AgentDescriptor } from "../../lib/types";
import { LockIcon, ShieldIcon } from "../Icons";
import { TiltCard } from "../TiltCard";

interface AgentsTabProps {
  agents: AgentDescriptor[];
}

export function AgentsTab({ agents }: AgentsTabProps) {
  return (
    <div className="stack animate-enter">
      <div className="row-between">
        <div>
          <h2 className="heading-md">Specialist Agent Allowlists</h2>
          <p className="muted text-sm">
            Every declarative YAML spec stages diffs only, blocks dangerous tools, and enforces
            mandatory <code>SECPIE-BP-*</code> post-edit hooks.
          </p>
        </div>
        <span className="pill pill-emerald">
          <ShieldIcon size={12} /> best-practices mandatory
        </span>
      </div>

      <div className="grid-2">
        {agents.map((agent, idx) => (
          <TiltCard
            key={agent.id}
            accent={idx % 2 === 0 ? "cyan" : "emerald"}
            ariaLabel={agent.displayName}
          >
            <div className="stack-sm">
              <div className="row-between">
                <div>
                  <strong className="heading-md">{agent.displayName}</strong>
                  <div className="mono text-xs muted">
                    {agent.id} &middot; v{agent.version} &middot; temp {agent.temperature} &middot; max {agent.maxSteps} steps
                  </div>
                </div>
                <span className="pill pill-emerald">SECPIE-BP-*</span>
              </div>

              <p className="muted text-sm">{agent.summary}</p>

              <div className="divider" />

              <div className="stack-sm">
                <span className="text-xs mono text-cyan">ALLOWED MCP TOOLS</span>
                <div className="row">
                  {agent.toolsAllowlist.map((tool) => (
                    <span key={tool} className="pill pill-cyan">{tool}</span>
                  ))}
                </div>
              </div>

              <div className="stack-sm">
                <span className="text-xs mono text-red">BLOCKED TOOLS</span>
                <div className="row">
                  {agent.blockedTools.map((tool) => (
                    <span key={tool} className="pill pill-red">
                      <LockIcon size={11} /> {tool}
                    </span>
                  ))}
                </div>
              </div>

              <div className="stack-sm">
                <span className="text-xs mono muted">ENFORCED BEST-PRACTICE RULES</span>
                <div className="row">
                  {agent.bestPracticeRuleIds.map((rule) => (
                    <span key={rule} className="pill pill-emerald">{rule}</span>
                  ))}
                </div>
              </div>
            </div>
          </TiltCard>
        ))}
      </div>
    </div>
  );
}
