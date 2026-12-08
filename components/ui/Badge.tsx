const TONES = {
  accent: "border-accent/20 bg-accent/10 text-accent-fg",
  danger: "border-danger/30 bg-danger/10 text-danger",
  neutral: "border-overlay/[0.08] bg-overlay/[0.04] text-fg-muted",
} as const;

export type BadgeTone = keyof typeof TONES;

export function Badge({
  children,
  tone = "accent",
  className = "",
}: {
  children: React.ReactNode;
  tone?: BadgeTone;
  className?: string;
}) {
  return (
    <span
      className={`rounded border px-2 py-0.5 text-[11px] font-medium ${TONES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}
