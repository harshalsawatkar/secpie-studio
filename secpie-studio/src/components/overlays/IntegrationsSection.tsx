import type {
  AntigravityPluginInstallResult,
  AntigravityPluginStatus,
  AntigravityPluginTestResult,
  ZedWireResult,
} from "../../lib/types";
import { AlertIcon, CheckIcon, ShieldIcon } from "../Icons";

interface IntegrationsSectionProps {
  pluginStatus: AntigravityPluginStatus | null;
  installResult: AntigravityPluginInstallResult | null;
  testResult: AntigravityPluginTestResult | null;
  zedResult: ZedWireResult | null;
  loading: boolean;
  onInstallPlugin: () => void;
  onTestPlugin: () => void;
  onWireZed: () => void;
}

function AntigravityTestOutput({ testResult }: { testResult: AntigravityPluginTestResult }) {
  return (
    <div
      data-testid="antigravity-test-output"
      className={`callout text-xs mono ${testResult.ok ? "callout-emerald" : "callout-amber"}`}
    >
      {testResult.ok ? (
        <div>
          <strong>Connected</strong> · {testResult.serverName ?? "secpie-mcp"} v
          {testResult.serverVersion ?? "0.3.0"} · {testResult.toolCount} tools (
          {testResult.latencyMs} ms): {testResult.tools.join(", ")}
        </div>
      ) : (
        <div>
          <strong>Connection Failed:</strong>{" "}
          {testResult.error ?? "Check plugin installation and click Install / Repair."}
        </div>
      )}
    </div>
  );
}

function AntigravityPluginCard({
  pluginStatus,
  installResult,
  testResult,
  loading,
  onInstallPlugin,
  onTestPlugin,
}: {
  pluginStatus: AntigravityPluginStatus | null;
  installResult: AntigravityPluginInstallResult | null;
  testResult: AntigravityPluginTestResult | null;
  loading: boolean;
  onInstallPlugin: () => void;
  onTestPlugin: () => void;
}) {
  const installedAndHealthy =
    (installResult?.installed ?? false) ||
    Boolean(pluginStatus?.installed && pluginStatus.wired && pluginStatus.commandExists && !pluginStatus.staleCommand);

  const badgeText = installedAndHealthy
    ? "Installed & Wired"
    : pluginStatus?.staleCommand
      ? "Repair Needed (Stale Path)"
      : "Not Installed";
  const binPath =
    installResult?.commandPath ?? pluginStatus?.configuredCommand ?? pluginStatus?.resolvedExePath;

  return (
    <div className="callout stack-sm">
      <div className="row-between">
        <div>
          <strong>Antigravity MCP Plugin</strong>
          <div className="muted text-xs">
            Installs into <code>~/.gemini/config/plugins/secpie</code> and wires live stdio MCP tools.
          </div>
        </div>
        <span
          data-testid="antigravity-status-badge"
          className={`pill ${installedAndHealthy ? "pill-emerald" : "pill-amber"}`}
        >
          {installedAndHealthy ? <CheckIcon size={12} /> : <AlertIcon size={12} />}
          {badgeText}
        </span>
      </div>
      {(installResult || pluginStatus) && (
        <div className="text-xs mono muted">
          Plugin: {installResult?.pluginDir ?? pluginStatus?.pluginDir}
          {binPath && <div>Binary: {binPath}</div>}
        </div>
      )}
      <div className="row" style={{ gap: "8px" }}>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          data-testid="antigravity-install-btn"
          onClick={onInstallPlugin}
          disabled={loading}
        >
          <ShieldIcon size={14} /> Install / Repair Antigravity Plugin
        </button>
        <button
          type="button"
          className="btn btn-cyan btn-sm"
          data-testid="antigravity-test-btn"
          onClick={onTestPlugin}
          disabled={loading}
        >
          Test Connection
        </button>
      </div>
      {testResult && <AntigravityTestOutput testResult={testResult} />}
    </div>
  );
}

function ZedIntegrationCard({
  zedResult,
  loading,
  onWireZed,
}: {
  zedResult: ZedWireResult | null;
  loading: boolean;
  onWireZed: () => void;
}) {
  return (
    <div className="callout stack-sm">
      <div className="row-between">
        <div>
          <strong>Stock Zed ACP Settings (Optional)</strong>
          <div className="muted text-xs">
            Backs up <code>%APPDATA%\Zed\settings.json</code> and merges local loopback ACP endpoints.
          </div>
        </div>
        <span className={`pill ${zedResult?.wired ? "pill-emerald" : ""}`}>
          {zedResult?.wired ? "Wired" : "Optional"}
        </span>
      </div>
      <div>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          data-testid="zed-wire-btn"
          onClick={onWireZed}
          disabled={loading}
        >
          Backup &amp; Wire Zed
        </button>
      </div>
      {zedResult && (
        <div className="callout callout-emerald text-xs mono">
          Backup: {zedResult.backupPath} · Settings: {zedResult.settingsPath}
        </div>
      )}
    </div>
  );
}

export function IntegrationsSection(props: IntegrationsSectionProps) {
  return (
    <div className="stack">
      <div>
        <h3 className="heading-md">IDE &amp; Agent Integrations</h3>
        <p className="muted text-xs">
          1-click Antigravity MCP plugin wiring to bundled <code>secpie.exe</code> and optional Stock Zed ACP setup.
        </p>
      </div>
      <AntigravityPluginCard
        pluginStatus={props.pluginStatus}
        installResult={props.installResult}
        testResult={props.testResult}
        loading={props.loading}
        onInstallPlugin={props.onInstallPlugin}
        onTestPlugin={props.onTestPlugin}
      />
      <ZedIntegrationCard zedResult={props.zedResult} loading={props.loading} onWireZed={props.onWireZed} />
    </div>
  );
}
