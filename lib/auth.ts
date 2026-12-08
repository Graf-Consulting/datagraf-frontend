import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { AppRole } from "@/lib/supabase/database.types";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";

type Claims = NonNullable<
  Awaited<ReturnType<Awaited<ReturnType<typeof createClient>>["auth"]["getClaims"]>>["data"]
>["claims"];

// Sessão sem redirecionar (para menus e rotas que respondem 404 em vez de mandar ao login)
export const getOptionalClaims = cache(async (): Promise<Claims | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims) return null;
  return data.claims;
});

export const requireAuth = cache(async () => {
  const claims = await getOptionalClaims();

  if (!claims) {
    redirect("/login");
  }

  return claims;
});

// Papel vindo do JWT (claim app_metadata.role, injetada pelo Custom Access Token Hook a partir
// do banco). Serve para guardas e menus; pode estar até 15 min defasada.
export function roleFromClaims(claims: Claims | null): AppRole | null {
  const role = (claims?.app_metadata as { role?: string } | undefined)?.role;
  return role === "cliente" || role === "analista" || role === "admin" ? role : null;
}

// Guarda por papel (claim). Quem não tem o papel recebe 404: a rota "não existe" para ele.
export async function requireRole(...roles: AppRole[]) {
  const claims = await requireAuth();
  const role = roleFromClaims(claims);
  if (!role || !roles.includes(role)) notFound();
  return claims;
}

// Guarda das rotas e ações administrativas: confere a claim e RELÊ o papel do banco (leitura
// fresca), para que um admin rebaixado perca o acesso na hora, mesmo com token ainda válido.
// Visitante deslogado também recebe 404 (não redireciona para o login, para não revelar a rota).
// A releitura vai por RPC: as tabelas de public não têm SELECT para `authenticated`, e
// my_effective_limits() devolve papel e status lidos de user_roles no momento da chamada.
export const requireAdmin = cache(async () => {
  const claims = await getOptionalClaims();
  if (!claims || roleFromClaims(claims) !== "admin") notFound();

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("my_effective_limits");
  const me = data as { role?: string | null; status?: string | null } | null;

  if (error || me?.role !== "admin" || me.status !== "ativo") notFound();
  return claims;
});
