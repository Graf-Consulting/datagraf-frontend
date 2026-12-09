import type { components } from "./schema";

// GET /api/v1/me: papel, plano, modos liberados e consumo do ciclo, montados pela API a partir das
// funções do banco. Só para a interface: quem pode ver cada página continua sendo decidido no
// servidor (requireToolAccess), e a API barra a operação no fim.
export type Me = components["schemas"]["Me"];
export type Consumo = components["schemas"]["Consumo"];

export const SIMULATOR_MODES = ["single_pair", "od_matrix", "multimodal_alternatives"] as const;
export type SimulatorMode = (typeof SIMULATOR_MODES)[number];

// "simulador" libera todos os modos; "simulador:single_pair" só esse. Sem modo: algum modo basta.
export function hasAccess(me: Me | null, acao: string, modo?: string) {
  if (!me || me.status !== "ativo" || !me.papel) return false;
  const acessos = me.acessos ?? [];
  if (modo) return acessos.includes(acao) || acessos.includes(`${acao}:${modo}`);
  return acessos.some((a) => a === acao || a.startsWith(`${acao}:`));
}

export function consumoDe(me: Me | null, chave: string): Consumo | null {
  return me?.consumo?.find((c) => c.chave === chave) ?? null;
}

// O ciclo termina em `fim` (inclusive); o limite renova no dia seguinte
export function renovaEm(me: Me | null): string | null {
  if (!me?.ciclo?.fim) return null;
  const d = new Date(`${me.ciclo.fim}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
