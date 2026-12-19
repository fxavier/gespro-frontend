/**
 * Armazenamento de objectos COM ESTADO para testes (#750): guarda as keys que existem, por isso um
 * teste afirma sobre o que LÁ FICOU e não sobre chamadas feitas. Como no S3, apagar uma key que não
 * existe não é erro. Instância única por ficheiro de teste:
 *
 *   vi.mock('@/lib/storage/objeto', async (original) => ({
 *     ...(await original<typeof import('@/lib/storage/objeto')>()),
 *     getObjectStorage: () => armazem,
 *   }));
 */
import type { ObjectStorage } from '@/lib/storage/objeto';

const objectos = new Set<string>();

export const armazem = {
  /** Quando preenchido, `delete` lança este erro sem apagar nada. */
  falha: null as Error | null,
  /** Corre depois de um `delete` conseguido: é a janela entre o armazenamento e a base. */
  depoisDeApagar: null as null | (() => Promise<unknown>),

  guardar(key: string): string {
    objectos.add(key);
    return key;
  },
  tem: (key: string) => objectos.has(key),
  keys: () => [...objectos].sort(),
  repor() {
    objectos.clear();
    armazem.falha = null;
    armazem.depoisDeApagar = null;
  },

  async presignPut(key, { contentType }) {
    return { url: `https://armazem.test/${key}`, headers: { 'Content-Type': contentType } };
  },
  async presignGet(key) {
    return `https://armazem.test/${key}`;
  },
  async put(key) {
    objectos.add(key);
  },
  async delete(key) {
    if (armazem.falha) throw armazem.falha;
    objectos.delete(key);
    await armazem.depoisDeApagar?.();
  },
  async *listar(prefixo: string): AsyncGenerator<string> {
    yield* [...objectos].sort().filter((k) => k.startsWith(prefixo));
  },
  async get(key) {
    return objectos.has(key) ? new Uint8Array(0) : null;
  },
} satisfies ObjectStorage & Record<string, unknown>;
