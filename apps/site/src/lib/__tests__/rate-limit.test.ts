import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  identificarCliente,
  reiniciarLimites,
  verificarLimite,
} from "../rate-limit";

beforeEach(() => reiniciarLimites());
afterEach(() => vi.useRealTimers());

describe("verificarLimite", () => {
  it("permite até ao máximo e bloqueia a seguir", () => {
    for (let i = 0; i < 3; i += 1) {
      expect(verificarLimite("a", 3, 60_000).permitido).toBe(true);
    }
    expect(verificarLimite("a", 3, 60_000).permitido).toBe(false);
  });

  it("conta cada chave de forma independente", () => {
    verificarLimite("a", 1, 60_000);
    expect(verificarLimite("a", 1, 60_000).permitido).toBe(false);
    expect(verificarLimite("b", 1, 60_000).permitido).toBe(true);
  });

  it("reabre a janela depois de expirar", () => {
    // Relógio falso: com uma janela real de milissegundos o teste passa a
    // depender do tempo de transformação do vitest e falha ao acaso.
    vi.useFakeTimers();

    expect(verificarLimite("c", 1, 60_000).permitido).toBe(true);
    expect(verificarLimite("c", 1, 60_000).permitido).toBe(false);

    vi.advanceTimersByTime(60_001);

    expect(verificarLimite("c", 1, 60_000).permitido).toBe(true);
  });
});

describe("identificarCliente", () => {
  // n.º 661 — mesma regra do ERP (n.º 552): cada proxy acrescenta ao FIM do
  // X-Forwarded-For; o que está à esquerda vem do cliente e é forjável.
  afterEach(() => vi.unstubAllEnvs());

  it("lê o X-Forwarded-For pela direita (um salto de confiança por omissão)", () => {
    const cabecalhos = new Headers({
      "x-forwarded-for": "1.2.3.4, 196.28.1.5",
    });
    expect(identificarCliente(cabecalhos)).toBe("196.28.1.5");
  });

  it("mudar o primeiro valor do X-Forwarded-For não reinicia o contador", () => {
    const pedido = (forjado: string) =>
      new Headers({ "x-forwarded-for": `${forjado}, 196.28.1.5` });
    const chave = (forjado: string) =>
      `contacto:${identificarCliente(pedido(forjado))}`;

    expect(verificarLimite(chave("9.9.9.1"), 1, 60_000).permitido).toBe(true);
    expect(verificarLimite(chave("9.9.9.2"), 1, 60_000).permitido).toBe(false);
  });

  it("desconta TRUSTED_PROXY_HOPS proxies nossos (CDN à frente do proxy)", () => {
    vi.stubEnv("TRUSTED_PROXY_HOPS", "2");
    const cabecalhos = new Headers({
      "x-forwarded-for": "1.2.3.4, 196.28.1.5, 10.0.0.1",
    });
    expect(identificarCliente(cabecalhos)).toBe("196.28.1.5");
  });

  it("com mais saltos do que entradas usa a mais à esquerda", () => {
    vi.stubEnv("TRUSTED_PROXY_HOPS", "3");
    expect(
      identificarCliente(new Headers({ "x-forwarded-for": "196.28.1.5" }))
    ).toBe("196.28.1.5");
  });

  it("com 0 saltos nenhum cabeçalho é de confiança", () => {
    vi.stubEnv("TRUSTED_PROXY_HOPS", "0");
    expect(
      identificarCliente(
        new Headers({ "x-forwarded-for": "196.28.1.5", "x-real-ip": "1.1.1.1" })
      )
    ).toBe("desconhecido");
  });

  it("recusa um TRUSTED_PROXY_HOPS inválido", () => {
    vi.stubEnv("TRUSTED_PROXY_HOPS", "dois");
    expect(() => identificarCliente(new Headers())).toThrow(/TRUSTED_PROXY_HOPS/);
  });

  it("recorre a x-real-ip quando não há cadeia de proxy", () => {
    expect(identificarCliente(new Headers({ "x-real-ip": "196.28.1.9" }))).toBe(
      "196.28.1.9"
    );
  });

  it("devolve um marcador estável quando não há cabeçalhos de origem", () => {
    expect(identificarCliente(new Headers())).toBe("desconhecido");
  });
});
