import "server-only";

/**
 * Rate-limit em memória, por instância.
 *
 * Suficiente para os dois formulários públicos do site (contacto e registo):
 * o objectivo é travar submissões repetidas do mesmo browser, não substituir a
 * defesa real — que é do lado do spec 19 (rate-limit do endpoint de registo) e
 * do CDN/WAF à frente do site. Em várias instâncias o limite é por instância,
 * o que é aceitável para este uso e está documentado como gap.
 */

interface Janela {
  contagem: number;
  expiraEm: number;
}

const janelas = new Map<string, Janela>();

export interface ResultadoLimite {
  permitido: boolean;
  restantes: number;
  reiniciaEm: number;
}

export function verificarLimite(
  chave: string,
  maximo: number,
  janelaMs: number
): ResultadoLimite {
  const agora = Date.now();
  const actual = janelas.get(chave);

  if (!actual || actual.expiraEm <= agora) {
    janelas.set(chave, { contagem: 1, expiraEm: agora + janelaMs });
    limparExpiradas(agora);
    return { permitido: true, restantes: maximo - 1, reiniciaEm: janelaMs };
  }

  actual.contagem += 1;
  const restantes = Math.max(0, maximo - actual.contagem);
  return {
    permitido: actual.contagem <= maximo,
    restantes,
    reiniciaEm: actual.expiraEm - agora,
  };
}

function limparExpiradas(agora: number): void {
  if (janelas.size < 500) return;
  for (const [chave, janela] of janelas) {
    if (janela.expiraEm <= agora) janelas.delete(chave);
  }
}

/**
 * Identificador do cliente a partir dos headers do proxy (n.º 661).
 *
 * Mesma regra do ERP (`apps/erp/src/server/security/ip-cliente.ts`, n.º 552):
 * cada proxy ACRESCENTA ao fim do `X-Forwarded-For` o endereço de quem lhe
 * ligou; o que está à esquerda veio do cliente e é forjável. Lê-se pela
 * DIREITA, descontando os `TRUSTED_PROXY_HOPS` proxies nossos (omissão 1).
 * `x-real-ip` só sem `X-Forwarded-For`. Com 0 saltos nenhum cabeçalho é de
 * confiança — `"desconhecido"` (balde único).
 */
export function identificarCliente(cabecalhos: Headers): string {
  const saltos = saltosDeConfianca();
  if (saltos === 0) return "desconhecido";
  const cadeia = (cabecalhos.get("x-forwarded-for") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (cadeia.length > 0) return cadeia[Math.max(0, cadeia.length - saltos)]!;
  return cabecalhos.get("x-real-ip")?.trim() || "desconhecido";
}

function saltosDeConfianca(valor = process.env.TRUSTED_PROXY_HOPS): number {
  const v = valor?.trim();
  if (!v) return 1;
  if (!/^\d+$/.test(v)) {
    throw new Error(
      `TRUSTED_PROXY_HOPS inválido: "${valor}" (inteiro ≥ 0; omissão 1)`
    );
  }
  return Number(v);
}

/** Só para testes: reinicia o estado entre casos. */
export function reiniciarLimites(): void {
  janelas.clear();
}
