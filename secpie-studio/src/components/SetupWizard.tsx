import { useEffect, useState } from "preact/hooks";
import {
  detectHardware,
  launchZed,
  runSmokeScan,
  saveWizardConfig,
  verifyModels,
  wireZedConfig,
} from "../lib/ipc";
import type {
  HardwareProfileId,
  HardwareReport,
  ModelVerificationItem,
  ScanReport,
  WizardConfigResult,
  ZedWireResult,
} from "../lib/types";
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

export function SetupWizard({ onComplete }: SetupWizardProps) {
  const [step, setStep] = useState(0);
  const [workspaceRoot, setWorkspaceRoot] = useState("h:\\SGH\\SecPie");
  const [hardware, setHardware] = useState<HardwareReport | null>(null);
  const [selectedProfile, setSelectedProfile] = useState<HardwareProfileId>("rtx3080");
  const [highContext, setHighContext] = useState(false);
  const [models, setModels] = useState<ModelVerificationItem[]>([]);
  const [savedConfig, setSavedConfig] = useState<WizardConfigResult | null>(null);
  const [zedResult, setZedResult] = useState<ZedWireResult | null>(null);
  const [scanReport, setScanReport] = useState<ScanReport | null>(null);
  const [launchMessage, setLaunchMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const probeHardware = async () => {
    setLoading(true);
    try {
      const report = await detectHardware();
      setHardware(report);
      setSelectedProfile(report.recommendedProfile);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void probeHardware();
    void verifyModels().then(setModels);
  }, []);

  const handleSaveConfig = async () => {
    setLoading(true);
    try {
      setSavedConfig(await saveWizardConfig(selectedProfile, workspaceRoot, highContext));
    } finally {
      setLoading(false);
    }
  };

  const handleWireZed = async () => {
    setLoading(true);
    try {
      setZedResult(await wireZedConfig());
    } finally {
      setLoading(false);
    }
  };

  const handleRunScan = async () => {
    setLoading(true);
    try {
      setScanReport(await runSmokeScan(workspaceRoot));
    } finally {
      setLoading(false);
    }
  };

  const handleLaunchZed = async () => {
    const res = await launchZed(workspaceRoot);
    setLaunchMessage(res.message);
  };

  return (
    <section className="wizard-wrap animate-enter" aria-label="SecPie Setup Wizard">
      <nav className="stepper" aria-label="Wizard Steps">
        {STEPS.map((label, idx) => (
          <button
            key={label}
            className={`step-node ${idx === step ? "active" : idx < step ? "done" : ""}`}
            onClick={() => setStep(idx)}
            aria-current={idx === step ? "step" : undefined}
          >
            <span className="step-num">{idx + 1}</span>
            <span>{label}</span>
          </button>
        ))}
      </nav>

      <div key={step} className="glass-panel wizard-card animate-enter">
        {step === 0 && (
          <StepWelcome workspaceRoot={workspaceRoot} onWorkspaceChange={setWorkspaceRoot} />
        )}
        {step === 1 && hardware && (
          <StepHardware
            hardware={hardware}
            selectedProfile={selectedProfile}
            onSelectProfile={setSelectedProfile}
            onRefresh={() => void probeHardware()}
            loading={loading}
          />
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
            onClick={() => setStep((s) => Math.max(0, s - 1))}
          >
            Back
          </button>
          <span className="muted text-xs mono">
            Step {step + 1} of {STEPS.length}
          </span>
          {step < STEPS.length - 1 ? (
            <button
              className="btn btn-primary"
              onClick={() => setStep((s) => Math.min(STEPS.length - 1, s + 1))}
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
