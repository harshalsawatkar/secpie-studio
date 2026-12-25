import { useRef, useState } from "preact/hooks";
import type { ToolInstallProbe } from "../../lib/toolsCatalog";
import type {
  AntigravityPluginInstallResult,
  AntigravityPluginStatus,
  AntigravityPluginTestResult,
  FactoryModelSlots,
  HardwareProfileId,
  HardwareReport,
  ModelVerificationItem,
  OllamaStatus,
  ProfileSyncState,
  WizardConfigResult,
  ZedWireResult,
} from "../../lib/types";
import { HardwareSection } from "./HardwareSection";
import { IntegrationsSection } from "./IntegrationsSection";
import { ModelsRuntimeSection } from "./ModelsRuntimeSection";
import { ToolchainSection } from "./ToolchainSection";
import { useModalFocusTrap } from "./useModalFocusTrap";

type SetupSectionId = "hardware" | "models" | "toolchain" | "integrations";

export interface SetupPreferencesModalProps {
  isOpen: boolean;
  hardware: HardwareReport | null;
  profileSync: ProfileSyncState;
  models: ModelVerificationItem[];
  ollamaStatus: OllamaStatus | null;
  slots: FactoryModelSlots;
  pluginStatus: AntigravityPluginStatus | null;
  pluginInstallResult: AntigravityPluginInstallResult | null;
  pluginTestResult: AntigravityPluginTestResult | null;
  zedResult: ZedWireResult | null;
  savedConfig: WizardConfigResult | null;
  loading: boolean;
  toolProbes?: Record<string, ToolInstallProbe>;
  watchingTools?: string[];
  onDownloadTool?: (toolName: string) => void;
  onCheckTool?: (toolName: string) => void;
  onRunToolInstaller?: (toolName: string) => void;
  onSkip: () => void;
  onClose: () => void;
  onRefreshHardware: () => void;
  onSelectProfile: (profile: HardwareProfileId) => void;
  onToggleHighContext: () => void;
  onChangeSlots: (next: FactoryModelSlots) => void;
  onRefreshOllama: (baseUrl: string) => void;
  onPullModel: (slot: "coding" | "reviewer" | "approver", tag: string) => void;
  onSaveConfig: () => void;
  onInstallPlugin: () => void;
  onTestPlugin: () => void;
  onWireZed: () => void;
  onAnnounce: (msg: string) => void;
}

const NAV_ITEMS: { id: SetupSectionId; label: string }[] = [
  { id: "hardware", label: "Hardware & Profile" },
  { id: "models", label: "Models & Ollama" },
  { id: "toolchain", label: "Toolchain" },
  { id: "integrations", label: "Integrations" },
];

function SetupBodySections({ p }: { p: SetupPreferencesModalProps }) {
  return (
    <div className="setup-body">
      <section id="setup-sec-hardware">
        <HardwareSection
          hardware={p.hardware}
          profileSync={p.profileSync}
          loading={p.loading}
          onRefresh={p.onRefreshHardware}
          onSelectProfile={p.onSelectProfile}
        />
      </section>
      <div className="divider" />
      <section id="setup-sec-models">
        <ModelsRuntimeSection
          selectedProfile={p.profileSync.activeProfile}
          highContext={p.profileSync.highContext}
          hardware={p.hardware}
          models={p.models}
          ollamaStatus={p.ollamaStatus}
          slots={p.slots}
          savedConfig={p.savedConfig}
          loading={p.loading}
          onToggleHighContext={p.onToggleHighContext}
          onChangeSlots={p.onChangeSlots}
          onRefreshOllama={p.onRefreshOllama}
          onPullModel={p.onPullModel}
          onSaveConfig={p.onSaveConfig}
        />
      </section>
      <div className="divider" />
      <section id="setup-sec-toolchain">
        <ToolchainSection
          tools={p.hardware?.tools ?? []}
          toolProbes={p.toolProbes}
          watchingTools={p.watchingTools}
          onDownloadTool={p.onDownloadTool}
          onCheckTool={p.onCheckTool}
          onRunToolInstaller={p.onRunToolInstaller}
          onRefresh={p.onRefreshHardware}
          onAnnounce={p.onAnnounce}
        />
      </section>
      <div className="divider" />
      <section id="setup-sec-integrations">
        <IntegrationsSection
          pluginStatus={p.pluginStatus}
          installResult={p.pluginInstallResult}
          testResult={p.pluginTestResult}
          zedResult={p.zedResult}
          loading={p.loading}
          onInstallPlugin={p.onInstallPlugin}
          onTestPlugin={p.onTestPlugin}
          onWireZed={p.onWireZed}
        />
      </section>
    </div>
  );
}

export function SetupPreferencesModal(p: SetupPreferencesModalProps) {
  const [activeNav, setActiveNav] = useState<SetupSectionId>("hardware");
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useModalFocusTrap(p.isOpen, dialogRef, p.onClose, closeRef);

  if (!p.isOpen) return null;

  const jumpToSection = (id: SetupSectionId) => {
    setActiveNav(id);
    document.getElementById(`setup-sec-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) p.onClose(); }}>
      <div
        ref={dialogRef}
        className="setup-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="setup-modal-title"
        data-testid="setup-overlay"
        tabIndex={-1}
      >
        <nav className="setup-nav" aria-label="Setup and Preferences Sections">
          <strong className="text-sm" style={{ padding: "4px 8px" }}>SecPie Preferences</strong>
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`tab-pill ${activeNav === item.id ? "active" : ""}`}
              aria-current={activeNav === item.id ? "location" : undefined}
              onClick={() => jumpToSection(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="setup-content">
          <header className="setup-header">
            <div>
              <h2 id="setup-modal-title" className="heading-md">Setup &amp; Preferences</h2>
              <span className="muted text-xs">
                Zero-egress local configuration · editor tabs remain intact underneath
              </span>
            </div>
            <button
              ref={closeRef}
              type="button"
              className="btn btn-ghost btn-sm"
              data-testid="setup-close-btn"
              onClick={p.onClose}
            >
              Close (Esc)
            </button>
          </header>
          <SetupBodySections p={p} />
          <footer className="setup-footer">
            <button type="button" className="btn btn-ghost btn-sm" data-testid="setup-skip-btn" onClick={p.onSkip}>
              Skip for now
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={p.onClose}>
              Save &amp; Return to Editor
            </button>
          </footer>
        </div>
      </div>
    </div>
  );
}
