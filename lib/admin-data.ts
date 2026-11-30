import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { AppRole, UserStatus } from "@/lib/supabase/database.types";

export interface AdminUserRow {
  id: string;
  email: string;
  name: string;
  provider: string;
  lastSignIn: string | null;
  bannedUntil: string | null;
  role: AppRole | null;
  status: UserStatus | null;
  plan: string | null;
  counters: { chave: string; usadas: number; limite: number }[];
}

// Listagem do painel (Q-07): Admin API do Auth com a secret key + tabelas de negócio lidas com o
// JWT do admin (RLS "own or admin"). Saldo vem do ciclo aberto, já resolvido pelo banco.
export async function listAdminUsers(): Promise<AdminUserRow[]> {
  const admin = createAdminClient();
  const supabase = await createClient();

  const [{ data: authData, error: authError }, roles, quotas, counters] = await Promise.all([
    admin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
    supabase.from("user_roles").select("user_id, role, status"),
    supabase.from("user_quotas").select("user_id, plans(slug)"),
    supabase.from("usage_by_period").select("user_id, chave, usadas, limite").is("closed_at", null),
  ]);
  if (authError) throw authError;

  const roleBy = new Map((roles.data ?? []).map((r) => [r.user_id, r]));
  const planBy = new Map(
    (quotas.data ?? []).map((q) => [q.user_id, (q.plans as { slug: string } | null)?.slug ?? null]),
  );
  const countersBy = new Map<string, AdminUserRow["counters"]>();
  for (const c of counters.data ?? []) {
    if (!c.user_id || !c.chave) continue;
    const list = countersBy.get(c.user_id) ?? [];
    list.push({ chave: c.chave, usadas: c.usadas ?? 0, limite: c.limite ?? 0 });
    countersBy.set(c.user_id, list);
  }

  return authData.users.map((u) => {
    const r = roleBy.get(u.id);
    return {
      id: u.id,
      email: u.email ?? "",
      name: (u.user_metadata as { full_name?: string })?.full_name ?? "",
      provider: (u.app_metadata as { provider?: string })?.provider ?? "",
      lastSignIn: u.last_sign_in_at ?? null,
      bannedUntil: (u as { banned_until?: string | null }).banned_until ?? null,
      role: r?.role ?? null,
      status: r?.status ?? null,
      plan: r?.role === "cliente" ? (planBy.get(u.id) ?? null) : null,
      counters: (countersBy.get(u.id) ?? []).sort((a, b) => a.chave.localeCompare(b.chave)),
    };
  });
}

export const COUNTER_LABELS: Record<string, string> = {
  simulacoes_por_mes: "Simulações",
  consultas_por_mes: "Consultas",
};
