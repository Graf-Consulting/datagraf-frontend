import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireAdmin } from "@/lib/auth";
import {
  AUDIT_LABELS,
  AdminRpcError,
  COUNTER_LABELS,
  ROLE_LABELS,
  getUser,
  listUsageEvents,
  type AdminUserDetail,
  type UsageEventRow,
} from "@/lib/admin-data";
import { feedbackFrom } from "@/lib/admin-feedback";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Notice } from "@/components/ui/Notice";
import { SectionCard } from "@/components/ui/SectionCard";
import { UsageBar } from "@/components/ui/UsageBar";
import { Select } from "@/components/ui/Select";
import {
  buttonDanger,
  buttonPrimary,
  buttonSecondary,
  fieldLabel,
  inputClass,
} from "@/components/ui/form-styles";
import {
  banUserAction,
  releasePlanAction,
  revokeSessionsAction,
  setContractEndDateAction,
  setOverrideAction,
  setRoleAction,
  unbanUserAction,
} from "../../actions";

const ROLES = ["cliente", "analista", "admin"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const fmtDate = (d: string | null | undefined) =>
  d ? new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString("pt-BR") : "—";
const fmtDateTime = (d: string | null | undefined) =>
  d ? new Date(d).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—";

const EVENT_TONES: Record<UsageEventRow["status"], BadgeTone> = {
  confirmado: "accent",
  reservado: "neutral",
  estornado: "danger",
};

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-fg-subtle">{label}</dt>
      <dd className="mt-0.5 text-sm text-fg">{children}</dd>
    </div>
  );
}

function Json({ value }: { value: unknown }) {
  return (
    <pre className="overflow-x-auto rounded-lg bg-base/60 p-3 font-mono text-xs text-fg-muted">
      {JSON.stringify(value ?? {}, null, 2)}
    </pre>
  );
}

export default async function AdminUserPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string; erro?: string }>;
}) {
  const claims = await requireAdmin();
  const { id } = await params;
  const feedback = feedbackFrom(await searchParams);
  if (!UUID.test(id)) notFound();

  let detail: AdminUserDetail;
  try {
    detail = await getUser(id);
  } catch (e) {
    if (e instanceof AdminRpcError && e.code === "P0002") notFound();
    throw e;
  }

  let events: UsageEventRow[] | null = null;
  try {
    events = (await listUsageEvents(id, 20)).rows;
  } catch (e) {
    console.error("[admin] falha ao listar eventos de uso", e);
  }

  const { user, role, status, quota, current_period: period } = detail;
  const isSelf = claims.sub === id;
  const isCliente = role === "cliente";
  const isBanned = status === "desativado";
  const counters = Object.entries(period?.counters ?? {});

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 pb-16 pt-8">
      <Link
        href="/admin"
        className="-my-3 inline-flex items-center gap-2 py-3 text-sm text-fg-subtle transition-colors hover:text-accent-fg"
      >
        <ArrowLeft className="h-4 w-4" /> Voltar para usuários
      </Link>

      <header className="glass-accent rounded-2xl p-8">
        <h1 className="text-2xl font-bold text-fg-strong">{user.nome || user.email}</h1>
        <p className="mt-1 text-sm text-fg-muted">
          {user.email} · login por {user.provider ?? "?"}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Badge tone={role === "admin" ? "accent" : "neutral"}>
            {role ? ROLE_LABELS[role] : "sem papel"}
          </Badge>
          {isCliente && quota && <Badge tone="neutral">plano {quota.plan_nome}</Badge>}
          {isBanned && <Badge tone="danger">banido</Badge>}
          {isSelf && <Badge tone="neutral">você</Badge>}
        </div>
        <dl className="mt-6 grid grid-cols-2 gap-4 md:grid-cols-3">
          <Fact label="Cadastro">{fmtDateTime(user.created_at)}</Fact>
          <Fact label="Último acesso">{fmtDateTime(user.last_sign_in_at)}</Fact>
          <Fact label="Sessões ativas">{detail.sessions_ativas}</Fact>
        </dl>
      </header>

      {feedback && <Notice tone={feedback.tone}>{feedback.text}</Notice>}

      <SectionCard
        title="Papel"
        description="Mudar o papel encerra as sessões do usuário; o novo papel vale no próximo login."
      >
        <form action={setRoleAction} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="target" value={id} />
          <Select
            name="role"
            label="Novo papel"
            defaultValue={role ?? "cliente"}
            options={ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))}
          />
          <label className={`${fieldLabel} min-w-48 flex-1`}>
            Nota (opcional)
            <input
              name="nota"
              placeholder="ex.: onboarding de colaborador"
              className={inputClass}
            />
          </label>
          <button className={buttonPrimary}>Salvar papel</button>
        </form>
      </SectionCard>

      {isCliente && (
        <SectionCard title="Plano e cota">
          <dl className="grid grid-cols-2 gap-4 md:grid-cols-3">
            <Fact label="Plano">{quota ? `${quota.plan_nome} (${quota.plan_slug})` : "—"}</Fact>
            <Fact label="Âncora do ciclo">{fmtDate(quota?.anchor_date)}</Fact>
            <Fact label="Ciclo atual">
              {period ? `${fmtDate(period.start)} a ${fmtDate(period.end)}` : "—"}
            </Fact>
            <Fact label="Fim de contrato">{fmtDate(quota?.contract_end_date)}</Fact>
            <Fact label="Liberado por">{quota?.released_by_email ?? "sistema"}</Fact>
            <Fact label="Liberado em">{fmtDateTime(quota?.released_at)}</Fact>
          </dl>

          <div className="space-y-3">
            <p className="text-xs text-fg-subtle">Saldo no ciclo atual</p>
            {counters.map(([chave, c]) => (
              <UsageBar
                key={chave}
                label={COUNTER_LABELS[chave] ?? chave}
                usadas={c.usado}
                limite={c.limite}
              />
            ))}
            {counters.length === 0 && (
              <p className="text-sm text-fg-muted">Sem contadores no ciclo atual.</p>
            )}
          </div>

          <div>
            <p className="mb-1 text-xs text-fg-subtle">
              Limite efetivo (plano + overrides, resolvido no banco)
            </p>
            <Json value={detail.effective_limits.limits} />
          </div>

          <form
            action={setContractEndDateAction}
            className="space-y-3 border-t border-overlay/[0.06] pt-4"
          >
            <input type="hidden" name="target" value={id} />
            <p className="text-sm font-medium text-fg">Fim de contrato</p>
            <div className="flex flex-wrap items-end gap-3">
              <label className={fieldLabel}>
                Data (vazio limpa)
                <input
                  type="date"
                  name="contract_end_date"
                  defaultValue={quota?.contract_end_date?.slice(0, 10) ?? ""}
                  className={inputClass}
                />
              </label>
              <label className={`${fieldLabel} min-w-48 flex-1`}>
                Nota (opcional)
                <input name="nota" placeholder="ex.: renovação assinada" className={inputClass} />
              </label>
              <button className={buttonSecondary}>Salvar data</button>
            </div>
            <p className="text-xs text-fg-faint">
              Só registra a data: não mexe no plano, na âncora nem no saldo. Sem efeito nos limites
              na v1.
            </p>
          </form>

          <form
            action={releasePlanAction}
            className="space-y-3 border-t border-overlay/[0.06] pt-4"
          >
            <input type="hidden" name="target" value={id} />
            <p className="text-sm font-medium text-fg">Liberar plano</p>
            <p className="rounded-lg border border-overlay/[0.08] bg-overlay/[0.04] p-3 text-xs text-fg-muted">
              <strong className="text-fg">Atenção:</strong> liberar um plano fecha o ciclo atual e
              abre outro com âncora em hoje, e o saldo volta ao limite do plano. O histórico de
              usado e não usado fica guardado. Use o plano &quot;teste&quot; para rebaixar um
              cliente que não renovou.
            </p>
            <div className="grid gap-3 md:grid-cols-2">
              <Select
                name="plan"
                label="Plano"
                defaultValue={quota?.plan_slug}
                options={detail.plans_disponiveis.map((p) => ({
                  value: p.slug,
                  label: `${p.nome} (${p.slug})`,
                }))}
              />
              <label className={fieldLabel}>
                Fim de contrato (opcional)
                <input type="date" name="contract_end_date" className={inputClass} />
              </label>
            </div>
            <label className={fieldLabel}>
              Overrides (JSON, opcional)
              <textarea
                name="overrides"
                rows={3}
                placeholder='{"simulacoes_por_mes": 100}'
                className={`${inputClass} font-mono`}
              />
            </label>
            <button className={buttonPrimary}>Liberar plano (novo ciclo a partir de hoje)</button>
          </form>

          <form
            action={setOverrideAction}
            className="space-y-3 border-t border-overlay/[0.06] pt-4"
          >
            <input type="hidden" name="target" value={id} />
            <label className={fieldLabel}>
              Overrides do cliente (substitui os atuais; vale já no ciclo atual; null remove o teto)
              <textarea
                name="overrides"
                rows={3}
                defaultValue={JSON.stringify(quota?.overrides ?? {}, null, 2)}
                className={`${inputClass} font-mono`}
              />
            </label>
            <button className={buttonPrimary}>Salvar overrides</button>
          </form>
        </SectionCard>
      )}

      {isCliente && (
        <SectionCard title="Histórico de ciclos" description="Últimos 12 ciclos.">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase tracking-wider text-fg-faint">
                <tr>
                  <th className="py-2 pr-4">Período</th>
                  <th className="py-2 pr-4">Plano</th>
                  <th className="py-2">Uso (usado / limite · não usado)</th>
                </tr>
              </thead>
              <tbody>
                {detail.periods.map((p) => (
                  <tr key={p.id} className="border-t border-overlay/[0.04]">
                    <td className="whitespace-nowrap py-2 pr-4 text-fg">
                      {fmtDate(p.start)} a {fmtDate(p.end)}
                      {!p.closed_at && <Badge className="ml-2">atual</Badge>}
                    </td>
                    <td className="py-2 pr-4 text-fg-muted">{p.plan_slug}</td>
                    <td className="py-2 text-xs text-fg-muted">
                      {Object.entries(p.usage_summary ?? {}).map(([k, v]) => (
                        <span key={k} className="mr-3 whitespace-nowrap">
                          {COUNTER_LABELS[k] ?? k}: {v.usado}/{v.limite} · {v.nao_usado} não usado
                        </span>
                      ))}
                    </td>
                  </tr>
                ))}
                {detail.periods.length === 0 && (
                  <tr>
                    <td colSpan={3} className="py-4 text-center text-fg-subtle">
                      Sem ciclos registrados.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      <SectionCard title="Uso recente" description="Últimos 20 eventos de uso.">
        {events === null ? (
          <Notice tone="error">Não foi possível carregar os eventos de uso.</Notice>
        ) : events.length === 0 ? (
          <p className="text-sm text-fg-muted">Nenhum uso registrado.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase tracking-wider text-fg-faint">
                <tr>
                  <th className="py-2 pr-4">Quando</th>
                  <th className="py-2 pr-4">Ação</th>
                  <th className="py-2 pr-4">Qtd.</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.id} className="border-t border-overlay/[0.04]">
                    <td className="whitespace-nowrap py-2 pr-4 text-fg">
                      {fmtDateTime(e.reserved_at)}
                    </td>
                    <td className="py-2 pr-4 text-fg-muted">
                      {e.acao}
                      {e.modo && <span className="text-fg-faint"> · {e.modo}</span>}
                    </td>
                    <td className="py-2 pr-4 tabular-nums text-fg">{e.quantidade}</td>
                    <td className="py-2">
                      <Badge tone={EVENT_TONES[e.status]}>{e.status}</Badge>
                      {e.refund_reason && (
                        <span className="ml-2 text-xs text-fg-faint">{e.refund_reason}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <SectionCard title="Sessões e acesso">
        <form action={revokeSessionsAction} className="flex flex-wrap items-center gap-3">
          <input type="hidden" name="target" value={id} />
          <button className={buttonSecondary}>Encerrar sessões</button>
          <span className="text-xs text-fg-faint">O token atual expira em até 15 minutos.</span>
        </form>

        {!isSelf && !isBanned && (
          <form action={banUserAction} className="space-y-3 border-t border-overlay/[0.06] pt-4">
            <input type="hidden" name="target" value={id} />
            <p className="text-sm text-fg">
              Banir desliga o acesso de vez (desligamento de colaborador ou bloqueio de cliente). A
              conta e o histórico de uso são preservados; nada é apagado.
            </p>
            <div className="grid gap-3 md:grid-cols-2">
              <label className={fieldLabel}>
                Motivo
                <input
                  name="nota"
                  placeholder="ex.: desligamento em 30/11"
                  className={inputClass}
                />
              </label>
              <label className={fieldLabel}>
                Digite BANIR para confirmar
                <input name="confirm" autoComplete="off" className={inputClass} />
              </label>
            </div>
            <button className={buttonDanger}>Banir usuário</button>
          </form>
        )}

        {isBanned && (
          <form action={unbanUserAction} className="space-y-3 border-t border-overlay/[0.06] pt-4">
            <input type="hidden" name="target" value={id} />
            <p className="text-sm text-fg">
              Reativar devolve o acesso com o mesmo papel de antes. Se era colaborador, confira se a
              conta Microsoft 365 já foi reativada.
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <label className={`${fieldLabel} min-w-48 flex-1`}>
                Motivo
                <input name="nota" placeholder="ex.: readmitido" className={inputClass} />
              </label>
              <button className={buttonPrimary}>Reativar usuário</button>
            </div>
          </form>
        )}
      </SectionCard>

      <SectionCard title="Auditoria recente" description="Últimas 20 alterações neste usuário.">
        {detail.recent_audit.length === 0 ? (
          <p className="text-sm text-fg-muted">Sem registros.</p>
        ) : (
          <ul className="divide-y divide-overlay/[0.04]">
            {detail.recent_audit.map((a) => (
              <li key={a.id} className="py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm font-medium text-fg">{AUDIT_LABELS[a.acao] ?? a.acao}</p>
                  <p className="text-xs text-fg-subtle">{fmtDateTime(a.created_at)}</p>
                </div>
                <p className="mt-0.5 text-xs text-fg-muted">
                  por {a.actor_email ?? "sistema (bootstrap ou migration)"}
                  {a.nota && <> · “{a.nota}”</>}
                </p>
                <details className="mt-2 text-xs">
                  <summary className="cursor-pointer text-fg-subtle hover:text-accent-fg">
                    Antes e depois
                  </summary>
                  <div className="mt-2 grid gap-2 md:grid-cols-2">
                    <Json value={a.before} />
                    <Json value={a.after} />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </main>
  );
}
