import { describe, expect, it } from "vitest";
import { consumoDe, hasAccess, renovaEm, type Me } from "@/lib/api/me";

const base: Me = {
  id: "u1",
  email: "a@b.c",
  papel: "cliente",
  status: "ativo",
  plano: "teste",
  acessos: ["extrator", "simulador:single_pair"],
  ciclo: { inicio: "2026-11-30", fim: "2026-12-29" },
  consumo: [{ chave: "simulacoes_por_mes", limite: 5, usadas: 2, restante: 3 }],
  limites_por_requisicao: { extrator_linhas_por_consulta: 1000 },
  sem_limite: false,
};

describe("hasAccess", () => {
  it("libera só os modos do plano", () => {
    expect(hasAccess(base, "simulador")).toBe(true);
    expect(hasAccess(base, "simulador", "single_pair")).toBe(true);
    expect(hasAccess(base, "simulador", "od_matrix")).toBe(false);
    expect(hasAccess(base, "extrator", "qualquer")).toBe(true);
  });

  it("nega sem papel, desativado ou sem /me", () => {
    expect(hasAccess({ ...base, papel: null }, "simulador")).toBe(false);
    expect(hasAccess({ ...base, status: "desativado" }, "simulador")).toBe(false);
    expect(hasAccess(null, "simulador")).toBe(false);
  });
});

describe("consumo e ciclo", () => {
  it("acha o contador pela chave", () => {
    expect(consumoDe(base, "simulacoes_por_mes")?.restante).toBe(3);
    expect(consumoDe(base, "consultas_por_mes")).toBeNull();
  });

  it("renova no dia seguinte ao fim do ciclo, inclusive na virada de ano", () => {
    expect(renovaEm(base)).toBe("2026-12-30");
    expect(renovaEm({ ...base, ciclo: { inicio: "2026-12-01", fim: "2026-12-31" } })).toBe(
      "2027-01-01",
    );
    expect(renovaEm({ ...base, ciclo: null })).toBeNull();
  });
});
