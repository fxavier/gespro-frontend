/**
 * Exportação integral do tenant (issue #709, Termos §5) — tudo o que é do Cliente, num ZIP.
 *
 * Os Termos prometem «exportar a totalidade dos seus dados, em formatos abertos, a qualquer
 * momento». Os datasets do `export.service` são vistas escolhidas; isto é o resto: **um CSV por
 * modelo** com `tenantId` no schema, derivado do `Prisma.dmmf` como o `TENANT_MODELS` — um modelo
 * novo entra sozinho, sem editar este ficheiro. Mais o próprio `Tenant` e as duas ligações sem
 * `tenantId` (`UserRole`, `RolePermission`), lidas pelo lado que o tem.
 *
 * Decisões:
 * - Lê pelo cliente cru (`prismaBase`), com `tenantId` explícito em todas as consultas: o
 *   soft delete NÃO se filtra (o apagado continua a ser do Cliente) e a leitura é genérica por
 *   modelo, coisa que nenhum serviço de domínio oferece.
 * - Uma transacção `REPEATABLE READ` e `READ ONLY`: todos os ficheiros saem da MESMA fotografia
 *   da base — sem ela, uma factura emitida a meio aparecia sem as linhas ou vice-versa.
 * - CSV como o resto da casa (`;`, BOM, RFC-4180, texto neutralizado contra fórmulas, #294);
 *   cabeçalhos são os nomes dos campos do schema, valores na forma canónica (Decimal lossless,
 *   datas ISO-8601 em UTC, booleanos `true`/`false`, JSON e listas em JSON).
 * - Ficam de fora `EventoWebhookStripe` e `ChaveIdempotencia`: livros da plataforma (as
 *   excepções do `TENANT_MODELS`), não dados que o Cliente tenha introduzido.
 * - Os ficheiros carregados entram em `documentos/<key>` (#925): todos os objectos sob
 *   `prefixoTenant`, lidos pela porta `ObjectStorage` DEPOIS do commit (são imutáveis; segurar a
 *   transacção enquanto se descarregam megabytes não fotografa nada a mais). Só objectos
 *   correntes — um documento apagado não volta (ver `ObjectStorage.listar`).
 * - O ZIP sai em streaming (#925): um `ReadableStream` com `pull`, e o produtor só avança quando o
 *   leitor pede (`zipEmStream`). A memória fica no maior objecto (≤ `MAX_DOCUMENTO_BYTES` nos
 *   carregamentos) mais ~1 MB de buffer, e não cresce com o total.
 */
import 'server-only';
import { Prisma } from '@prisma/client';
import { Zip, ZipDeflate, ZipPassThrough, strToU8 } from 'fflate';
import { prismaBase } from '@/server/db/client';
import { celulaTextoCsv } from '@/lib/reporting/csv';
import { getObjectStorage, prefixoTenant, type ObjectStorage } from '@/lib/storage/objeto';

/** Livros da plataforma com `tenantId` que não são dados do Cliente. */
export const FORA_DA_EXPORTACAO_INTEGRAL: ReadonlySet<string> = new Set([
  'EventoWebhookStripe',
  'ChaveIdempotencia',
]);

const LOTE = 1000;

interface Campo {
  nome: string;
  tipo: string;
}

interface ModeloExportado {
  modelo: string;
  campos: Campo[];
  /** Filtro do tenant para este modelo. */
  where: (tenantId: string) => Record<string, unknown>;
  /** Ordem total, para paginar por cursor (`id`) ou ler de uma vez (chave composta). */
  temId: boolean;
}

const LIGACOES: Record<string, (tenantId: string) => Record<string, unknown>> = {
  Tenant: (tenantId) => ({ id: tenantId }),
  UserRole: (tenantId) => ({ user: { tenantId } }),
  RolePermission: (tenantId) => ({ role: { tenantId } }),
};

/** Os modelos exportados, por ordem alfabética. Puro: lê só o schema. */
export function modelosDaExportacaoIntegral(): ModeloExportado[] {
  return Prisma.dmmf.datamodel.models
    .filter((m) => {
      if (LIGACOES[m.name]) return true;
      return !FORA_DA_EXPORTACAO_INTEGRAL.has(m.name) && m.fields.some((f) => f.name === 'tenantId');
    })
    .map((m) => ({
      modelo: m.name,
      campos: m.fields
        .filter((f) => f.kind === 'scalar' || f.kind === 'enum')
        .map((f) => ({ nome: f.name, tipo: f.kind === 'enum' ? 'Enum' : f.type })),
      where: LIGACOES[m.name] ?? ((tenantId: string) => ({ tenantId })),
      temId: m.fields.some((f) => f.name === 'id'),
    }))
    .sort((a, b) => a.modelo.localeCompare(b.modelo));
}

/** Valor de uma célula na forma canónica (sem perda). */
function celula(valor: unknown, tipo: string): string {
  if (valor === null || valor === undefined) return '';
  if (valor instanceof Date) return valor.toISOString();
  if (Array.isArray(valor) || tipo === 'Json') return celulaTextoCsv(JSON.stringify(valor));
  if (tipo === 'Decimal' || tipo === 'Int' || tipo === 'BigInt' || tipo === 'Float') return String(valor);
  if (tipo === 'Boolean') return valor ? 'true' : 'false';
  return celulaTextoCsv(String(valor));
}

interface Delegado {
  findMany(args: Record<string, unknown>): Promise<Record<string, unknown>[]>;
}

type Tx = Prisma.TransactionClient;

function delegadoDe(tx: Tx, modelo: string): Delegado {
  return Reflect.get(tx, modelo.charAt(0).toLowerCase() + modelo.slice(1)) as Delegado;
}

async function* linhasDe(tx: Tx, m: ModeloExportado, tenantId: string) {
  const d = delegadoDe(tx, m.modelo);
  const where = m.where(tenantId);
  if (!m.temId) {
    // Chaves compostas (UserRole, RolePermission, ProjetoEquipa): tabelas de ligação, pequenas.
    const ordem = m.campos.filter((c) => c.tipo === 'String').map((c) => ({ [c.nome]: 'asc' }));
    yield* await d.findMany({ where, orderBy: ordem });
    return;
  }
  let cursor: string | undefined;
  for (;;) {
    const lote = await d.findMany({
      where,
      orderBy: { id: 'asc' },
      take: LOTE,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    yield* lote;
    if (lote.length < LOTE) return;
    cursor = String(lote[lote.length - 1].id);
  }
}

export interface EntradaManifesto {
  modelo: string;
  ficheiro: string;
  linhas: number;
  colunas: string[];
}

export interface DocumentoManifesto {
  key: string;
  ficheiro: string;
  bytes: number;
}

export interface ManifestoExportacaoIntegral {
  tenantId: string;
  geradoEm: string;
  modelos: EntradaManifesto[];
  documentos: DocumentoManifesto[];
  /** Listados mas já inexistentes quando se foram ler (apagados durante a exportação). */
  documentosEmFalta: string[];
}

const LEIAME = `Exportação integral dos dados da empresa no GestPro.

- manifesto.json: lista dos ficheiros, com o número de registos e as colunas de cada um, e a
  lista dos documentos carregados.
- dados/<Modelo>.csv: um ficheiro por tipo de registo, com todos os registos da empresa,
  incluindo os desactivados ou apagados (coluna deletedAt preenchida).
- documentos/<referência>: os ficheiros carregados (anexos, documentos digitalizados, PDF
  arquivados no encerramento), tal como foram guardados. A referência é a mesma das colunas
  storageKey/url dos CSV.

Formato dos CSV: separador ";", codificação UTF-8 com BOM, texto entre aspas quando contém
";", aspas ou quebras de linha (RFC 4180). Os cabeçalhos são os nomes técnicos dos campos.
Valores monetários e quantidades com ponto decimal e todas as casas guardadas; datas e horas
em ISO 8601 (UTC); verdadeiro/falso como true/false; campos estruturados em JSON.
Um texto que comece por =, +, -, @ ou tabulação leva um apóstrofo (') à frente, para que a
folha de cálculo não o execute como fórmula.
`;

/** Acima disto por entregar, o produtor espera que o leitor peça mais. */
const LIMITE_BUFFER = 1 << 20;
/** Fatias com que um objecto entra no ZIP (cada uma passa pela contrapressão). */
const FATIA = 1 << 16;

class ExportacaoCancelada extends Error {
  constructor() {
    super('Exportação cancelada pelo leitor');
  }
}

export interface EscritorZip {
  /**
   * Junta a entrada `nome` com o conteúdo de `partes`, por ordem. `comprimir: false` guarda sem
   * compressão (PDF e imagens já vêm comprimidos). Resolve depois de a última parte entrar.
   */
  adicionar(nome: string, partes: AsyncIterable<Uint8Array> | Iterable<Uint8Array>, comprimir?: boolean): Promise<void>;
}

/**
 * ZIP em streaming com contrapressão: `produzir` escreve pelo `EscritorZip` e, cada vez que há mais
 * de `LIMITE_BUFFER` por entregar, espera pelo próximo `pull` do leitor. Se o leitor cancelar, a
 * escrita seguinte lança `ExportacaoCancelada` (e uma transacção à volta é desfeita).
 * Um erro do produtor chega ao leitor como erro do stream.
 */
export function zipEmStream(produzir: (zip: EscritorZip) => Promise<void>): ReadableStream<Uint8Array> {
  let fila: Uint8Array[] = [];
  let bytesNaFila = 0;
  let fim = false;
  let erro: unknown = null;
  let cancelado = false;
  let acordarLeitor: (() => void) | null = null;
  let acordarProdutor: (() => void) | null = null;

  const acordar = (quem: 'leitor' | 'produtor') => {
    const f = quem === 'leitor' ? acordarLeitor : acordarProdutor;
    if (quem === 'leitor') acordarLeitor = null;
    else acordarProdutor = null;
    f?.();
  };

  const zip = new Zip((err, dados) => {
    if (err) erro = err;
    else if (dados.length > 0) {
      fila.push(dados);
      bytesNaFila += dados.length;
    }
    acordar('leitor');
  });

  async function esperarVez() {
    while (bytesNaFila >= LIMITE_BUFFER && !cancelado) {
      await new Promise<void>((r) => (acordarProdutor = r));
    }
    if (cancelado) throw new ExportacaoCancelada();
  }

  const escritor: EscritorZip = {
    async adicionar(nome, partes, comprimir = true) {
      const f = comprimir ? new ZipDeflate(nome, { level: 6 }) : new ZipPassThrough(nome);
      zip.add(f);
      for await (const p of partes) {
        f.push(p);
        if (erro) throw erro;
        await esperarVez();
      }
      f.push(new Uint8Array(0), true);
      if (erro) throw erro;
      await esperarVez();
    },
  };

  // O produtor arranca já e corre até encher o buffer; daí em diante, ao ritmo do leitor.
  const corrida = (async () => {
    await produzir(escritor);
    zip.end();
  })().then(
    () => {
      fim = true;
      acordar('leitor');
    },
    (e: unknown) => {
      if (!(e instanceof ExportacaoCancelada)) erro = e;
      fim = true;
      acordar('leitor');
    },
  );

  return new ReadableStream<Uint8Array>(
    {
      async pull(controlador) {
        while (fila.length === 0 && !fim) await new Promise<void>((r) => (acordarLeitor = r));
        if (fila.length > 0) {
          for (const p of fila) controlador.enqueue(p);
          fila = [];
          bytesNaFila = 0;
          acordar('produtor');
          return;
        }
        if (erro) controlador.error(erro);
        else controlador.close();
      },
      async cancel() {
        cancelado = true;
        fila = [];
        bytesNaFila = 0;
        acordar('produtor');
        await corrida;
      },
    },
    { highWaterMark: 0 },
  );
}

/** CSV de um modelo, em pedaços de ~64 KB (um `push` por linha desfazia a compressão). */
async function* csvDe(tx: Tx, m: ModeloExportado, tenantId: string, contar: () => void) {
  let buffer = '\ufeff' + m.campos.map((c) => celulaTextoCsv(c.nome)).join(';');
  for await (const linha of linhasDe(tx, m, tenantId)) {
    buffer += '\r\n' + m.campos.map((c) => celula(linha[c.nome], c.tipo)).join(';');
    contar();
    if (buffer.length >= 1 << 16) {
      yield strToU8(buffer);
      buffer = '';
    }
  }
  yield strToU8(buffer);
}

function* fatias(bytes: Uint8Array) {
  for (let i = 0; i < bytes.length; i += FATIA) yield bytes.subarray(i, i + FATIA);
}

/**
 * O ZIP com todos os dados do tenant, em streaming. `tenantId` vem SEMPRE do contexto da sessão.
 * Os CSV saem de uma só fotografia (`REPEATABLE READ`, só leitura); os documentos, de todos os
 * objectos sob `prefixoTenant`, lidos um a um depois do commit.
 */
export function exportacaoIntegralEmStream(
  tenantId: string,
  agora = new Date(),
  storage: ObjectStorage = getObjectStorage(),
): ReadableStream<Uint8Array> {
  return zipEmStream(async (zip) => {
    const modelos: EntradaManifesto[] = [];
    await prismaBase.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        for (const m of modelosDaExportacaoIntegral()) {
          const entrada = { modelo: m.modelo, ficheiro: `dados/${m.modelo}.csv`, linhas: 0, colunas: m.campos.map((c) => c.nome) };
          await zip.adicionar(entrada.ficheiro, csvDe(tx, m, tenantId, () => (entrada.linhas += 1)));
          modelos.push(entrada);
        }
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 10 * 60_000, maxWait: 30_000 },
    );

    const documentos: DocumentoManifesto[] = [];
    const documentosEmFalta: string[] = [];
    const prefixo = prefixoTenant(tenantId);
    for await (const key of storage.listar(prefixo)) {
      // Defesa em profundidade: nunca uma key fora do tenant, mesmo que o adaptador a devolvesse.
      if (!key.startsWith(prefixo)) continue;
      const bytes = await storage.get(key);
      if (!bytes) {
        documentosEmFalta.push(key);
        continue;
      }
      const ficheiro = `documentos/${key}`;
      await zip.adicionar(ficheiro, fatias(bytes), false);
      documentos.push({ key, ficheiro, bytes: bytes.length });
    }

    const manifesto: ManifestoExportacaoIntegral = {
      tenantId,
      geradoEm: agora.toISOString(),
      modelos,
      documentos,
      documentosEmFalta,
    };
    await zip.adicionar('manifesto.json', [strToU8(JSON.stringify(manifesto, null, 2))]);
    await zip.adicionar('LEIAME.txt', [strToU8(LEIAME)]);
  });
}
