interface RingMeterProps {
  value: number;
  max: number;
  label: string;
  sublabel: string;
  color?: "emerald" | "cyan" | "amber" | "red";
  size?: number;
  strokeWidth?: number;
}

const STROKE_MAP: Record<"emerald" | "cyan" | "amber" | "red", string> = {
  emerald: "#10b981",
  cyan: "#22d3ee",
  amber: "#f59e0b",
  red: "#ef4444",
};

export function RingMeter({
  value,
  max,
  label,
  sublabel,
  color = "emerald",
  size = 112,
  strokeWidth = 9,
}: RingMeterProps) {
  const safeMax = max > 0 ? max : 1;
  const ratio = Math.max(0, Math.min(1, value / safeMax));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - ratio);

  return (
    <div
      className="ring-meter"
      style={{ width: `${size}px`, height: `${size}px` }}
      role="progressbar"
      aria-valuenow={Math.round(ratio * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={`${sublabel}: ${label}`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle
          className="ring-meter-track"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke-width={strokeWidth}
        />
        <circle
          className="ring-meter-value"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke-width={strokeWidth}
          stroke={STROKE_MAP[color]}
          stroke-dasharray={`${circumference}`}
          stroke-dashoffset={`${offset}`}
        />
      </svg>
      <div className="ring-meter-label">
        <span className="ring-meter-num">{label}</span>
        <span className="ring-meter-sub">{sublabel}</span>
      </div>
    </div>
  );
}
