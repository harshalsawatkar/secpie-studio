import { useState } from "preact/hooks";
import { getToolGuidance, type ToolInstallProbe } from "../../lib/toolsCatalog";
import type { ToolStatus } from "../../lib/types";
import { CheckIcon, CpuIcon } from "../Icons";

interface ToolchainSectionProps {
  tools: ToolStatus[];
  toolProbes?: Record<string, ToolInstallProbe>;
  watchingTools?: string[];
  onDownloadTool?: (toolName: string) => void;
  onCheckTool?: (toolName: string) => void;
  onRunToolInstaller?: (toolName: string) => void;
  onRefresh: () => void;
  onAnnounce: (msg: string) => void;
}

export function ToolchainSection({
  tools,
  toolProbes = {},
  watchingTools = [],
  onDownloadTool,
  onCheckTool,
  onRunToolInstaller,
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
          const probe = toolProbes[tool.name];
          const watching = watchingTools.includes(tool.name);
          const installed = tool.installed || Boolean(probe?.installed);
          const installerReady = !installed && Boolean(probe?.installerDownloaded);
          return (
            <div key={tool.name} className="callout row-between" data-testid={`tool-card-${tool.name}`}>
              <div className="stack-sm" style={{ gap: "4px", maxWidth: "62%" }}>
                <div className="row" style={{ gap: "8px" }}>
                  <strong className="mono text-sm">{tool.name}</strong>
                  <span className="pill">{guide.required ? "Core" : "Optional"}</span>
                  <span className={`pill ${installed ? "pill-emerald" : ""}`}>
                    {installed ? <CheckIcon size={11} /> : null}
                    {installed ? "Installed" : installerReady ? "Installer Ready" : watching ? "Checking..." : "Not installed · Optional"}
                  </span>
                </div>
                <span className="muted text-xs">{guide.description}</span>
                <span className="muted text-xs mono">{probe?.binaryPath ?? tool.detail}</span>
                {!installed && <code className="sr-only">{guide.installCmd}</code>}
              </div>

              <div className="row" style={{ gap: "6px", flexShrink: 0 }}>
                {!installed && installerReady && onRunToolInstaller && (
                  <button type="button" className="btn btn-primary btn-sm" data-testid={`tool-run-installer-${tool.name}`} onClick={() => onRunToolInstaller(tool.name)}>
                    Run Installer
                  </button>
                )}
                {!installed && !installerReady && onDownloadTool && (
                  <button type="button" className="btn btn-primary btn-sm" data-testid={`tool-download-btn-${tool.name}`} onClick={() => onDownloadTool(tool.name)}>
                    Download
                  </button>
                )}
                {!installed && onCheckTool && (
                  <button type="button" className="btn btn-ghost btn-sm" data-testid={`tool-check-btn-${tool.name}`} onClick={() => onCheckTool(tool.name)}>
                    Check
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  data-testid={`tool-copy-cmd-${tool.name}`}
                  onClick={() => void handleCopy(tool.name, guide.installCmd)}
                  title={guide.installCmd}
                >
                  {copiedTool === tool.name ? "Copied" : "CLI"}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
