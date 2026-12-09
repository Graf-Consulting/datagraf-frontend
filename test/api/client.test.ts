import { describe, expect, it, vi } from "vitest";
import { createApiClient, type ApiAuth } from "@/lib/api/client";
import { ApiError } from "@/lib/api/errors";

const BASE = "http://api.test";

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function apiError(codigo: string, mensagem = "msg", extra: Record<string, unknown> = {}) {
  return { erro: { codigo, mensagem, campos: [], detalhes: null, request_id: "rid-1", ...extra } };
}

function setup(responses: (Response | Error)[], auth?: Partial<ApiAuth>) {
  const queue = [...responses];
  const fetchMock = vi.fn(async () => {
    const next = queue.shift();
    if (!next) throw new Error("sem resposta");
    if (next instanceof Error) throw next;
    return next;
  });
  const sleep = vi.fn(async () => {});
  const authImpl: ApiAuth = {
    getToken: vi.fn(async () => "tok-1"),
    refresh: vi.fn(async () => "tok-2"),
    ...auth,
  };
  let n = 0;
  const client = createApiClient({
    baseUrl: `${BASE}/`,
    auth: authImpl,
    fetch: fetchMock as unknown as typeof fetch,
    sleep,
    newId: () => `id-${++n}`,
  });
  const call = (i: number) => fetchMock.mock.calls[i] as unknown as [string, RequestInit];
  const header = (i: number, name: string) => (call(i)[1].headers as Record<string, string>)[name];
  return { client, fetchMock, sleep, auth: authImpl, call, header };
}

describe("createApiClient", () => {
  it("envia token, X-Request-Id e monta a URL com query (sem barra dupla, sem vazios)", async () => {
    const { client, call, header } = setup([json(200, { ok: 1 }, { "X-Request-Id": "srv-1" })]);
    const res = await client.get<{ ok: number }>("/api/v1/x", {
      query: { pagina: 2, status: "", modo: undefined, busca: "são paulo" },
    });
    expect(res.data).toEqual({ ok: 1 });
    expect(res.requestId).toBe("srv-1");
    expect(call(0)[0]).toBe(`${BASE}/api/v1/x?pagina=2&busca=s%C3%A3o+paulo`);
    expect(call(0)[1].method).toBe("GET");
    expect(header(0, "Authorization")).toBe("Bearer tok-1");
    expect(header(0, "X-Request-Id")).toBe("id-1");
  });

  it("envia Idempotency-Key e JSON no POST", async () => {
    const { client, call, header } = setup([json(200, {})]);
    await client.post("/api/v1/s", { json: { a: 1 }, idempotencyKey: "key-1" });
    expect(call(0)[1].method).toBe("POST");
    expect(call(0)[1].body).toBe('{"a":1}');
    expect(header(0, "Idempotency-Key")).toBe("key-1");
    expect(header(0, "Content-Type")).toBe("application/json");
  });

  it("não define Content-Type em multipart (o navegador põe o boundary)", async () => {
    const { client, call, header } = setup([json(200, {})]);
    const form = new FormData();
    form.set("file", new Blob(["a,b"]), "pares.csv");
    await client.post("/api/v1/csv", { form });
    expect(call(0)[1].body).toBe(form);
    expect(header(0, "Content-Type")).toBeUndefined();
  });

  it("renova o token uma vez em NAO_AUTENTICADO e repete com o novo", async () => {
    const { client, auth, header, fetchMock } = setup([
      json(401, apiError("NAO_AUTENTICADO")),
      json(200, { ok: true }),
    ]);
    const res = await client.get("/api/v1/me");
    expect(res.data).toEqual({ ok: true });
    expect(auth.refresh).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(header(1, "Authorization")).toBe("Bearer tok-2");
  });

  it("desiste se o token continua inválido depois de renovar", async () => {
    const { client, auth, fetchMock } = setup([
      json(401, apiError("NAO_AUTENTICADO")),
      json(401, apiError("NAO_AUTENTICADO")),
    ]);
    await expect(client.get("/api/v1/me")).rejects.toMatchObject({ codigo: "NAO_AUTENTICADO" });
    expect(auth.refresh).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("não repete se a renovação falha", async () => {
    const { client, fetchMock } = setup([json(401, apiError("NAO_AUTENTICADO"))], {
      refresh: async () => null,
    });
    await expect(client.get("/api/v1/me")).rejects.toMatchObject({ codigo: "NAO_AUTENTICADO" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("não chama a API sem sessão", async () => {
    const { client, fetchMock } = setup([], { getToken: async () => null });
    await expect(client.get("/api/v1/me")).rejects.toMatchObject({
      status: 401,
      codigo: "NAO_AUTENTICADO",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("CONTA_DESATIVADA não tenta renovar", async () => {
    const { client, auth } = setup([json(401, apiError("CONTA_DESATIVADA", "Conta desativada."))]);
    await expect(client.get("/api/v1/me")).rejects.toMatchObject({
      codigo: "CONTA_DESATIVADA",
      message: "Conta desativada.",
    });
    expect(auth.refresh).not.toHaveBeenCalled();
  });

  it("espera o Retry-After uma vez em LIMITE_DE_REQUISICOES, mantendo a Idempotency-Key", async () => {
    const { client, sleep, header } = setup([
      json(429, apiError("LIMITE_DE_REQUISICOES"), { "Retry-After": "2" }),
      json(200, { id: "s1" }),
    ]);
    const res = await client.post("/api/v1/s", { json: {}, idempotencyKey: "k" });
    expect(res.data).toEqual({ id: "s1" });
    expect(sleep).toHaveBeenCalledWith(2000, undefined);
    expect(header(1, "Idempotency-Key")).toBe("k");
  });

  it("não espera Retry-After longo demais nem repete duas vezes", async () => {
    const longo = setup([json(429, apiError("LIMITE_DE_REQUISICOES"), { "Retry-After": "600" })]);
    await expect(longo.client.get("/x")).rejects.toMatchObject({ retryAfter: 600 });
    expect(longo.sleep).not.toHaveBeenCalled();

    const duas = setup([
      json(429, apiError("LIMITE_DE_REQUISICOES"), { "Retry-After": "1" }),
      json(429, apiError("LIMITE_DE_REQUISICOES"), { "Retry-After": "1" }),
    ]);
    await expect(duas.client.get("/x")).rejects.toMatchObject({ codigo: "LIMITE_DE_REQUISICOES" });
    expect(duas.sleep).toHaveBeenCalledTimes(1);
  });

  it("COTA_EXCEDIDA chega com detalhes e campos", async () => {
    const detalhes = { chave: "simulacoes_por_mes", limite: 5, usadas: 5, restante: 0 };
    const { client } = setup([json(429, apiError("COTA_EXCEDIDA", "Cota.", { detalhes }))]);
    const err = (await client.get("/x").catch((e) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.detalhes).toEqual(detalhes);
    expect(err.requestId).toBe("rid-1");
  });

  it("falha de rede vira SEM_CONEXAO com o request id enviado", async () => {
    const { client } = setup([new TypeError("Failed to fetch")]);
    await expect(client.get("/x")).rejects.toMatchObject({
      status: 0,
      codigo: "SEM_CONEXAO",
      requestId: "id-1",
    });
  });

  it("corpo fora do formato vira erro genérico pelo status", async () => {
    const { client } = setup([
      new Response("<html>502 Bad Gateway</html>", {
        status: 502,
        headers: { "X-Request-Id": "nginx-1" },
      }),
    ]);
    const err = (await client.get("/x").catch((e) => e)) as ApiError;
    expect(err.codigo).toBe("INDISPONIVEL");
    expect(err.message).not.toContain("html");
    expect(err.requestId).toBe("nginx-1");
  });

  it("sem URL base não chama nada", async () => {
    const fetchMock = vi.fn();
    const client = createApiClient({
      baseUrl: "",
      auth: { getToken: async () => "t", refresh: async () => "t" },
      fetch: fetchMock as unknown as typeof fetch,
    });
    await expect(client.get("/x")).rejects.toMatchObject({ codigo: "API_NAO_CONFIGURADA" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("devolve blob quando pedido (CSV de exemplo)", async () => {
    const { client } = setup([new Response("origem,destino\n", { status: 200 })]);
    const res = await client.get<Blob>("/csv/example", { responseType: "blob" });
    expect(await res.data.text()).toBe("origem,destino\n");
  });
});
