import Link from "next/link";

// Navegação entre as áreas do painel. Renderiza no servidor: a página informa qual está ativa.
// Áreas novas (auditoria, configurações) entram aqui quando as RPCs de leitura existirem.
const TABS = [
  { key: "usuarios", href: "/admin", label: "Usuários" },
  { key: "planos", href: "/admin/planos", label: "Planos e limites" },
  { key: "uso", href: "/admin/uso", label: "Uso" },
] as const;

export type AdminTab = (typeof TABS)[number]["key"];

// Linha de base como sombra interna (e não border + -mb-px nas abas): com overflow-x-auto, a
// margem negativa vaza 1px e o navegador mostra uma barra de rolagem vertical.
export function AdminTabs({ active }: { active: AdminTab }) {
  return (
    <nav
      aria-label="Áreas da administração"
      className="flex gap-1 overflow-x-auto shadow-[inset_0_-1px_0_0_rgb(var(--color-overlay)/0.06)]"
    >
      {TABS.map((tab) => {
        const isActive = tab.key === active;
        return (
          <Link
            key={tab.key}
            href={tab.href}
            aria-current={isActive ? "page" : undefined}
            className={`whitespace-nowrap border-b-2 px-4 py-3 text-sm font-medium transition-colors ${
              isActive
                ? "border-accent text-accent-fg"
                : "border-transparent text-fg-subtle hover:text-fg-strong"
            }`}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
