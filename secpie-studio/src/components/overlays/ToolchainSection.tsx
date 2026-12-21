import { useState } from "preact/hooks";
import { getToolGuidance } from "../../lib/toolsCatalog";
import type { ToolStatus } from "../../lib/types";
import { CheckIcon, CpuIcon } from "../Icons";

interface ToolchainSectionProps {
  tools: ToolStatus[];
  onRefresh: () => void;
  onAnnounce: (msg: string) => void;
}

export function ToolchainSection({
  tools,
  onRefresh,
  onAnnounce,
}: ToolchainSectionProps) {
  const [copiedTool, setCopiedTool] = useState<string | null>(null);

  const handleCopy = async (name: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedTool(name);
      onAnnounce(`Copied command for ${name}`);
      window.setTimeout(() => setCopiedTool((prev) => (prev === name ? null : prev)), 2000);
    } catch {
      onAnnounce(`Copy manually: ${cmd}`);
    }
  };

  return (
    <div className="stack">
      <div className="row-between">
        <div>
          <h3 className="heading-md">Local Toolchain &amp; Scanners</h3>
          <p className="muted text-xs">
            Bundled native <code>secpie-scanner</code> is always active. Tools below are optional extensions.
          </p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onRefresh}>
          <CpuIcon size={14} /> Re-scan Tools
        </button>
      </div>

      <div className="stack-sm">
        {tools.map((tool) => {
          const guide = getToolGuidance(tool.name);
          return (
            <div
              key={tool.name}
              className="callout row-between"
              data-testid={`tool-card-${tool.name}`}
            >
              <div className="stack-sm" style={{ gap: "4px", maxWidth: "70%" }}>
                <div className="row" style={{ gap: "8px" }}>
                  <strong className="mono text-sm">{tool.name}</strong>
                  <span className="pill">{guide.required ? "Core" : "Optional"}</span>
                  <span className={`pill ${tool.installed ? "pill-emerald" : ""}`}>
                    {tool.installed ? <CheckIcon size={11} /> : null}
                    {tool.installed ? "Installed" : "Not installed · Optional"}
                  </span>
                </div>
                <span className="muted text-xs">{guide.description}</span>
                <span className="muted text-xs mono">{tool.detail}</span>
                {!tool.installed && (
                  <code className="text-xs text-cyan">{guide.installCmd}</code>
                )}
              </div>

              <button
                type="button"
                className="btn btn-ghost btn-sm"
                data-testid={`tool-copy-cmd-${tool.name}`}
                onClick={() => void handleCopy(tool.name, guide.installCmd)}
              >
                {copiedTool === tool.name ? "Copied!" : "Copy Install Cmd"}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
