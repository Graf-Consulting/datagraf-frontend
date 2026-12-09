import { describe, expect, it } from "vitest";
import { ApiError, actionFor, parseRetryAfter, userMessage } from "@/lib/api/errors";

const err = (codigo: string, msg = "Mensagem da API.") => new ApiError(400, codigo, msg);

describe("actionFor", () => {
  it.each([
    ["NAO_AUTENTICADO", "login"],
    ["CONTA_DESATIVADA", "sair"],
    ["SEM_PAPEL", "sem_acesso"],
    ["VALIDACAO", "campos"],
    ["PLANILHA_INVALIDA", "campos"],
    ["COTA_EXCEDIDA", "mensagem"],
    ["MODO_NAO_HABILITADO", "mensagem"],
    ["CODIGO_NOVO_QUALQUER", "mensagem"],
  ])("%s → %s", (codigo, action) => {
    expect(actionFor(err(codigo))).toBe(action);
  });
});

describe("userMessage", () => {
  it("usa a mensagem da API nos erros de regra", () => {
    expect(userMessage(err("COTA_EXCEDIDA", "Você já usou as 5 simulações."))).toBe(
      "Você já usou as 5 simulações.",
    );
  });

  it.each(["FALHA_MOTOR", "INDISPONIVEL", "FILA_INDISPONIVEL", "TEMPO_ESGOTADO"])(
    "%s avisa que a cota não foi descontada",
    (codigo) => {
      expect(userMessage(err(codigo, "detalhe interno"))).toContain("não foi descontada");
    },
  );

  it("ERRO_INTERNO usa mensagem genérica", () => {
    expect(userMessage(err("ERRO_INTERNO", "traceback"))).not.toContain("traceback");
  });
});

describe("parseRetryAfter", () => {
  it("aceita segundos e data HTTP", () => {
    expect(parseRetryAfter("3")).toBe(3);
    expect(parseRetryAfter(null)).toBeNull();
    expect(parseRetryAfter("lixo")).toBeNull();
    const now = Date.parse("2026-12-08T12:00:00Z");
    expect(parseRetryAfter("Tue, 08 Dec 2026 12:00:10 GMT", now)).toBe(10);
  });
});
