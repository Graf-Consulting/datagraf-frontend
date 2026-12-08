import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { requireAdmin } from "@/lib/auth";
import {
  ACTION_LABELS,
  ROLE_LABELS,
  listUsers,
  usageOverview,
  type AdminUserRow,
  type UsageOverview,
} from "@/lib/admin-data";
import type { AppRole } from "@/lib/supabase/database.types";
import { PageHero } from "@/components/ui/PageHero";
import { Badge } from "@/components/ui/Badge";
import { Notice } from "@/components/ui/Notice";
import { SectionCard } from "@/components/ui/SectionCard";
import { StatCard } from "@/components/ui/StatCard";
import { AdminTabs } from "@/components/admin/AdminTabs";

const ROLES: AppRole[] = ["cliente", "analista", "admin"];

// Períodos fixos (a RPC aceita até 92 dias). Datas no fuso de São Paulo, como as views de uso.
const PERIODS = {
  mes: { label: "Este mês", days: null },
  "30d": { label: "Últimos 30 dias", days: 30 },
  "90d": { label: "Últimos 90 dias", days: 90 },
} as const;
type PeriodKey = keyof typeof PERIODS;

const ymd = (d: Date) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(d);

function rangeFor(key: PeriodKey) {
  const today = ymd(new Date());
  const days = PERIODS[key].days;
  if (days === null) return { from: `${today.slice(0, 8)}01`, to: today };
  const start = new Date(`${today}T12:00:00Z`);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  return { from: start.toISOString().slice(0, 10), to: today };
}

const fmtDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("pt-BR");
const actionLabel = (a: string) => ACTION_LABELS[a] ?? a;

type Totals = { confirmadas: number; estornadas: number };

// Soma por chave; as quantidades de ações diferentes nunca se misturam (unidades diferentes)
function sumBy(rows: UsageOverview["daily"], key: (r: UsageOverview["daily"][number]) => string) {
  const out = new Map<string, Totals>();
  for (const r of rows) {
    const k = key(r);
    const t = out.get(k) ?? { confirmadas: 0, estornadas: 0 };
    t.confirmadas += Number(r.confirmadas) || 0;
    t.estornadas += Number(r.estornadas) || 0;
    out.set(k, t);
  }
  return out;
}

function Cell({ t }: { t: Totals | undefined }) {
  if (!t || (t.confirmadas === 0 && t.estornadas === 0)) {
    return <span className="text-fg-faint">—</span>;
  }
  return (
    <>
      <span className="tabular-nums text-fg">{t.confirmadas}</span>
      {t.estornadas > 0 && (
        <span className="ml-1.5 text-xs text-fg-faint">· {t.estornadas} estornadas</span>
      )}
    </>
  );
}

export default async function AdminUsagePage({
  searchParams,
}: {
  searchParams: Promise<{ periodo?: string }>;
}) {
  await requireAdmin();
  const { periodo } = await searchParams;
  const period: PeriodKey =
    periodo && Object.hasOwn(PERIODS, periodo) ? (periodo as PeriodKey) : "mes";
  const { from, to } = rangeFor(period);

  let data: UsageOverview | null = null;
  let users = new Map<string, AdminUserRow>();
  try {
    const [overview, list] = await Promise.all([
      usageOverview(from, to),
      // Para mostrar nome e papel de quem aparece no ranking
      listUsers({ limit: 200, offset: 0 }),
    ]);
    data = overview;
    users = new Map(list.rows.map((u) => [u.user_id, u]));
  } catch (e) {
    console.error("[admin] falha ao carregar o painel de uso", e);
  }

  const daily = data?.daily ?? [];
  const actions = [...new Set(daily.map((r) => r.acao))].sort();
  const byRoleAction = sumBy(daily, (r) => `${r.role}|${r.acao}`);
  const byModeRole = sumBy(daily, (r) => `${r.acao}|${r.modo ?? ""}|${r.role}`);
  const byAction = sumBy(daily, (r) => r.acao);
  const modes = [...new Set(daily.map((r) => `${r.acao}|${r.modo ?? ""}`))].sort();
  const health = (data?.health ?? []).reduce(
    (acc, h) => ({
      ttl: acc.ttl + (Number(h.estornos_ttl) || 0),
      r403: acc.r403 + (Number(h.rejeicoes_403) || 0),
      r429: acc.r429 + (Number(h.rejeicoes_429) || 0),
    }),
    { ttl: 0, r403: 0, r429: 0 },
  );

  return (
    <main className="mx-auto max-w-6xl space-y-8 px-4 pb-16 pt-8">
      <PageHero
        title="Administração"
        description="Usuários, papéis, planos e cotas. Toda alteração fica registrada na auditoria."
      />

      <AdminTabs active="uso" />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Período" className="flex flex-wrap gap-2">
          {(Object.keys(PERIODS) as PeriodKey[]).map((key) => (
            <Link
              key={key}
              href={key === "mes" ? "/admin/uso" : `/admin/uso?periodo=${key}`}
              aria-current={key === period ? "page" : undefined}
              className={`rounded-lg border px-3 py-1.5 text-sm transition-colors ${
                key === period
                  ? "border-accent/20 bg-accent/10 text-accent-fg"
                  : "border-overlay/[0.08] text-fg-subtle hover:border-accent/30 hover:text-fg-strong"
              }`}
            >
              {PERIODS[key].label}
            </Link>
          ))}
        </nav>
        <p className="text-xs text-fg-faint">
          {fmtDay(from)} a {fmtDay(to)} · inclui clientes, analistas e admins
        </p>
      </div>

      {!data ? (
        <Notice tone="error">
          Não foi possível carregar o uso. Tente de novo; o detalhe do erro fica no log do servidor.
        </Notice>
      ) : daily.length === 0 ? (
        <SectionCard title="Uso no período">
          <p className="text-sm text-fg-muted">Nenhum uso registrado no período.</p>
        </SectionCard>
      ) : (
        <>
          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {actions.map((a) => (
              <StatCard
                key={a}
                label={`${actionLabel(a)} confirmadas`}
                value={String(byAction.get(a)?.confirmadas ?? 0)}
                hint={
                  byAction.get(a)?.estornadas
                    ? `${byAction.get(a)?.estornadas} estornadas`
                    : undefined
                }
              />
            ))}
          </section>

          <SectionCard
            title="Por papel"
            description="Quantidade confirmada no período. Analistas e admins não têm limite, mas o uso fica registrado."
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs uppercase tracking-wider text-fg-faint">
                  <tr>
                    <th className="py-2 pr-4">Papel</th>
                    {actions.map((a) => (
                      <th key={a} className="py-2 pr-4">
                        {actionLabel(a)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ROLES.map((role) => (
                    <tr key={role} className="border-t border-overlay/[0.04]">
                      <td className="py-2 pr-4">
                        <Badge tone={role === "admin" ? "accent" : "neutral"}>
                          {ROLE_LABELS[role]}
                        </Badge>
                      </td>
                      {actions.map((a) => (
                        <td key={a} className="py-2 pr-4">
                          <Cell t={byRoleAction.get(`${role}|${a}`)} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>

          <SectionCard title="Por ação e modo" description="Quantidade confirmada, por papel.">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs uppercase tracking-wider text-fg-faint">
                  <tr>
                    <th className="py-2 pr-4">Ação · modo</th>
                    {ROLES.map((role) => (
                      <th key={role} className="py-2 pr-4">
                        {ROLE_LABELS[role]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {modes.map((m) => {
                    const [acao, modo] = m.split("|");
                    return (
                      <tr key={m} className="border-t border-overlay/[0.04]">
                        <td className="py-2 pr-4 text-fg">
                          {actionLabel(acao)}
                          {modo && <span className="text-fg-faint"> · {modo}</span>}
                        </td>
                        {ROLES.map((role) => (
                          <td key={role} className="py-2 pr-4">
                            <Cell t={byModeRole.get(`${m}|${role}`)} />
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </SectionCard>

          <SectionCard
            title="Quem mais usa"
            description="Até 10 usuários, por quantidade (sem estornos), somando todas as ações."
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs uppercase tracking-wider text-fg-faint">
                  <tr>
                    <th className="py-2 pr-4">Usuário</th>
                    <th className="py-2 pr-4">Papel</th>
                    <th className="py-2 pr-4">Eventos</th>
                    <th className="py-2 pr-4">Quantidade</th>
                    <th className="py-2">
                      <span className="sr-only">Ações</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.top_users.map((t) => {
                    const u = users.get(t.user_id);
                    return (
                      <tr key={t.user_id} className="border-t border-overlay/[0.04]">
                        <td className="py-2 pr-4">
                          <p className="text-fg">{u?.nome || t.email}</p>
                          {u?.nome && <p className="text-xs text-fg-subtle">{t.email}</p>}
                        </td>
                        <td className="py-2 pr-4">
                          {u?.role ? (
                            <Badge tone={u.role === "admin" ? "accent" : "neutral"}>
                              {ROLE_LABELS[u.role]}
                            </Badge>
                          ) : (
                            <span className="text-fg-faint">—</span>
                          )}
                        </td>
                        <td className="py-2 pr-4 tabular-nums text-fg">{t.eventos}</td>
                        <td className="py-2 pr-4 tabular-nums text-fg">{t.quantidade}</td>
                        <td className="py-2 text-right">
                          <Link
                            href={`/admin/usuarios/${t.user_id}`}
                            className="inline-flex items-center gap-1 whitespace-nowrap text-accent-fg hover:underline"
                          >
                            Ver <ChevronRight className="h-4 w-4" />
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </>
      )}

      {data && (
        <SectionCard
          title="Saúde do mecanismo"
          description="Recusas registradas pela API e reservas que expiraram sem confirmação."
        >
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard label="Recusas sem acesso (403)" value={String(health.r403)} />
            <StatCard label="Recusas por cota (429)" value={String(health.r429)} />
            <StatCard label="Estornos por TTL" value={String(health.ttl)} />
          </div>
        </SectionCard>
      )}
    </main>
  );
}
