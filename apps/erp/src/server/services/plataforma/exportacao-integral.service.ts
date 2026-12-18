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
 * - Os ficheiros carregados (objectos no armazenamento) ainda NÃO entram — só as suas chaves,
 *   nas colunas `storageKey`/`url` (follow-up registado na #709).
 */
import 'server-only';
import { Prisma } from '@prisma/client';
import { Zip, ZipDeflate, strToU8 } from 'fflate';
import { prismaBase } from '@/server/db/client';
import { celulaTextoCsv } from '@/lib/reporting/csv';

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

export interface ExportacaoIntegral {
  zip: Uint8Array<ArrayBuffer>;
  manifesto: { tenantId: string; geradoEm: string; modelos: EntradaManifesto[] };
}

const LEIAME = `Exportação integral dos dados da empresa no GestPro.

- manifesto.json: lista dos ficheiros, com o número de registos e as colunas de cada um.
- dados/<Modelo>.csv: um ficheiro por tipo de registo, com todos os registos da empresa,
  incluindo os desactivados ou apagados (coluna deletedAt preenchida).

Formato dos CSV: separador ";", codificação UTF-8 com BOM, texto entre aspas quando contém
";", aspas ou quebras de linha (RFC 4180). Os cabeçalhos são os nomes técnicos dos campos.
Valores monetários e quantidades com ponto decimal e todas as casas guardadas; datas e horas
em ISO 8601 (UTC); verdadeiro/falso como true/false; campos estruturados em JSON.
Um texto que comece por =, +, -, @ ou tabulação leva um apóstrofo (') à frente, para que a
folha de cálculo não o execute como fórmula.

Os ficheiros carregados (anexos, documentos digitalizados) não vêm neste ZIP: as suas
referências estão nas colunas storageKey/url de cada registo.
`;

/**
 * Gera o ZIP com todos os dados do tenant. `tenantId` vem SEMPRE do contexto da sessão.
 * Lê numa só fotografia (`REPEATABLE READ`, só leitura).
 */
export async function gerarExportacaoIntegral(tenantId: string, agora = new Date()): Promise<ExportacaoIntegral> {
  const partes: Uint8Array[] = [];
  let erro = null as Error | null;
  const zip = new Zip((err, dados) => {
    if (err) erro = err;
    else partes.push(dados);
  });

  const adicionar = (nome: string, conteudo: string) => {
    const f = new ZipDeflate(nome, { level: 6 });
    zip.add(f);
    f.push(strToU8(conteudo), true);
  };

  const modelos: EntradaManifesto[] = [];
  await prismaBase.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      for (const m of modelosDaExportacaoIntegral()) {
        const ficheiro = `dados/${m.modelo}.csv`;
        const f = new ZipDeflate(ficheiro, { level: 6 });
        zip.add(f);
        // Acumula até ~64 KB antes de comprimir: um `push` por linha desfazia a compressão.
        let buffer = '﻿' + m.campos.map((c) => celulaTextoCsv(c.nome)).join(';');
        let linhas = 0;
        for await (const linha of linhasDe(tx, m, tenantId)) {
          buffer += '\r\n' + m.campos.map((c) => celula(linha[c.nome], c.tipo)).join(';');
          linhas += 1;
          if (buffer.length >= 1 << 16) {
            f.push(strToU8(buffer));
            buffer = '';
          }
        }
        f.push(strToU8(buffer), true);
        modelos.push({ modelo: m.modelo, ficheiro, linhas, colunas: m.campos.map((c) => c.nome) });
      }
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 10 * 60_000, maxWait: 30_000 },
  );

  const manifesto = { tenantId, geradoEm: agora.toISOString(), modelos };
  adicionar('manifesto.json', JSON.stringify(manifesto, null, 2));
  adicionar('LEIAME.txt', LEIAME);
  zip.end();
  if (erro) throw erro;

  const total = partes.reduce((s, p) => s + p.length, 0);
  const saida = new Uint8Array(total);
  let pos = 0;
  for (const p of partes) {
    saida.set(p, pos);
    pos += p.length;
  }
  return { zip: saida, manifesto };
}
