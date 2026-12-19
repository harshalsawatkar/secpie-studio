import type { EvalScorecard } from "../../lib/types";
import { CheckIcon, AlertIcon } from "../Icons";
import { RingMeter } from "../RingMeter";
import { TiltCard } from "../TiltCard";

interface EvalsTabProps {
  evals: EvalScorecard;
}

export function EvalsTab({ evals }: EvalsTabProps) {
  return (
    <div className="stack animate-enter">
      <div className="row-between">
        <div>
          <h2 className="heading-md">4-Pillar Evals Scorecard</h2>
          <p className="muted text-sm">
            Compared against pinned <code>evals/golden/baseline.json</code> thresholds &middot;
            embedding mode: <code>{evals.embeddingMode}</code>
          </p>
        </div>
        <span className={`pill ${evals.passed ? "pill-emerald" : "pill-red"}`}>
          {evals.passed ? <CheckIcon size={12} /> : <AlertIcon size={12} />}
          Overall {Math.round(evals.overallScore * 100)}%
        </span>
      </div>

      <div className="grid-4">
        {evals.pillars.map((pillar) => {
          const deltaPct = Math.round((pillar.score - pillar.baseline) * 100);
          const deltaText = deltaPct >= 0 ? `+${deltaPct}% vs baseline` : `${deltaPct}% vs baseline`;
          const color = !pillar.passed ? "red" : deltaPct >= 5 ? "cyan" : "emerald";
          return (
            <TiltCard
              key={pillar.pillar}
              accent={pillar.passed ? "emerald" : "cyan"}
              className="stack-sm"
            >
              <div style={{ display: "grid", placeItems: "center", paddingTop: "4px" }}>
                <RingMeter
                  value={pillar.score}
                  max={1}
                  label={`${Math.round(pillar.score * 100)}%`}
                  sublabel={pillar.passed ? "PASS" : "FAIL"}
                  color={color}
                  size={108}
                />
              </div>
              <strong className="text-sm">{pillar.label}</strong>
              <span className={`text-xs mono ${deltaPct >= 0 ? "text-emerald" : "text-red"}`}>
                {deltaText} (min {Math.round(pillar.baseline * 100)}%)
              </span>
              <p className="muted text-xs">{pillar.detail}</p>
              <div className="row-between text-xs mono muted" style={{ paddingTop: "4px" }}>
                <span>{pillar.metricLabel}</span>
                <strong className="text-cyan">{pillar.metricValue}</strong>
              </div>
            </TiltCard>
          );
        })}
      </div>

      {evals.regressions.length === 0 ? (
        <div className="callout callout-emerald text-sm">
          <strong className="text-emerald">Zero Regressions</strong> &mdash; All 4 pillars meet or
          exceed pinned baseline thresholds (scanner latency: {evals.scannerLatencyMs}ms).
        </div>
      ) : (
        <div className="callout callout-amber stack-sm">
          <strong className="text-amber">Baseline Regressions Detected</strong>
          {evals.regressions.map((msg) => (
            <div key={msg} className="mono text-xs">{msg}</div>
          ))}
        </div>
      )}
    </div>
  );
}
