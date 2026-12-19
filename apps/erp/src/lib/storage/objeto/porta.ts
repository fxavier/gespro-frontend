import 'server-only';

/**
 * Porta de armazenamento de objetos (S3-like). Abstrai o backend concreto
 * atrás de seis operações: assinar upload (PUT ou POST), assinar download (GET), gravar do lado do
 * servidor (`put`), remover, listar e ler (`listar`/`get`, para a exportação integral — #925).
 * Adaptadores: `s3` (produção) e `local` (dev/CI, sem rede).
 */

export interface PresignPutResult {
  /**
   * Como o cliente envia: `PUT` do ficheiro cru (driver local, #418) ou `POST` multipart com
   * política (driver s3, ADR-0017 §1 — o S3 impõe `maxBytes`). Omisso = `PUT`.
   */
  method?: 'PUT' | 'POST';
  /** URL para onde o cliente envia o ficheiro. */
  url: string;
  /** Só no POST: campos assinados do formulário, a enviar por esta ordem antes do ficheiro. */
  fields?: Record<string, string>;
  /** Headers que o cliente TEM de enviar (ex.: Content-Type no PUT). */
  headers: Record<string, string>;
}

export interface ObjectStorage {
  /**
   * Assina um upload de curta duração para `key`, ligado ao `contentType`
   * (o cliente tem de enviar o mesmo Content-Type). `maxBytes` é validado
   * a montante (rota de presign) e, no driver s3, imposto pela política do POST.
   * `checksumSha256` (base64 do SHA-256 do ficheiro): no driver s3 vai preso na política e o
   * S3 verifica-o — obrigatório num bucket com Object Lock e retenção por omissão (#575).
   * O driver local ignora-o.
   */
  presignPut(
    key: string,
    opts: { contentType: string; maxBytes: number; checksumSha256?: string },
  ): Promise<PresignPutResult>;

  /** Assina um GET de curta duração (segundos) para `key`. */
  presignGet(key: string, ttlSegundos: number): Promise<string>;

  /**
   * Grava `bytes` em `key` do lado do servidor (documentos gerados pelo produto, ex.: os PDF
   * arquivados no encerramento — ADR-0035 §8). Substitui um objecto já existente. Um erro do
   * backend propaga-se: quem grava decide o que fazer com ele.
   */
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;

  /** Remove o objeto `key` (idempotente). */
  delete(key: string): Promise<void>;

  /**
   * Keys dos objectos CORRENTES sob `prefixo` (#925), sem repetições. Versões não correntes não
   * contam: um documento apagado não volta. No s3, de cada bucket só as keys que o `bucketDaKey`
   * lá põe (#834) — as que a aplicação consegue servir.
   */
  listar(prefixo: string): AsyncIterable<string>;

  /**
   * Conteúdo de `key`, inteiro; `null` se o objecto não existir. Inteiro de propósito: um corpo
   * do S3 em stream, parado à espera de um leitor lento, cai no `requestTimeout` (#733).
   */
  get(key: string): Promise<Uint8Array | null>;
}
