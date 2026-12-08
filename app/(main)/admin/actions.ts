"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { adminErrorCode, type AdminErrorCode, type AdminOkCode } from "@/lib/admin-feedback";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { AppRole, Json } from "@/lib/supabase/database.types";

// Ações do painel. Disciplina obrigatória: toda escrita de papel/cota/plano chama uma função
// admin_* do banco com o JWT do próprio admin. Essas funções validam o admin (leitura fresca)
// e gravam audit_log. Nenhum UPDATE direto em tabela sai daqui.
// O retorno à página leva só um código (lib/admin-feedback.ts), nunca texto livre.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLES: AppRole[] = ["cliente", "analista", "admin"];

type Result = { ok: AdminOkCode } | { erro: AdminErrorCode };

function field(form: FormData, name: string) {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function parseJsonObject(text: string): Json | null {
  if (!text) return {};
  try {
    const value = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function go(path: string, result: Result, ...revalidate: string[]): never {
  for (const p of revalidate) revalidatePath(p);
  const qs = "ok" in result ? `ok=${result.ok}` : `erro=${result.erro}`;
  redirect(`${path}?${qs}`);
}

function backToUser(target: string, result: Result): never {
  return go(`/admin/usuarios/${target}`, result, "/admin", `/admin/usuarios/${target}`);
}

function rpcResult(error: { code?: string; message?: string } | null, ok: AdminOkCode): Result {
  return error ? { erro: adminErrorCode(error) } : { ok };
}

function targetOf(form: FormData) {
  const id = field(form, "target");
  if (!UUID.test(id)) go("/admin", { erro: "invalid_user" });
  return id;
}

export async function setRoleAction(form: FormData) {
  await requireAdmin();
  const target = targetOf(form);
  const role = field(form, "role") as AppRole;
  if (!ROLES.includes(role)) backToUser(target, { erro: "invalid_role" });

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_role", {
    p_target: target,
    p_role: role,
    p_nota: field(form, "nota") || undefined,
  });
  backToUser(target, rpcResult(error, "role"));
}

export async function releasePlanAction(form: FormData) {
  await requireAdmin();
  const target = targetOf(form);
  const overrides = parseJsonObject(field(form, "overrides"));
  if (overrides === null) backToUser(target, { erro: "invalid_json" });

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_release_plan", {
    p_target: target,
    p_plan_slug: field(form, "plan"),
    p_overrides: overrides,
    p_contract_end_date: field(form, "contract_end_date") || undefined,
  });
  backToUser(target, rpcResult(error, "plan_released"));
}

export async function setOverrideAction(form: FormData) {
  await requireAdmin();
  const target = targetOf(form);
  const overrides = parseJsonObject(field(form, "overrides"));
  if (overrides === null) backToUser(target, { erro: "invalid_json" });

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_override", {
    p_target: target,
    p_overrides: overrides,
  });
  backToUser(target, rpcResult(error, "overrides"));
}

export async function revokeSessionsAction(form: FormData) {
  await requireAdmin();
  const target = targetOf(form);
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_revoke_sessions", { p_target: target });
  backToUser(target, rpcResult(error, "sessions"));
}

// Desligamento (Q-19): banir, nunca deletar. Primeiro o banco (valida, desativa, revoga sessões
// e audita); depois o ban no Auth com a Admin API. Se o segundo passo falhar, o usuário já está
// desativado e o Access Token Hook recusa novos tokens.
export async function banUserAction(form: FormData) {
  await requireAdmin();
  const target = targetOf(form);
  if (field(form, "confirm") !== "BANIR") backToUser(target, { erro: "confirm_ban" });

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_ban_user", {
    p_target: target,
    p_nota: field(form, "nota") || undefined,
  });
  if (error) backToUser(target, { erro: adminErrorCode(error) });

  const { error: banError } = await createAdminClient().auth.admin.updateUserById(target, {
    ban_duration: "876000h",
  });
  if (banError) console.error("[admin] ban no Auth falhou", banError);
  backToUser(target, banError ? { erro: "ban_auth_failed" } : { ok: "banned" });
}

// Reativação: banco primeiro (status ativo, auditado), depois tira o ban do Auth. Se o segundo
// passo falhar, o Auth continua barrando (estado seguro) e a ação pode ser repetida: a RPC é
// idempotente.
export async function unbanUserAction(form: FormData) {
  await requireAdmin();
  const target = targetOf(form);

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_unban_user", {
    p_target: target,
    p_nota: field(form, "nota") || undefined,
  });
  if (error) backToUser(target, { erro: adminErrorCode(error) });

  const { error: authError } = await createAdminClient().auth.admin.updateUserById(target, {
    ban_duration: "none",
  });
  if (authError) console.error("[admin] unban no Auth falhou", authError);
  backToUser(target, authError ? { erro: "unban_auth_failed" } : { ok: "unbanned" });
}

// Só a data de fim de contrato (sem efeito nos limites na v1). Vazio limpa a data.
export async function setContractEndDateAction(form: FormData) {
  await requireAdmin();
  const target = targetOf(form);
  const date = field(form, "contract_end_date");
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) backToUser(target, { erro: "invalid" });

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_contract_end_date", {
    p_target: target,
    p_date: date || null,
    p_nota: field(form, "nota") || undefined,
  });
  backToUser(target, rpcResult(error, "contract_end"));
}

export async function updatePlanLimitsAction(form: FormData) {
  await requireAdmin();
  const limits = parseJsonObject(field(form, "limits"));
  if (limits === null) go("/admin/planos", { erro: "invalid_json" });

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_update_plan_limits", {
    p_plan_slug: field(form, "plan"),
    p_limits: limits,
  });
  go("/admin/planos", rpcResult(error, "plan_limits"), "/admin/planos");
}
