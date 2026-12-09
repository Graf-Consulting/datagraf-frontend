import { API_NAO_CONFIGURADA, ApiError, errorFromResponse, networkError } from "./errors";

// Cliente HTTP da API Datagraf, sem dependência do Supabase (o token entra por `auth`), para poder
// ser testado. A instância usada pelas telas fica em lib/api/index.ts. Nenhuma tela monta fetch
// para a API por conta própria.

export interface ApiAuth {
  getToken(): Promise<string | null>;
  refresh(): Promise<string | null>;
}

export type QueryValue = string | number | boolean | null | undefined;

export interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  query?: Record<string, QueryValue>;
  json?: unknown;
  form?: FormData;
  // Obrigatório no POST de simulação: um UUID por clique do usuário, reaproveitado nas repetições
  idempotencyKey?: string;
  responseType?: "json" | "blob" | "text";
  signal?: AbortSignal;
}

export interface ApiResponse<T> {
  status: number;
  data: T;
  headers: Headers;
  requestId: string | null;
}

export interface ApiClientConfig {
  baseUrl: string;
  auth: ApiAuth;
  fetch?: typeof fetch;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  newId?: () => string;
  // Espera máxima aceita num Retry-After de LIMITE_DE_REQUISICOES antes de desistir
  maxRetryAfterSeconds?: number;
}

const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(signal.reason);
      },
      { once: true },
    );
  });

function buildUrl(baseUrl: string, path: string, query?: Record<string, QueryValue>) {
  const url = new URL(`${baseUrl}${path.startsWith("/") ? path : `/${path}`}`);
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v !== null && v !== undefined && v !== "") url.searchParams.set(k, String(v));
  }
  return url.toString();
}

export function createApiClient(config: ApiClientConfig) {
  const baseUrl = config.baseUrl.replace(/\/+$/, "");
  const doFetch = config.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const sleep = config.sleep ?? defaultSleep;
  const newId = config.newId ?? (() => crypto.randomUUID());
  const maxWait = config.maxRetryAfterSeconds ?? 30;

  async function request<T>(path: string, opts: RequestOptions = {}): Promise<ApiResponse<T>> {
    if (!baseUrl) {
      throw new ApiError(0, API_NAO_CONFIGURADA, "A conexão com a API não está configurada.");
    }
    const url = buildUrl(baseUrl, path, opts.query);

    let token = await config.auth.getToken();
    if (!token) throw new ApiError(401, "NAO_AUTENTICADO", "Faça login para continuar.");

    let refreshed = false;
    let waited = false;
    for (;;) {
      const requestId = newId();
      const headers: Record<string, string> = {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
        "X-Request-Id": requestId,
      };
      if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
      let body: BodyInit | undefined;
      if (opts.form) {
        body = opts.form; // o navegador define o Content-Type com o boundary
      } else if (opts.json !== undefined) {
        headers["Content-Type"] = "application/json";
        body = JSON.stringify(opts.json);
      }

      let res: Response;
      try {
        res = await doFetch(url, {
          method: opts.method ?? (body ? "POST" : "GET"),
          headers,
          body,
          signal: opts.signal,
        });
      } catch (e) {
        if (opts.signal?.aborted) throw e;
        throw networkError(requestId);
      }

      const responseId = res.headers.get("X-Request-Id") ?? requestId;
      if (res.ok) {
        let data: unknown = null;
        if (res.status !== 204) {
          if (opts.responseType === "blob") data = await res.blob();
          else if (opts.responseType === "text") data = await res.text();
          else data = await res.json().catch(() => null);
        }
        return { status: res.status, data: data as T, headers: res.headers, requestId: responseId };
      }

      const err = await errorFromResponse(res, requestId);
      // Token expirado: renova uma vez (supabase-js) e repete
      if (err.codigo === "NAO_AUTENTICADO" && !refreshed) {
        refreshed = true;
        const fresh = await config.auth.refresh();
        if (fresh) {
          token = fresh;
          continue;
        }
      }
      // Rate limit: espera o Retry-After uma vez e repete
      if (
        err.codigo === "LIMITE_DE_REQUISICOES" &&
        !waited &&
        err.retryAfter !== null &&
        err.retryAfter <= maxWait
      ) {
        waited = true;
        await sleep(err.retryAfter * 1000, opts.signal);
        continue;
      }
      throw err;
    }
  }

  return {
    request,
    get: <T>(path: string, opts?: Omit<RequestOptions, "method" | "json" | "form">) =>
      request<T>(path, { ...opts, method: "GET" }),
    post: <T>(path: string, opts?: Omit<RequestOptions, "method">) =>
      request<T>(path, { ...opts, method: "POST" }),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
