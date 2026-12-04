import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { PageHero } from "@/components/ui/PageHero";
import { updatePlanLimitsAction } from "../actions";

export default async function AdminPlansPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; erro?: string }>;
}) {
  await requireAdmin();
  const { ok, erro } = await searchParams;
  const supabase = await createClient();
  const { data: plans } = await supabase
    .from("plans")
    .select("slug, nome, limits, ativo")
    .order("slug");

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 pb-16 pt-8">
      <Link
        href="/admin"
        className="inline-flex items-center gap-2 text-sm text-fg-subtle hover:text-accent-fg"
      >
        <ArrowLeft className="h-4 w-4" /> Voltar para usuários
      </Link>
      <PageHero
        title="Planos e limites"
        description="Os limites ficam no banco e mudam sem código novo. A mudança vale já no ciclo aberto de quem usa o plano; ciclos fechados não mudam."
      />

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

      {(plans ?? []).map((p) => (
        <form
          key={p.slug}
          action={updatePlanLimitsAction}
          className="glass-card space-y-3 rounded-2xl p-6"
        >
          <input type="hidden" name="plan" value={p.slug} />
          <h2 className="text-lg font-semibold text-fg-strong">
            {p.nome} <span className="text-sm font-normal text-fg-subtle">({p.slug})</span>
          </h2>
          <textarea
            name="limits"
            rows={8}
            defaultValue={JSON.stringify(p.limits, null, 2)}
            className="block w-full rounded-lg border border-overlay/[0.08] bg-base/60 px-3 py-2 font-mono text-xs text-fg"
          />
          <button className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white">
            Salvar limites
          </button>
        </form>
      ))}

      <p className="text-xs text-fg-faint">
        Chaves: <code>acessos</code> (lista, ex.: &quot;simulador:single_pair&quot;),{" "}
        <code>simulacoes_por_mes</code>, <code>consultas_por_mes</code>,{" "}
        <code>extrator_linhas_por_consulta</code>. Chave ausente = sem teto.
      </p>
    </main>
  );
}
