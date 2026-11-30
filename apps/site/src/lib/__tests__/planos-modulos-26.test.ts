/**
 * Oráculo do spec 26, nó 1.10-v (ADR-0051 «Consequências» — endpoint público; Req 5.4) — parser
 * do catálogo do site. Escrito pelo VERIFICADOR; alterá-lo do lado de quem implementa é BLOCKER.
 *
 * `GET /api/publico/planos` passa a trazer `modulos: string[]` em cada plano (aditivo; na Fase 2
 * virão também `adicionais`). O site tem de o aceitar ANTES de o ERP o publicar (lição do ADR-0049,
 * achado 2): um campo novo nunca empurra o catálogo para a demonstração.
 *
 * A. `modulos` chega ao plano lido (não é descartado pelo parser).
 * B. Um código desconhecido do site (ex.: `XPTO`) não rebenta o catálogo; os códigos passam tal
 *    como vêm (o site não tem o catálogo de módulos do ERP — decisão do orquestrador, iteração 2).
 * C. Um payload antigo, sem `modulos`, continua aceite.
 * D. `modulos` com tipo errado: o campo é descartado (plano sem módulos) e o catálogo não degrada.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as mod from "../planos";

const m: any = mod;

function cru(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    nome: `Plano ${id}`,
    limites: { utilizadores: 5, armazens: 2, suporte: "Email" },
    funcionalidades: ["Facturação"],
    precoMensal: { valor: 10, moeda: "USD" },
    precoAnual: { valor: 100, moeda: "USD" },
    ...extra,
  };
}

/** Serve o envelope real do ERP: `{ data: { trialDias, planos } }`. */
function servir(planos: unknown[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ data: { trialDias: 14, planos } })),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("spec 26 — o catálogo do site aceita `modulos` por plano", () => {
  it("A: os módulos de cada plano chegam ao plano lido, pela ordem da API", async () => {
    servir([
      cru("BASICO", { modulos: ["FATURACAO", "CAIXA"] }),
      cru("PROFISSIONAL", { modulos: ["FATURACAO", "INVENTARIO", "CAIXA", "VENDAS_POS", "RH"] }),
    ]);

    const catalogo = await m.obterPlanos();

    expect(catalogo.origem).toBe("plataforma");
    const [basico, profissional] = catalogo.planos;
    expect(basico.modulos).toEqual(["FATURACAO", "CAIXA"]);
    expect(profissional.modulos).toEqual(["FATURACAO", "INVENTARIO", "CAIXA", "VENDAS_POS", "RH"]);
  });

  it("A: um plano só com o Núcleo (`modulos: []`) é aceite e fica vazio", async () => {
    servir([cru("ARRANQUE", { modulos: [] })]);

    const catalogo = await m.obterPlanos();

    expect(catalogo.origem).toBe("plataforma");
    expect(catalogo.planos[0].modulos).toEqual([]);
  });

  it("B: um código desconhecido (`XPTO`) não derruba o catálogo; os códigos passam como vêm", async () => {
    servir([cru("BASICO", { modulos: ["FATURACAO", "XPTO"] }), cru("PROFISSIONAL")]);

    const catalogo = await m.obterPlanos();

    expect(catalogo.origem, "um código de módulo novo não pode empurrar o site para a demonstração").toBe(
      "plataforma",
    );
    expect(catalogo.planos).toHaveLength(2);
    expect(catalogo.planos[0].modulos).toEqual(["FATURACAO", "XPTO"]);
  });

  it("C: o payload antigo, sem `modulos`, continua aceite (sem módulos no plano lido)", async () => {
    servir([cru("BASICO"), cru("PROFISSIONAL")]);

    const catalogo = await m.obterPlanos();

    expect(catalogo.origem).toBe("plataforma");
    expect(catalogo.planos).toHaveLength(2);
    for (const p of catalogo.planos) expect(p.modulos ?? []).toEqual([]);
  });

  it("C: planos com e sem `modulos` no mesmo payload convivem", async () => {
    servir([cru("BASICO"), cru("PROFISSIONAL", { modulos: ["RH"] })]);

    const catalogo = await m.obterPlanos();

    expect(catalogo.origem).toBe("plataforma");
    expect(catalogo.planos[0].modulos ?? []).toEqual([]);
    expect(catalogo.planos[1].modulos).toEqual(["RH"]);
  });

  it.each([
    ["uma string", "FATURACAO"],
    ["um número", 3],
    ["um objecto", { FATURACAO: true }],
    ["null", null],
    ["array com não-strings", ["FATURACAO", 7]],
  ])("D: `modulos` com tipo errado (%s) é descartado e o catálogo não degrada", async (_r, modulos) => {
    servir([cru("BASICO", { modulos }), cru("PROFISSIONAL", { modulos: ["RH"] })]);

    const catalogo = await m.obterPlanos();

    expect(catalogo.origem, "um `modulos` mal formado não pode empurrar o site para a demonstração").toBe(
      "plataforma",
    );
    expect(catalogo.planos).toHaveLength(2);
    expect(catalogo.planos[0].modulos ?? []).toEqual([]);
    expect(catalogo.planos[1].modulos).toEqual(["RH"]);
  });
});
