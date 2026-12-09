"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { ApiError, actionFor, api, apiConfigured } from "@/lib/api";
import type { Me } from "@/lib/api/me";
import { createClient } from "@/lib/supabase/clients";

type MeState =
  | { status: "off" } // API não configurada (NEXT_PUBLIC_API_URL vazia)
  | { status: "loading"; me: Me | null }
  | { status: "ready"; me: Me }
  | { status: "error"; error: ApiError; me: Me | null };

interface MeContextValue {
  state: MeState;
  me: Me | null;
  reload: () => Promise<void>;
}

const MeContext = createContext<MeContextValue | null>(null);

// Resumo do próprio usuário (GET /me) para as telas do ODSim: modos liberados e consumo do ciclo.
// Recarregue (reload) depois de cada simulação concluída, porque o consumo muda.
export function MeProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<MeState>(
    apiConfigured ? { status: "loading", me: null } : { status: "off" },
  );
  const lastMe = useRef<Me | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!apiConfigured) return;
    setState({ status: "loading", me: lastMe.current });
    try {
      const { data } = await api.get<Me>("/api/v1/me", { signal });
      lastMe.current = data;
      setState({ status: "ready", me: data });
    } catch (e) {
      if (signal?.aborted) return;
      const error = e instanceof ApiError ? e : new ApiError(0, "ERRO_INTERNO", "Erro inesperado.");
      if (!(e instanceof ApiError)) console.error("[api] /me", e);
      else console.warn(`[api] /me ${error.codigo} request_id=${error.requestId}`);

      const action = actionFor(error);
      if (action === "login") {
        // A sessão não renovou: login de novo (reload completo limpa o router cache)
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.href = "/login";
        return;
      }
      if (action === "sair") {
        // Conta desativada: encerra a sessão aqui; a mensagem fica na tela
        await createClient().auth.signOut();
        lastMe.current = null;
      }
      setState({ status: "error", error, me: lastMe.current });
    }
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  const reload = useCallback(() => load(), [load]);
  const me = state.status === "off" ? null : state.me;

  return <MeContext.Provider value={{ state, me, reload }}>{children}</MeContext.Provider>;
}

export function useMe() {
  const ctx = useContext(MeContext);
  if (!ctx) throw new Error("useMe precisa estar dentro de <MeProvider>");
  return ctx;
}
