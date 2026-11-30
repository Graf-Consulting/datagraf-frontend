import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { COUNTER_LABELS, listAdminUsers, type AdminUserRow } from "@/lib/admin-data";
import { PageHero } from "@/components/ui/PageHero";
import { Badge } from "@/components/ui/Badge";

const PAGE_SIZE = 25;
const ROLE_FILTERS = ["todos", "cliente", "analista", "admin"] as const;

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; papel?: string; pagina?: string }>;
}) {
  await requireAdmin();
  const { q = "", papel = "todos", pagina = "1" } = await searchParams;

  let users: AdminUserRow[] = [];
  let loadError: string | null = null;
  try {
    users = await listAdminUsers();
  } catch (e) {
    loadError = e instanceof Error ? e.message : "Erro ao listar usuários";
  }

  const term = q.toLowerCase();
  const filtered = users
    .filter((u) => papel === "todos" || u.role === papel)
    .filter(
      (u) => !term || u.email.toLowerCase().includes(term) || u.name.toLowerCase().includes(term),
    )
    .sort((a, b) => a.email.localeCompare(b.email));
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const page = Math.min(Math.max(1, Number(pagina) || 1), pages);
  const visible = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const pageHref = (p: number) =>
    `/admin?${new URLSearchParams({ q, papel, pagina: String(p) }).toString()}`;

  return (
    <main className="mx-auto max-w-6xl space-y-8 px-4 pb-16 pt-8">
      <PageHero
        title="Administração"
        description="Usuários, papéis, planos e cotas. Toda alteração fica registrada na auditoria."
      />

      <div className="flex flex-wrap items-end justify-between gap-4">
        <form className="flex flex-wrap items-end gap-3" action="/admin">
          <label className="text-xs text-fg-subtle">
            Buscar
            <input
              name="q"
              defaultValue={q}
              placeholder="nome ou e-mail"
              className="mt-1 block w-64 rounded-lg border border-overlay/[0.08] bg-base/60 px-3 py-2 text-sm text-fg"
            />
          </label>
          <label className="text-xs text-fg-subtle">
            Papel
            <select
              name="papel"
              defaultValue={papel}
              className="mt-1 block rounded-lg border border-overlay/[0.08] bg-base/60 px-3 py-2 text-sm text-fg"
            >
              {ROLE_FILTERS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </label>
          <button className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white">
            Filtrar
          </button>
        </form>
        <Link href="/admin/planos" className="text-sm text-accent-fg hover:underline">
          Planos e limites →
        </Link>
      </div>

      {loadError ? (
        <p className="rounded-xl border border-overlay/[0.08] bg-surface p-4 text-sm text-fg-muted">
          Não foi possível listar os usuários: {loadError}. Confira se SUPABASE_SECRET_KEY está
          configurada no servidor.
        </p>
      ) : (
        <section className="glass-card overflow-x-auto rounded-2xl">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-overlay/[0.06] text-xs uppercase tracking-wider text-fg-faint">
              <tr>
                <th className="px-4 py-3">Usuário</th>
                <th className="px-4 py-3">Papel</th>
                <th className="px-4 py-3">Plano</th>
                <th className="px-4 py-3">Ciclo atual</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {visible.map((u) => (
                <tr key={u.id} className="border-b border-overlay/[0.04] last:border-0">
                  <td className="px-4 py-3">
                    <p className="font-medium text-fg">{u.name || u.email}</p>
                    <p className="text-xs text-fg-subtle">
                      {u.email} · {u.provider}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    <span className="text-fg">{u.role ?? "sem papel"}</span>
                    {u.status === "desativado" && <Badge className="ml-2">banido</Badge>}
                  </td>
                  <td className="px-4 py-3 text-fg-muted">
                    {u.role === "cliente" ? (u.plan ?? "—") : "sem cota"}
                  </td>
                  <td className="px-4 py-3 text-xs text-fg-muted">
                    {u.counters.length
                      ? u.counters.map((c) => (
                          <span key={c.chave} className="mr-3 whitespace-nowrap">
                            {COUNTER_LABELS[c.chave] ?? c.chave}: {c.usadas}/{c.limite}
                          </span>
                        ))
                      : "—"}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/admin/usuarios/${u.id}`}
                      className="text-accent-fg hover:underline"
                    >
                      Gerenciar
                    </Link>
                  </td>
                </tr>
              ))}
              {visible.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-fg-subtle">
                    Nenhum usuário encontrado.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      )}

      {pages > 1 && (
        <nav className="flex items-center justify-center gap-4 text-sm">
          {page > 1 && (
            <Link href={pageHref(page - 1)} className="text-accent-fg">
              ← Anterior
            </Link>
          )}
          <span className="text-fg-subtle">
            Página {page} de {pages}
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
