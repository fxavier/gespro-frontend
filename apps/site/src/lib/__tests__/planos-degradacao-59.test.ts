/**
 * Issue n.º 59 — o site caía em silêncio no catálogo de demonstração.
 *
 * O desencontro de forma (`{ data: { planos } }` vs `{ planos }`) já foi fechado no n.º 527; o
 * que ficou é a razão de o defeito ter vivido meses: a degradação não deixava rasto nenhum além do
 * aviso na página. Cada queda para `PLANOS_DEMONSTRACAO` tem de ficar no registo do servidor com o
 * motivo (estado HTTP, payload fora do contrato, rede) — e o caminho normal não avisa nada.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { obterPlanos } from "../planos";

const planoReal = {
  id: "BASICO",
  nome: "Básico",
  descricao: "Para quem está a arrancar.",
  limites: { utilizadores: 3, armazens: 1, suporte: "Email" },
  precoMensal: { valor: 29, moeda: "USD" },
  precoAnual: { valor: 290, moeda: "USD" },
  destaque: false,
  funcionalidades: ["Vendas e facturação"],
  modulos: [],
};

let aviso: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  aviso.mockRestore();
});

function servir(resposta: () => Promise<Response>) {
  vi.stubGlobal("fetch", vi.fn(resposta));
}

describe("n.º 59 — a degradação para a demonstração deixa rasto", () => {
  it("o catálogo real (forma do ERP) não avisa nada", async () => {
    servir(async () => Response.json({ data: { trialDias: 14, planos: [planoReal] } }));

    const catalogo = await obterPlanos();

    expect(catalogo.origem).toBe("plataforma");
    expect(aviso).not.toHaveBeenCalled();
  });

  it("um estado HTTP de erro é registado com o estado", async () => {
    servir(async () => new Response("x", { status: 503 }));

    const catalogo = await obterPlanos();

    expect(catalogo.origem).toBe("demonstracao");
    expect(aviso).toHaveBeenCalledTimes(1);
    expect(String(aviso.mock.calls[0][0])).toMatch(/demonstra/i);
    expect(JSON.stringify(aviso.mock.calls[0])).toContain("503");
  });

  it("um payload fora do contrato é registado com o caminho que falhou", async () => {
    // A forma exacta do defeito original: o envelope com um campo que o site não aceita.
    servir(async () =>
      Response.json({ data: { planos: [{ ...planoReal, precoMensal: { valor: 29 } }] } }),
    );

    const catalogo = await obterPlanos();

    expect(catalogo.origem).toBe("demonstracao");
    expect(aviso).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(aviso.mock.calls[0])).toContain("precoMensal");
  });

  it("uma falha de rede é registada com a mensagem do erro", async () => {
    servir(async () => {
      throw new Error("ECONNREFUSED");
    });

    const catalogo = await obterPlanos();

    expect(catalogo.origem).toBe("demonstracao");
    expect(aviso).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(aviso.mock.calls[0])).toContain("ECONNREFUSED");
  });
});
