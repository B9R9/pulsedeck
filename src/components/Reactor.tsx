export type ReactorState = "idle" | "planning" | "running" | "awaiting" | "error" | "done";

/** Noyau central animé : son rythme et sa couleur reflètent l'état du système. */
export function Reactor({ state, progress, label, sub }: { state: ReactorState; progress: number; label: string; sub?: string }) {
  const r = 118;
  const circ = 2 * Math.PI * r;
  const ticks = Array.from({ length: 60 }, (_, i) => i);
  return (
    <div className={`reactor ${state}`}>
      <svg viewBox="0 0 300 300">
        <defs>
          <radialGradient id="core" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--hud)" stopOpacity="0.95" />
            <stop offset="45%" stopColor="var(--hud)" stopOpacity="0.35" />
            <stop offset="100%" stopColor="var(--hud)" stopOpacity="0" />
          </radialGradient>
        </defs>
        <g className="ring-outer">
          <circle cx="150" cy="150" r="142" fill="none" stroke="var(--hud)" strokeOpacity="0.35" strokeWidth="1" strokeDasharray="2 6" />
          <path d="M150 8 A142 142 0 0 1 292 150" fill="none" stroke="var(--hud)" strokeWidth="2" strokeOpacity="0.8" />
          <path d="M150 292 A142 142 0 0 1 8 150" fill="none" stroke="var(--hud)" strokeWidth="2" strokeOpacity="0.8" />
        </g>
        <g className="ring-ticks">
          {ticks.map((i) => (
            <line
              key={i}
              x1="150"
              y1={i % 5 === 0 ? 20 : 24}
              x2="150"
              y2="30"
              stroke="var(--hud)"
              strokeOpacity={i % 5 === 0 ? 0.8 : 0.35}
              strokeWidth="1.2"
              transform={`rotate(${i * 6} 150 150)`}
            />
          ))}
        </g>
        <circle cx="150" cy="150" r={r} fill="none" stroke="var(--hud)" strokeOpacity="0.12" strokeWidth="6" />
        <circle
          className="progress"
          cx="150"
          cy="150"
          r={r}
          fill="none"
          stroke="var(--hud)"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={`${circ * progress} ${circ}`}
          transform="rotate(-90 150 150)"
        />
        <g className="ring-inner">
          <circle cx="150" cy="150" r="96" fill="none" stroke="var(--hud)" strokeOpacity="0.5" strokeWidth="1" strokeDasharray="40 14 6 14" />
        </g>
        <circle className="core" cx="150" cy="150" r="80" fill="url(#core)" />
      </svg>
      <div className="reactor-label">
        <div className="reactor-main">{label}</div>
        {sub && <div className="reactor-sub">{sub}</div>}
      </div>
    </div>
  );
}
