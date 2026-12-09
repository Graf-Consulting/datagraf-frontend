"use client";

import { ApiErrorNotice } from "@/components/ui/ApiErrorNotice";
import { Notice } from "@/components/ui/Notice";
import { UsageBar } from "@/components/ui/UsageBar";
import { consumoDe, renovaEm } from "@/lib/api/me";
import { useMe } from "./MeProvider";

const fmtDate = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("pt-BR");

// Indicador "X de Y simulações neste ciclo", com a data de renovação. Some para analista e admin
// (sem_limite) e quando a API não está configurada.
export function QuotaPanel() {
  const { state, me, reload } = useMe();

  if (state.status === "off") return null;

  if (state.status === "error") {
    if (state.error.codigo === "CONTA_DESATIVADA") {
      return (
        <ApiErrorNotice error={state.error}>
          {/* Reload completo de propósito (sessão encerrada), como no logout */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/" className="mt-2 block font-medium text-accent-fg hover:underline">
            Voltar ao início
          </a>
        </ApiErrorNotice>
      );
    }
    if (state.error.codigo === "SEM_PAPEL") return <SemAcesso />;
    return (
      <ApiErrorNotice error={state.error}>
        <button
          type="button"
          onClick={() => reload()}
          className="mt-2 block font-medium text-accent-fg hover:underline"
        >
          Tentar de novo
        </button>
      </ApiErrorNotice>
    );
  }

  if (!me) {
    return (
      <div className="glass-card h-[76px] animate-pulse rounded-2xl" aria-busy="true">
        <span className="sr-only">Carregando seu plano…</span>
      </div>
    );
  }

  if (!me.papel) return <SemAcesso />;
  if (me.sem_limite) return null;

  const sim = consumoDe(me, "simulacoes_por_mes");
  const renova = renovaEm(me);
  if (!sim) return null;

  return (
    <section className="glass-card space-y-3 rounded-2xl p-5" aria-label="Seu consumo">
      <UsageBar label="Simulações neste ciclo" usadas={sim.usadas} limite={sim.limite} />
      <p className="text-xs text-fg-subtle">
        {me.plano && <>Plano {me.plano} · </>}
        {sim.restante > 0
          ? `${sim.restante} ${sim.restante === 1 ? "restante" : "restantes"}`
          : "Limite atingido"}
        {renova && <> · renova em {fmtDate(renova)}</>}
      </p>
    </section>
  );
}

function SemAcesso() {
  return (
    <Notice tone="error">
      Sua conta ainda não tem acesso liberado. Fale com a equipe da GRAF para liberar o seu plano.
    </Notice>
  );
}
