import { useEffect, useState } from "preact/hooks";
import {
  detectHardware,
  getAppMeta,
  launchZed,
  runSmokeScan,
  saveWizardConfig,
  verifyModels,
  wireZedConfig,
} from "../lib/ipc";
import type {
  AppMeta,
  HardwareProfileId,
  HardwareReport,
  ModelVerificationItem,
  ScanReport,
  WizardConfigResult,
  ZedWireResult,
} from "../lib/types";
import { AlertIcon, CpuIcon } from "./Icons";
import {
  StepHardware,
  StepModels,
  StepSmokeScan,
  StepWelcome,
  StepWireZed,
} from "./WizardSteps";

const STEPS = [
  "Zero-Egress",
  "Hardware",
  "Models",
  "Wire Zed",
  "Smoke Scan",
] as const;

interface SetupWizardProps {
  onComplete: (profile: HardwareProfileId, workspaceRoot: string) => void;
}

function toErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function readWorkspaceRoot(meta: AppMeta): string | null {
  if ("workspaceRoot" in meta) {
    const val = meta.workspaceRoot;
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

export function SetupWizard({ onComplete }: SetupWizardProps) {
  const [step, setStep] = useState(0);
  const [workspaceRoot, setWorkspaceRoot] = useState("");
  const [hardware, setHardware] = useState<HardwareReport | null>(null);
  const [selectedProfile, setSelectedProfile] = useState<HardwareProfileId>("rtx3080");
  const [highContext, setHighContext] = useState(false);
  const [models, setModels] = useState<ModelVerificationItem[]>([]);
  const [savedConfig, setSavedConfig] = useState<WizardConfigResult | null>(null);
  const [zedResult, setZedResult] = useState<ZedWireResult | null>(null);
  const [scanReport, setScanReport] = useState<ScanReport | null>(null);
  const [launchMessage, setLaunchMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const goToStep = (next: number) => {
    setError(null);
    setStep(Math.max(0, Math.min(STEPS.length - 1, next)));
  };

  const probeHardware = async () => {
    setError(null);
    setLoading(true);
    try {
      const report = await detectHardware();
      setHardware(report);
      setSelectedProfile(report.recommendedProfile);
    } catch (err) {
      setError(`Hardware detection failed: ${toErrorMessage(err)}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const meta = await getAppMeta();
        if (!active) return;
        const root = readWorkspaceRoot(meta);
        if (root) {
          setWorkspaceRoot((prev) => (prev.trim().length > 0 ? prev : root));
        }
        setSelectedProfile(meta.defaultProfile);
      } catch (err) {
        if (active) setError(`Failed loading app metadata: ${toErrorMessage(err)}`);
      }
      try {
        const items = await verifyModels();
        if (active) setModels(items);
      } catch (err) {
        if (active) setError(`Model manifest verification failed: ${toErrorMessage(err)}`);
      }
    };
    void probeHardware();
    void init();
    return () => {
      active = false;
    };
  }, []);

  const handleSaveConfig = async () => {
    setError(null);
    setLoading(true);
    try {
      setSavedConfig(await saveWizardConfig(selectedProfile, workspaceRoot, highContext));
    } catch (err) {
      setError(`Failed saving wizard config: ${toErrorMessage(err)}`);
    } finally {
      setLoading(false);
    }
  };

  const handleWireZed = async () => {
    setError(null);
    setLoading(true);
    try {
      setZedResult(await wireZedConfig());
    } catch (err) {
      setError(`Failed wiring stock Zed config: ${toErrorMessage(err)}`);
    } finally {
      setLoading(false);
    }
  };

  const handleRunScan = async () => {
    setError(null);
    setLoading(true);
    try {
      const timed = await runSmokeScan(workspaceRoot);
      setScanReport(timed.report);
    } catch (err) {
      setError(`Smoke scan failed: ${toErrorMessage(err)}`);
    } finally {
      setLoading(false);
    }
  };

  const handleLaunchZed = async () => {
    setError(null);
    try {
      const res = await launchZed(workspaceRoot);
      setLaunchMessage(res.message);
    } catch (err) {
      setError(`Failed launching stock Zed: ${toErrorMessage(err)}`);
    }
  };

  return (
    <section className="wizard-wrap animate-enter" aria-label="SecPie Setup Wizard">
      <nav className="stepper" aria-label="Wizard Steps">
        {STEPS.map((label, idx) => (
          <button
            key={label}
            className={`step-node ${idx === step ? "active" : idx < step ? "done" : ""}`}
            onClick={() => goToStep(idx)}
            aria-current={idx === step ? "step" : undefined}
          >
            <span className="step-num">{idx + 1}</span>
            <span>{label}</span>
          </button>
        ))}
      </nav>

      <div key={step} className="glass-panel wizard-card animate-enter">
        {error && (
          <div
            className="callout row-between text-xs"
            role="alert"
            style={{ borderColor: "rgba(239, 68, 68, 0.45)", background: "var(--red-soft)" }}
          >
            <span className="row text-red mono" style={{ gap: "8px" }}>
              <AlertIcon size={14} />
              <span>{error}</span>
            </span>
            <button
              className="btn btn-ghost btn-sm"
              type="button"
              onClick={() => setError(null)}
            >
              Dismiss
            </button>
          </div>
        )}

        {step === 0 && (
          <StepWelcome workspaceRoot={workspaceRoot} onWorkspaceChange={setWorkspaceRoot} />
        )}
        {step === 1 && (
          hardware ? (
            <StepHardware
              hardware={hardware}
              selectedProfile={selectedProfile}
              onSelectProfile={setSelectedProfile}
              onRefresh={() => void probeHardware()}
              loading={loading}
            />
          ) : (
            <div className="callout row-between text-sm">
              <span className="muted">
                {loading
                  ? "Probing local CPU, GPU, and toolchain status..."
                  : "Hardware detection did not return a report yet."}
              </span>
              <button
                className="btn btn-ghost btn-sm"
                type="button"
                onClick={() => void probeHardware()}
                disabled={loading}
              >
                <CpuIcon size={14} /> {loading ? "Probing..." : "Re-probe Hardware"}
              </button>
            </div>
          )
        )}
        {step === 2 && (
          <StepModels
            models={models}
            selectedProfile={selectedProfile}
            highContext={highContext}
            onToggleHighContext={() => setHighContext((v) => !v)}
            onSaveConfig={() => void handleSaveConfig()}
            savedConfig={savedConfig}
            loading={loading}
          />
        )}
        {step === 3 && (
          <StepWireZed
            zedResult={zedResult}
            onWireZed={() => void handleWireZed()}
            loading={loading}
          />
        )}
        {step === 4 && (
          <StepSmokeScan
            scanReport={scanReport}
            onRunScan={() => void handleRunScan()}
            onLaunchZed={() => void handleLaunchZed()}
            launchMessage={launchMessage}
            loading={loading}
          />
        )}

        <div className="wizard-footer">
          <button
            className="btn btn-ghost"
            disabled={step === 0}
            onClick={() => goToStep(step - 1)}
          >
            Back
          </button>
          <span className="muted text-xs mono">
            Step {step + 1} of {STEPS.length}
          </span>
          {step < STEPS.length - 1 ? (
            <button
              className="btn btn-primary"
              onClick={() => goToStep(step + 1)}
            >
              Continue
            </button>
          ) : (
            <button
              className="btn btn-primary"
              onClick={() => onComplete(selectedProfile, workspaceRoot)}
            >
              Enter Control Center
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
