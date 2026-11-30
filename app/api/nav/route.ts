import { NextResponse } from "next/server";
import { getSidebarNav } from "@/lib/nav-items";

// Menu do usuário logado, filtrado no servidor por papel e `acessos` (lib/nav-items.ts).
// Fica numa rota própria para que o layout não leia cookies e as páginas públicas
// (/analises, /insights) continuem estáticas.
export async function GET() {
  const nav = await getSidebarNav();
  return NextResponse.json(nav, { headers: { "Cache-Control": "private, no-store" } });
}
