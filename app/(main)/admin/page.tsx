import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { requireAdmin } from "@/lib/auth";
import {
  COUNTER_LABELS,
  ROLE_LABELS,
  countUsers,
  listPlans,
  listUsers,
  type AdminUserRow,
  type PlanRow,
} from "@/lib/admin-data";
import type { AppRole, UserStatus } from "@/lib/supabase/database.types";
import { PageHero } from "@/components/ui/PageHero";
import { Badge } from "@/components/ui/Badge";
import { Notice } from "@/components/ui/Notice";
import { StatCard } from "@/components/ui/StatCard";
import { UsageBar } from "@/components/ui/UsageBar";
import { buttonPrimary, buttonSecondary, fieldLabel, inputBase } from "@/components/ui/form-styles";
import { Select } from "@/components/ui/Select";
import { AdminTabs } from "@/components/admin/AdminTabs";

const PAGE_SIZE = 25;
const ROLES: AppRole[] = ["cliente", "analista", "admin"];
const STATUSES: UserStatus[] = ["ativo", "desativado"];

type Search = { q?: string; papel?: string; status?: string; plano?: string; pagina?: string };

const fmtDateTime = (d: string | null) =>
  d ? new Date(d).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "nunca";

function UserCell({ u }: { u: AdminUserRow }) {
  return (
    <>
      <p className="font-medium text-fg">{u.nome || u.email}</p>
      <p className="text-xs text-fg-subtle">
        {u.email} · {u.provider ?? "?"}
      </p>
    </>
  );
}

export default async function AdminPage({ searchParams }: { searchParams: Promise<Search> }) {
  await requireAdmin();
  const sp = await searchParams;
  const q = (sp.q ?? "").trim();
  // Só valores conhecidos viram filtro; o resto é ignorado
  const role = ROLES.find((r) => r === sp.papel);
  const status = STATUSES.find((s) => s === sp.status);
  const page = Math.max(1, Math.floor(Number(sp.pagina) || 1));

  let data: { total: number; rows: AdminUserRow[] } | null = null;
  let plans: PlanRow[] = [];
  let stats: [number, number, number] | null = null;
  try {
    const planList = await listPlans();
    plans = planList.rows;
    const plan = plans.find((p) => p.slug === sp.plano)?.slug;
    const [list, total, clientes, admins] = await Promise.all([
      listUsers({
        busca: q,
        role,
        status,
        plan,
        limit: PAGE_SIZE,
        offset: (page - 1) * PAGE_SIZE,
      }),
      countUsers({}),
      countUsers({ role: "cliente" }),
      countUsers({ role: "admin" }),
    ]);
    data = list;
    stats = [total, clientes, admins];
  } catch (e) {
    console.error("[admin] falha ao listar usuários", e);
  }

  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;
  const filtered = Boolean(q || role || status || sp.plano);
  const pageHref = (p: number) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (role) params.set("papel", role);
    if (status) params.set("status", status);
    if (sp.plano) params.set("plano", sp.plano);
    if (p > 1) params.set("pagina", String(p));
    const qs = params.toString();
    return qs ? `/admin?${qs}` : "/admin";
  };

  return (
    <main className="mx-auto max-w-6xl space-y-8 px-4 pb-16 pt-8">
      <PageHero
        title="Administração"
        description="Usuários, papéis, planos e cotas. Toda alteração fica registrada na auditoria."
      />

      <AdminTabs active="usuarios" />

      {stats && (
        <section className="grid gap-4 sm:grid-cols-3">
          <StatCard label="Usuários" value={String(stats[0])} />
          <StatCard label="Clientes" value={String(stats[1])} />
          <StatCard label="Admins" value={String(stats[2])} />
        </section>
      )}

      <form className="flex flex-wrap items-end gap-3" action="/admin">
        <label className={fieldLabel}>
          Buscar
          <input
            name="q"
            defaultValue={q}
            placeholder="nome ou e-mail"
            className={`${inputBase} w-64`}
          />
        </label>
        <Select
          name="papel"
          label="Papel"
          defaultValue={role ?? ""}
          options={[
            { value: "", label: "Todos" },
            ...ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] })),
          ]}
        />
        <Select
          name="status"
          label="Status"
          defaultValue={status ?? ""}
          options={[
            { value: "", label: "Todos" },
            { value: "ativo", label: "Ativo" },
            { value: "desativado", label: "Banido" },
          ]}
        />
        <Select
          name="plano"
          label="Plano"
          defaultValue={plans.some((p) => p.slug === sp.plano) ? sp.plano : ""}
          options={[
            { value: "", label: "Todos" },
            ...plans.map((p) => ({ value: p.slug, label: p.nome })),
          ]}
        />
        <button className={buttonPrimary}>Filtrar</button>
        {filtered && (
          <Link href="/admin" className={buttonSecondary}>
            Limpar
          </Link>
        )}
      </form>

      {!data ? (
        <Notice tone="error">
          Não foi possível listar os usuários. Tente de novo; o detalhe do erro fica no log do
          servidor.
        </Notice>
      ) : (
        <section className="glass-card overflow-x-auto rounded-2xl">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-overlay/[0.06] text-xs uppercase tracking-wider text-fg-faint">
              <tr>
                <th className="px-4 py-3">Usuário</th>
                <th className="px-4 py-3">Papel</th>
                <th className="px-4 py-3">Plano</th>
                <th className="px-4 py-3">Ciclo atual</th>
                <th className="px-4 py-3">Último acesso</th>
                <th className="px-4 py-3">
                  <span className="sr-only">Ações</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((u) => (
                <tr
                  key={u.user_id}
                  className="border-b border-overlay/[0.04] transition-colors last:border-0 hover:bg-overlay/[0.02]"
                >
                  <td className="px-4 py-3">
                    <UserCell u={u} />
                  </td>
                  <td className="px-4 py-3">
                    <span className="flex flex-wrap items-center gap-2">
                      <Badge tone={u.role === "admin" ? "accent" : "neutral"}>
                        {u.role ? ROLE_LABELS[u.role] : "sem papel"}
                      </Badge>
                      {u.status === "desativado" && <Badge tone="danger">banido</Badge>}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-fg-muted">
                    {u.role === "cliente" ? (u.plan_slug ?? "—") : "sem cota"}
                  </td>
                  <td className="min-w-44 px-4 py-3">
                    {u.period?.counters.length ? (
                      <div className="space-y-2">
                        {u.period.counters.map((c) => (
                          <UsageBar
                            key={c.chave}
                            label={COUNTER_LABELS[c.chave] ?? c.chave}
                            usadas={c.usadas}
                            limite={c.limite}
                          />
                        ))}
                      </div>
                    ) : (
                      <span className="text-xs text-fg-faint">—</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-xs text-fg-muted">
                    {fmtDateTime(u.last_sign_in_at)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/admin/usuarios/${u.user_id}`}
                      className="inline-flex items-center gap-1 whitespace-nowrap text-accent-fg hover:underline"
                    >
                      Gerenciar <ChevronRight className="h-4 w-4" />
                    </Link>
                  </td>
                </tr>
              ))}
              {data.rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-fg-subtle">
                    Nenhum usuário encontrado.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      )}

      {data && pages > 1 && (
        <nav aria-label="Paginação" className="flex items-center justify-center gap-4 text-sm">
          {page > 1 && (
            <Link href={pageHref(page - 1)} className="text-accent-fg">
              ← Anterior
            </Link>
          )}
          <span className="text-fg-subtle">
            Página {Math.min(page, pages)} de {pages} · {data.total} usuários
          </span>
          {page < pages && (
            <Link href={pageHref(page + 1)} className="text-accent-fg">
              Próxima →
            </Link>
          )}
        </nav>
      )}
    </main>
  );
}
