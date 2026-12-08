import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

// Cliente com a secret key (service role). Só para a Admin API do Auth (banir e reativar usuários),
// sempre atrás de requireAdmin(). Escritas de papel/cota NÃO passam por aqui: vão pelas funções
// admin_* do banco com o JWT do próprio admin, que validam e auditam (lib/admin.ts).
export function createAdminClient() {
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!key) {
    throw new Error("SUPABASE_SECRET_KEY não configurada");
  }
  return createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
