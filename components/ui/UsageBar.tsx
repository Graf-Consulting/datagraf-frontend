// Barra de usado × limite de um contador do ciclo. Os dois números vêm prontos do banco; aqui é só
// a proporção para desenhar. Limite 0 ou ausente = sem teto (barra vazia, texto "sem teto").
export function UsageBar({
  label,
  usadas,
  limite,
}: {
  label: string;
  usadas: number;
  limite: number | null;
}) {
  const hasLimit = limite !== null && limite > 0;
  const pct = hasLimit ? Math.min(100, Math.round((usadas / limite) * 100)) : 0;
  const high = pct >= 90;

  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3 text-xs">
        <span className="text-fg-muted">{label}</span>
        <span className="tabular-nums text-fg">
          {usadas}
          {hasLimit ? ` de ${limite}` : " · sem teto"}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={hasLimit ? limite : undefined}
        aria-valuenow={usadas}
        className="h-1.5 overflow-hidden rounded-full bg-overlay/[0.06]"
      >
        <div
          className={`h-full rounded-full transition-all ${high ? "bg-danger" : "bg-accent"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
