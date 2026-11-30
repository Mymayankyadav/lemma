export type Tone = "info" | "success" | "warning" | "danger";
export function StatusIcon({ tone, size = 20 }: { tone: Tone; size?: number }) {
  return <svg className="v7-status-icon" width={size} height={size} style={{ width: size, height: size }} viewBox="0 0 20 20" aria-hidden="true">
    {tone === "warning" ? <path fill="currentColor" d="M8.3 2.8a2 2 0 0 1 3.4 0l7 12.1a2 2 0 0 1-1.7 3H3a2 2 0 0 1-1.7-3Z" /> : tone === "danger" ?
      <path fill="currentColor" d="M6 1h8l5 5v8l-5 5H6l-5-5V6Z" /> : <circle fill="currentColor" cx="10" cy="10" r="9" />}
    <g fill="none" stroke="var(--v7-tone-bg, var(--v7-role-surface-raised))" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      {tone === "success" ? <path d="m5.5 10 3 3 6-6" /> : tone === "danger" ? <path d="m7 7 6 6m0-6-6 6" /> : tone === "warning" ? <path d="M10 7v4m0 3h.01" /> : <path d="M10 9v5m0-8h.01" />}
    </g>
  </svg>;
}

export function StatMeasure({ label, value, unit, change }: { label: string; value: string; unit: string; change?: string }) {
  return <div className="v7-stat-measure"><p>{label}</p><strong>{value}{unit&&<small> {unit}</small>}</strong><span>{change ?? "No change yesterday"}</span></div>;
}
