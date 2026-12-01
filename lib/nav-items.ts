import "server-only";
import { getOptionalClaims, roleFromClaims } from "@/lib/auth";
import { getMyLimits, hasToolAccess } from "@/lib/entitlements";

// Ícones por nome: componentes não atravessam a fronteira servidor → cliente.
export type NavIcon =
  | "home"
  | "analises"
  | "insights"
  | "clipping"
  | "odsim"
  | "matmaker"
  | "admin"
  | "settings"
  | "help";

export interface NavItem {
  href: string;
  label: string;
  icon: NavIcon;
}

interface NavItemDef extends NavItem {
  tool?: string; // chave em `acessos` que habilita o item
  adminOnly?: boolean;
}

// Fonte única dos itens da sidebar. O filtro roda no servidor e só os itens permitidos chegam ao
// browser (nem o href dos outros vai no HTML ou no bundle).
const MAIN_ITEMS: NavItemDef[] = [
  { href: "/hub", label: "Início", icon: "home" },
  { href: "/analises", label: "Análises", icon: "analises" },
  { href: "/insights", label: "Insights", icon: "insights" },
  { href: "/clipping", label: "Clipping", icon: "clipping" },
  { href: "/odsim", label: "ODSim", icon: "odsim", tool: "simulador" },
  { href: "/matmaker", label: "MatMaker", icon: "matmaker" },
];

const FOOTER_ITEMS: NavItemDef[] = [
  { href: "/admin", label: "Administração", icon: "admin", adminOnly: true },
  { href: "/configuration", label: "Configurações", icon: "settings" },
  { href: "/help", label: "Ajuda", icon: "help" },
];

export interface SidebarNav {
  main: NavItem[];
  footer: NavItem[];
}

// Menu do usuário logado. É só UX: cada página faz a própria guarda (requireToolAccess/requireAdmin).
export async function getSidebarNav(): Promise<SidebarNav | null> {
  const claims = await getOptionalClaims();
  if (!claims) return null;
  const isAdmin = roleFromClaims(claims) === "admin";
  const eff = await getMyLimits();

  const allowed = (item: NavItemDef) =>
    (!item.adminOnly || isAdmin) && (!item.tool || hasToolAccess(eff, item.tool));
  const strip = ({ href, label, icon }: NavItemDef): NavItem => ({ href, label, icon });

  return {
    main: MAIN_ITEMS.filter(allowed).map(strip),
    footer: FOOTER_ITEMS.filter(allowed).map(strip),
  };
}
