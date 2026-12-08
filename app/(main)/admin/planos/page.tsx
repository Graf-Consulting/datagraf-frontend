import { requireAdmin } from "@/lib/auth";
import { feedbackFrom } from "@/lib/admin-feedback";
import { listPlans, type PlanRow } from "@/lib/admin-data";
import { PageHero } from "@/components/ui/PageHero";
import { Badge } from "@/components/ui/Badge";
import { Notice } from "@/components/ui/Notice";
import { SectionCard } from "@/components/ui/SectionCard";
import { buttonPrimary, fieldLabel, inputClass } from "@/components/ui/form-styles";
import { AdminTabs } from "@/components/admin/AdminTabs";
import { updatePlanLimitsAction } from "../actions";

export default async function AdminPlansPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; erro?: string }>;
}) {
  await requireAdmin();
  const feedback = feedbackFrom(await searchParams);
  let plans: PlanRow[] | null = null;
  try {
    plans = (await listPlans()).rows;
  } catch (e) {
    console.error("[admin] falha ao listar planos", e);
  }

  return (
    <main className="mx-auto max-w-6xl space-y-8 px-4 pb-16 pt-8">
      <PageHero
        title="Administração"
        description="Usuários, papéis, planos e cotas. Toda alteração fica registrada na auditoria."
      />

      <AdminTabs active="planos" />

      <p className="text-sm text-fg-muted">
        Os limites ficam no banco e mudam sem código novo. A mudança vale já no ciclo aberto de quem
        usa o plano; ciclos fechados não mudam.
      </p>

      {feedback && <Notice tone={feedback.tone}>{feedback.text}</Notice>}

      <div className="grid gap-6 lg:grid-cols-2">
        {(plans ?? []).map((p) => (
          <SectionCard
            key={p.slug}
            title={p.nome}
            actions={
              <span className="flex flex-wrap gap-2">
                <Badge tone="neutral">{p.slug}</Badge>
                <Badge tone="neutral">
                  {p.clientes} {p.clientes === 1 ? "cliente" : "clientes"}
                </Badge>
                {!p.ativo && <Badge tone="danger">inativo</Badge>}
              </span>
            }
          >
            <form action={updatePlanLimitsAction} className="space-y-3">
              <input type="hidden" name="plan" value={p.slug} />
              <label className={fieldLabel}>
                Limites (JSON completo: substitui o atual)
                <textarea
                  name="limits"
                  rows={8}
                  defaultValue={JSON.stringify(p.limits, null, 2)}
                  className={`${inputClass} font-mono text-xs`}
                />
              </label>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button className={buttonPrimary}>Salvar limites</button>
                <span className="text-xs text-fg-faint">
                  Atualizado em {new Date(p.updated_at).toLocaleString("pt-BR")}
                </span>
              </div>
            </form>
          </SectionCard>
        ))}
      </div>

      {!plans && (
        <Notice tone="error">
          Não foi possível carregar os planos. Tente de novo; o detalhe do erro fica no log do
          servidor.
        </Notice>
      )}

      <p className="text-xs text-fg-faint">
        Chaves: <code>acessos</code> (lista, ex.: &quot;simulador:single_pair&quot;),{" "}
        <code>simulacoes_por_mes</code>, <code>consultas_por_mes</code>,{" "}
        <code>extrator_linhas_por_consulta</code>. Chave ausente = sem teto.
      </p>
    </main>
  );
}
