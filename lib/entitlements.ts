import "server-only";
import { notFound } from "next/navigation";
import { cache } from "react";
import { getOptionalClaims, requireAuth } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { AppRole, UserStatus } from "@/lib/supabase/database.types";

// Linguagem de limites do plano (JSONB em public.plans e public.user_quotas.overrides).
// Janela única mensal: as chaves de contagem terminam em _por_mes (decisão Q-16).
export interface PlanLimits {
  acessos?: string[]; // ex.: ["extrator", "simulador:single_pair"]
  simulacoes_por_mes?: number;
  consultas_por_mes?: number;
  extrator_linhas_por_consulta?: number;
  pares_simulacao_total?: number;
}

export interface CounterSummary {
  limite: number;
  usado: number;
  nao_usado: number;
}

// Resposta de public.my_effective_limits(): o limite é resolvido só no banco
// (resolve_effective_limits). Este arquivo nunca calcula limite, só lê o resultado.
export interface EffectiveLimits {
  role: AppRole | null;
  status: UserStatus | null;
  bypass: boolean;
  plan: string | null;
  limits: PlanLimits | null;
  period?: { id: string; start: string; end: string; counters: Record<string, CounterSummary> };
}

export const getMyLimits = cache(async (): Promise<EffectiveLimits | null> => {
  const claims = await getOptionalClaims();
  if (!claims) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("my_effective_limits");
  if (error || !data) return null;
  return data as unknown as EffectiveLimits;
});

// "simulador" libera todos os modos; "simulador:single_pair" libera só esse modo.
// Sem modo: basta ter a ferramenta em algum modo (ex.: a página inicial do ODSim).
export function hasToolAccess(eff: EffectiveLimits | null, acao: string, modo?: string) {
  if (!eff || eff.status !== "ativo") return false;
  if (eff.bypass) return true;
  const acessos = eff.limits?.acessos ?? [];
  if (modo) return acessos.includes(acao) || acessos.includes(`${acao}:${modo}`);
  return acessos.some((a) => a === acao || a.startsWith(`${acao}:`));
}

// Guarda das páginas de ferramenta: fora de `acessos` = 404 (a ferramenta não existe para o cliente).
// A garantia final é da API, que barra a operação em reserve_usage.
export async function requireToolAccess(acao: string, modo?: string) {
  await requireAuth();
  const eff = await getMyLimits();
  if (!hasToolAccess(eff, acao, modo)) notFound();
  return eff;
}
