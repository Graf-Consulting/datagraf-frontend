import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireAdmin } from "@/lib/auth";
import { COUNTER_LABELS } from "@/lib/admin-data";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { EffectiveLimits } from "@/lib/entitlements";
import {
  banUserAction,
  releasePlanAction,
  revokeSessionsAction,
  setOverrideAction,
  setRoleAction,
} from "../../actions";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const input =
  "mt-1 block w-full rounded-lg border border-overlay/[0.08] bg-base/60 px-3 py-2 text-sm text-fg";
const button = "rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white";

type Summary = Record<string, { limite: number; usado: number; nao_usado: number }>;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="glass-card space-y-4 rounded-2xl p-6">
      <h2 className="text-lg font-semibold text-fg-strong">{title}</h2>
      {children}
    </section>
  );
}

const fmtDate = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("pt-BR");

export default async function AdminUserPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string; erro?: string }>;
}) {
  const claims = await requireAdmin();
  const { id } = await params;
  const { ok, erro } = await searchParams;
  if (!UUID.test(id)) notFound();

  const admin = createAdminClient();
  const supabase = await createClient();

  const [
    { data: authUser },
    { data: roleRow },
    { data: quota },
    { data: periods },
    { data: plans },
    { data: audit },
    { data: eff },
  ] = await Promise.all([
    admin.auth.admin.getUserById(id),
    supabase.from("user_roles").select("role, status").eq("user_id", id).maybeSingle(),
    supabase
      .from("user_quotas")
      .select("overrides, anchor_date, contract_end_date, plans(slug, nome)")
      .eq("user_id", id)
      .maybeSingle(),
    supabase
      .from("quota_periods")
      .select("id, period_start, period_end, closed_at, usage_summary, plans(slug)")
      .eq("user_id", id)
      .order("created_at", { ascending: false })
      .limit(24),
    supabase.from("plans").select("slug, nome").eq("ativo", true).order("slug"),
    supabase
      .from("audit_log")
      .select("id, acao, before, after, nota, created_at, actor_id")
      .eq("target_user_id", id)
      .order("created_at", { ascending: false })
      .limit(20),
    // Limite efetivo resolvido no banco (função única), não o JSON cru
    admin.rpc("resolve_effective_limits", { p_user_id: id }),
  ]);

  const user = authUser?.user;
  if (!user) notFound();

  // Contadores do ciclo aberto (o resumo dos fechados fica em usage_summary)
  const openPeriod = periods?.find((p) => !p.closed_at);
  const { data: openCounters } = openPeriod
    ? await supabase
        .from("usage_counters")
        .select("chave, usadas, limite")
        .eq("quota_period_id", openPeriod.id)
    : { data: [] };

  const limits = (eff as unknown as EffectiveLimits | null) ?? null;
  const name = (user.user_metadata as { full_name?: string })?.full_name;
  const isSelf = claims.sub === id;
  const isCliente = roleRow?.role === "cliente";
  const planSlug = (quota?.plans as { slug: string } | null)?.slug;

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 pb-16 pt-8">
      <Link
        href="/admin"
        className="inline-flex items-center gap-2 text-sm text-fg-subtle hover:text-accent-fg"
      >
        <ArrowLeft className="h-4 w-4" /> Voltar para usuários
      </Link>

      <header className="glass-accent rounded-2xl p-8">
        <h1 className="text-2xl font-bold text-fg-strong">{name || user.email}</h1>
        <p className="mt-1 text-sm text-fg-muted">
          {user.email} · login por {(user.app_metadata as { provider?: string })?.provider ?? "?"} ·
          papel <strong>{roleRow?.role ?? "sem papel"}</strong>
          {roleRow?.status === "desativado" && " · BANIDO"}
        </p>
      </header>

      {ok && (
        <p className="rounded-xl border border-accent/20 bg-accent/10 p-4 text-sm text-accent-fg">
          {ok}
        </p>
      )}
      {erro && (
        <p className="rounded-xl border border-overlay/[0.12] bg-surface p-4 text-sm text-fg">
          Erro: {erro}
        </p>
      )}

      <Section title="Papel">
        <form action={setRoleAction} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="target" value={id} />
          <label className="text-xs text-fg-subtle">
            Novo papel
            <select name="role" defaultValue={roleRow?.role ?? "cliente"} className={input}>
              <option value="cliente">cliente</option>
              <option value="analista">analista</option>
              <option value="admin">admin</option>
            </select>
          </label>
          <label className="flex-1 text-xs text-fg-subtle">
            Nota (opcional)
            <input name="nota" placeholder="ex.: onboarding de colaborador" className={input} />
          </label>
          <button className={button}>Salvar papel</button>
        </form>
        <p className="text-xs text-fg-faint">
          Mudar o papel encerra as sessões do usuário; o novo papel vale no próximo login.
        </p>
      </Section>

      {isCliente && (
        <Section title="Plano e cota">
          <dl className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
            <div>
              <dt className="text-xs text-fg-subtle">Plano</dt>
              <dd className="text-fg">{planSlug ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-fg-subtle">Âncora do ciclo</dt>
              <dd className="text-fg">{quota?.anchor_date ? fmtDate(quota.anchor_date) : "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-fg-subtle">Ciclo atual</dt>
              <dd className="text-fg">
                {openPeriod
                  ? `${fmtDate(openPeriod.period_start)} a ${fmtDate(openPeriod.period_end)}`
                  : "—"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-fg-subtle">Próxima renovação</dt>
              <dd className="text-fg">{openPeriod ? fmtDate(openPeriod.period_end) : "—"}</dd>
            </div>
          </dl>

          <div className="text-sm">
            <p className="mb-1 text-xs text-fg-subtle">Saldo no ciclo atual</p>
            {(openCounters ?? []).map((c) => (
              <p key={c.chave} className="text-fg">
                {COUNTER_LABELS[c.chave] ?? c.chave}: {c.usadas} de {c.limite} (restam{" "}
                {c.limite - c.usadas})
              </p>
            ))}
          </div>

          <div className="text-sm">
            <p className="mb-1 text-xs text-fg-subtle">
              Limite efetivo (plano + overrides, resolvido no banco)
            </p>
            <pre className="overflow-x-auto rounded-lg bg-base/60 p-3 text-xs text-fg-muted">
              {JSON.stringify(limits?.limits ?? {}, null, 2)}
            </pre>
          </div>

          <form
            action={releasePlanAction}
            className="space-y-3 border-t border-overlay/[0.06] pt-4"
          >
            <input type="hidden" name="target" value={id} />
            <p className="text-sm font-medium text-fg">Liberar plano</p>
            <div className="grid gap-3 md:grid-cols-2">
              <label className="text-xs text-fg-subtle">
                Plano
                <select name="plan" defaultValue="starter-pack" className={input}>
                  {(plans ?? []).map((p) => (
                    <option key={p.slug} value={p.slug}>
                      {p.nome} ({p.slug})
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs text-fg-subtle">
                Fim de contrato (opcional, sem efeito na v1)
                <input type="date" name="contract_end_date" className={input} />
              </label>
            </div>
            <label className="block text-xs text-fg-subtle">
              Overrides (JSON, opcional)
              <textarea
                name="overrides"
                rows={3}
                placeholder='{"simulacoes_por_mes": 100}'
                className={`${input} font-mono`}
              />
            </label>
            <button className={button}>Liberar plano (novo ciclo a partir de hoje)</button>
            <p className="text-xs text-fg-faint">
              Fecha o ciclo atual (o histórico de usado e não usado fica guardado) e abre um novo
              com âncora em hoje. Use o plano &quot;teste&quot; para rebaixar um cliente que não
              renovou.
            </p>
          </form>

          <form
            action={setOverrideAction}
            className="space-y-3 border-t border-overlay/[0.06] pt-4"
          >
            <input type="hidden" name="target" value={id} />
            <label className="block text-xs text-fg-subtle">
              Overrides do cliente (substitui os atuais; vale já no ciclo atual; null remove o teto)
              <textarea
                name="overrides"
                rows={3}
                defaultValue={JSON.stringify(quota?.overrides ?? {}, null, 2)}
                className={`${input} font-mono`}
              />
            </label>
            <button className={button}>Salvar overrides</button>
          </form>
        </Section>
      )}

      {isCliente && (
        <Section title="Histórico de ciclos">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wider text-fg-faint">
              <tr>
                <th className="py-2">Período</th>
                <th className="py-2">Plano</th>
                <th className="py-2">Uso (usado / limite · não usado)</th>
              </tr>
            </thead>
            <tbody>
              {(periods ?? []).map((p) => {
                const summary: Summary = p.closed_at
                  ? ((p.usage_summary as Summary | null) ?? {})
                  : Object.fromEntries(
                      (openCounters ?? []).map((c) => [
                        c.chave,
                        { limite: c.limite, usado: c.usadas, nao_usado: c.limite - c.usadas },
                      ]),
                    );
                return (
                  <tr key={p.id} className="border-t border-overlay/[0.04]">
                    <td className="py-2 text-fg">
                      {fmtDate(p.period_start)} a {fmtDate(p.period_end)}
                      {!p.closed_at && <span className="ml-2 text-xs text-accent-fg">atual</span>}
                    </td>
                    <td className="py-2 text-fg-muted">
                      {(p.plans as { slug: string } | null)?.slug}
                    </td>
                    <td className="py-2 text-xs text-fg-muted">
                      {Object.entries(summary).map(([k, v]) => (
                        <span key={k} className="mr-3 whitespace-nowrap">
                          {COUNTER_LABELS[k] ?? k}: {v.usado}/{v.limite} · {v.nao_usado} não usado
                        </span>
                      ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Section>
      )}

      <Section title="Sessões e desligamento">
        <form action={revokeSessionsAction} className="flex items-center gap-3">
          <input type="hidden" name="target" value={id} />
          <button className={button}>Encerrar sessões</button>
          <span className="text-xs text-fg-faint">O token atual expira em até 15 minutos.</span>
        </form>

        {!isSelf && roleRow?.status !== "desativado" && (
          <form action={banUserAction} className="space-y-3 border-t border-overlay/[0.06] pt-4">
            <input type="hidden" name="target" value={id} />
            <p className="text-sm text-fg">
              Banir desliga o acesso de vez (desligamento de colaborador ou bloqueio de cliente). A
              conta e o histórico de uso são preservados; nada é apagado.
            </p>
            <div className="grid gap-3 md:grid-cols-2">
              <label className="text-xs text-fg-subtle">
                Motivo
                <input name="nota" placeholder="ex.: desligamento em 30/11" className={input} />
              </label>
              <label className="text-xs text-fg-subtle">
                Digite BANIR para confirmar
                <input name="confirm" autoComplete="off" className={input} />
              </label>
            </div>
            <button className={button}>Banir usuário</button>
          </form>
        )}
      </Section>

      <Section title="Auditoria recente">
        <ul className="space-y-2 text-xs text-fg-muted">
          {(audit ?? []).map((a) => (
            <li key={a.id}>
              <span className="text-fg">{new Date(a.created_at).toLocaleString("pt-BR")}</span> ·{" "}
              {a.acao}
              {a.nota ? ` · ${a.nota}` : ""} · antes {JSON.stringify(a.before)} → depois{" "}
              {JSON.stringify(a.after)}
            </li>
          ))}
          {(audit ?? []).length === 0 && <li>Sem registros.</li>}
        </ul>
      </Section>
    </main>
  );
}
