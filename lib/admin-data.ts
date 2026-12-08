import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { AppRole, Database, UserStatus } from "@/lib/supabase/database.types";
import type { CounterSummary, EffectiveLimits, PlanLimits } from "@/lib/entitlements";

// Leituras do painel admin. Tudo passa pelas RPCs admin_* (contrato em supabase/README.md,
// "Contrato para a tela de admin"): as tabelas de public não são legíveis por .from(), e as RPCs
// conferem o admin no banco com o JWT de quem está logado. Este arquivo nunca calcula limite.

type Fns = Database["public"]["Functions"];

export class AdminRpcError extends Error {
  constructor(
    public fn: string,
    public code: string | undefined,
    message: string,
  ) {
    super(`${fn}: ${message}`);
  }
}

async function call<T>(fn: keyof Fns, args?: object): Promise<T> {
  const supabase = await createClient();
  // Os tipos de cada RPC estão em database.types.ts; o retorno é Json e o formato vem do contrato
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw new AdminRpcError(fn, error.code, error.message);
  return data as T;
}

export interface Counter {
  chave: string;
  usadas: number;
  limite: number;
}

export interface AdminUserRow {
  user_id: string;
  email: string | null;
  nome: string | null;
  provider: string | null;
  created_at: string;
  last_sign_in_at: string | null;
  banned_until: string | null;
  role: AppRole | null;
  status: UserStatus | null;
  plan_slug: string | null;
  anchor_date: string | null;
  contract_end_date: string | null;
  period: { id: string; start: string; end: string; counters: Counter[] } | null;
}

export interface UserFilters {
  busca?: string;
  role?: AppRole;
  status?: UserStatus;
  plan?: string;
  limit: number;
  offset: number;
}

export function listUsers(f: UserFilters) {
  return call<{ total: number; rows: AdminUserRow[] }>("admin_list_users", {
    p_busca: f.busca || undefined,
    p_role: f.role,
    p_status: f.status,
    p_plan_slug: f.plan,
    p_limit: f.limit,
    p_offset: f.offset,
  });
}

// Só o total de um filtro (cartões de resumo)
export async function countUsers(f: Omit<UserFilters, "limit" | "offset">) {
  const { total } = await listUsers({ ...f, limit: 1, offset: 0 });
  return total;
}

export interface AuditRow {
  id: number;
  created_at: string;
  acao: string;
  actor_id: string | null;
  actor_email: string | null;
  target_user_id?: string | null;
  target_email?: string | null;
  before: unknown;
  after: unknown;
  nota: string | null;
}

export interface PeriodRow {
  id: string;
  seq: number;
  plan_slug: string;
  start: string;
  end: string;
  closed_at: string | null;
  usage_summary: Record<string, CounterSummary>;
}

export interface AdminUserDetail {
  user: {
    id: string;
    email: string | null;
    nome: string | null;
    provider: string | null;
    created_at: string;
    last_sign_in_at: string | null;
    banned_until: string | null;
  };
  role: AppRole | null;
  status: UserStatus | null;
  sessions_ativas: number;
  quota: {
    plan_slug: string;
    plan_nome: string;
    overrides: PlanLimits;
    anchor_date: string;
    contract_end_date: string | null;
    released_by: string | null;
    released_by_email: string | null;
    released_at: string;
  } | null;
  effective_limits: EffectiveLimits;
  current_period: {
    id: string;
    seq: number;
    start: string;
    end: string;
    counters: Record<string, CounterSummary>;
  } | null;
  periods: PeriodRow[];
  recent_audit: AuditRow[];
  plans_disponiveis: { slug: string; nome: string }[];
}

export function getUser(target: string) {
  return call<AdminUserDetail>("admin_get_user", { p_target: target });
}

export interface PlanRow {
  slug: string;
  nome: string;
  ativo: boolean;
  limits: PlanLimits;
  updated_at: string;
  clientes: number;
}

export function listPlans() {
  return call<{ total: number; rows: PlanRow[] }>("admin_list_plans");
}

export interface UsageEventRow {
  id: string;
  user_id: string;
  email: string | null;
  acao: string;
  modo: string | null;
  quantidade: number;
  status: Database["public"]["Enums"]["usage_status"];
  role_snapshot: AppRole;
  quota_period_id: string | null;
  reserved_at: string;
  confirmed_at: string | null;
  refunded_at: string | null;
  refund_reason: string | null;
}

export function listUsageEvents(target: string, limit = 20, cursor?: string) {
  return call<{ rows: UsageEventRow[]; next_cursor: string | null }>("admin_list_usage_events", {
    p_target: target,
    p_limit: limit,
    p_cursor: cursor,
  });
}

export const COUNTER_LABELS: Record<string, string> = {
  simulacoes_por_mes: "Simulações",
  consultas_por_mes: "Consultas",
};

export const AUDIT_LABELS: Record<string, string> = {
  set_role: "Papel alterado",
  release_plan: "Plano liberado",
  set_override: "Overrides alterados",
  update_plan_limits: "Limites do plano alterados",
  revoke_sessions: "Sessões encerradas",
  ban_user: "Banido",
  unban_user: "Reativado",
  set_contract_end_date: "Fim de contrato alterado",
  set_config: "Configuração alterada",
};

export const ROLE_LABELS: Record<AppRole, string> = {
  cliente: "Cliente",
  analista: "Analista",
  admin: "Admin",
};

// Painel de uso (admin_usage_overview). Inclui analistas e admins: eles passam pelo mesmo ciclo
// de reserva (o evento é gravado), só sem checagem de limite. Quantidades em unidades da ação
// (simulações no simulador, consultas no extrator), por isso nunca somadas entre ações.
export interface UsageDailyRow {
  dia: string;
  acao: string;
  modo: string | null;
  role: AppRole;
  confirmadas: number;
  estornadas: number;
  reservadas: number;
}

export interface UsageOverview {
  from: string;
  to: string;
  daily: UsageDailyRow[];
  health: { dia: string; estornos_ttl: number; rejeicoes_403: number; rejeicoes_429: number }[];
  top_users: { user_id: string; email: string | null; eventos: number; quantidade: number }[];
}

export function usageOverview(from: string, to: string) {
  return call<UsageOverview>("admin_usage_overview", { p_from: from, p_to: to });
}

export const ACTION_LABELS: Record<string, string> = {
  simulador: "Simulações",
  extrator: "Consultas",
};
