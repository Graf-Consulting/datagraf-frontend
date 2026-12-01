"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { AppRole, Json } from "@/lib/supabase/database.types";

// Ações do painel. Disciplina obrigatória: toda escrita de papel/cota/plano chama uma função
// admin_* do banco com o JWT do próprio admin. Essas funções validam o admin (leitura fresca)
// e gravam audit_log. Nenhum UPDATE direto em tabela sai daqui.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLES: AppRole[] = ["cliente", "analista", "admin"];

function field(form: FormData, name: string) {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function targetOf(form: FormData) {
  const id = field(form, "target");
  if (!UUID.test(id)) throw new Error("usuário inválido");
  return id;
}

function parseJsonObject(text: string): { value: Json } | { error: string } {
  if (!text) return { value: {} };
  try {
    const value = JSON.parse(text);
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return { error: 'O JSON precisa ser um objeto, por exemplo {"simulacoes_por_mes": 100}' };
    }
    return { value };
  } catch {
    return { error: "JSON inválido" };
  }
}

function backToUser(target: string, result: { error?: string; ok?: string }) {
  revalidatePath("/admin");
  revalidatePath(`/admin/usuarios/${target}`);
  const qs = result.error
    ? `erro=${encodeURIComponent(result.error)}`
    : `ok=${encodeURIComponent(result.ok ?? "")}`;
  redirect(`/admin/usuarios/${target}?${qs}`);
}

export async function setRoleAction(form: FormData) {
  await requireAdmin();
  const target = targetOf(form);
  const role = field(form, "role") as AppRole;
  if (!ROLES.includes(role)) backToUser(target, { error: "Papel inválido" });

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_role", {
    p_target: target,
    p_role: role,
    p_nota: field(form, "nota") || undefined,
  });
  backToUser(
    target,
    error ? { error: error.message } : { ok: `Papel alterado para ${role}. Sessões revogadas.` },
  );
}

export async function releasePlanAction(form: FormData) {
  await requireAdmin();
  const target = targetOf(form);
  const overrides = parseJsonObject(field(form, "overrides"));
  if ("error" in overrides) return backToUser(target, { error: overrides.error });

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_release_plan", {
    p_target: target,
    p_plan_slug: field(form, "plan"),
    p_overrides: overrides.value,
    p_contract_end_date: field(form, "contract_end_date") || undefined,
  });
  backToUser(
    target,
    error ? { error: error.message } : { ok: "Plano liberado. Novo ciclo começa hoje." },
  );
}

export async function setOverrideAction(form: FormData) {
  await requireAdmin();
  const target = targetOf(form);
  const overrides = parseJsonObject(field(form, "overrides"));
  if ("error" in overrides) return backToUser(target, { error: overrides.error });

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_override", {
    p_target: target,
    p_overrides: overrides.value,
  });
  backToUser(
    target,
    error ? { error: error.message } : { ok: "Overrides salvos. Valem já no ciclo atual." },
  );
}

export async function revokeSessionsAction(form: FormData) {
  await requireAdmin();
  const target = targetOf(form);
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_revoke_sessions", { p_target: target });
  backToUser(target, error ? { error: error.message } : { ok: "Sessões revogadas." });
}

// Desligamento (Q-19): banir, nunca deletar. Primeiro o banco (valida, desativa, revoga sessões
// e audita); depois o ban no Auth com a Admin API. Se o segundo passo falhar, o usuário já está
// desativado e o Access Token Hook recusa novos tokens.
export async function banUserAction(form: FormData) {
  await requireAdmin();
  const target = targetOf(form);
  if (field(form, "confirm") !== "BANIR") {
    return backToUser(target, { error: "Digite BANIR para confirmar." });
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_ban_user", {
    p_target: target,
    p_nota: field(form, "nota") || undefined,
  });
  if (error) return backToUser(target, { error: error.message });

  const { error: banError } = await createAdminClient().auth.admin.updateUserById(target, {
    ban_duration: "876000h",
  });
  backToUser(
    target,
    banError
      ? {
          error: `Desativado no banco, mas o ban no Auth falhou: ${banError.message}. Tente de novo.`,
        }
      : { ok: "Usuário banido. O acesso cai em até 15 minutos." },
  );
}

export async function updatePlanLimitsAction(form: FormData) {
  await requireAdmin();
  const slug = field(form, "plan");
  const limits = parseJsonObject(field(form, "limits"));
  const go = (qs: string) => {
    revalidatePath("/admin/planos");
    redirect(`/admin/planos?${qs}`);
  };
  if ("error" in limits) return go(`erro=${encodeURIComponent(limits.error)}`);

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_update_plan_limits", {
    p_plan_slug: slug,
    p_limits: limits.value,
  });
  go(
    error
      ? `erro=${encodeURIComponent(error.message)}`
      : `ok=${encodeURIComponent(`Plano ${slug} atualizado.`)}`,
  );
}
