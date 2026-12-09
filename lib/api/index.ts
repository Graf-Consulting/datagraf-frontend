import { createClient } from "@/lib/supabase/clients";
import { createApiClient } from "./client";

// Endereço da API (contrato, seção 1). Trocar de ambiente muda só esta variável. Vazia = a API não
// é chamada (as telas que dependem dela mostram que a conexão não está configurada).
export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "").replace(/\/+$/, "");
export const apiConfigured = API_URL !== "";

// Instância usada pelas telas (só no navegador). O token é o access_token do Supabase: getSession()
// aqui é no cliente, onde lê a sessão local; a regra de usar getClaims() vale para o servidor. A
// renovação é a automática do supabase-js; o token não é guardado em nenhum outro lugar.
export const api = createApiClient({
  baseUrl: API_URL,
  auth: {
    async getToken() {
      const { data } = await createClient().auth.getSession();
      return data.session?.access_token ?? null;
    },
    async refresh() {
      const { data, error } = await createClient().auth.refreshSession();
      return error ? null : (data.session?.access_token ?? null);
    },
  },
});

export { ApiError, actionFor, userMessage } from "./errors";
