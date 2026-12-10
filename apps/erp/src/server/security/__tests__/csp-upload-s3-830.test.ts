/**
 * ORÁCULO — issue #830: com `STORAGE_DRIVER=s3` o browser envia os documentos directamente para o
 * bucket, e a CSP aplicada tem de aceitar essa origem — e só essa.
 *
 * Escrito pelo VERIFICADOR distinto (doutrina docs/agentic/00-doutrina-loop-e-grafo.md). Um agente
 * de implementação que altere este ficheiro é BLOCKER.
 *
 * Contrato:
 *   1. a origem da URL que o presign REAL devolve está em `connect-src` (AWS, `S3_ENDPOINT` com
 *      path-style e com virtual-host) — se a assinatura e a política divergirem, isto acende;
 *   2. é a origem exacta (sem wildcard, sem caminho) e não entra em mais nenhuma directiva;
 *   3. com o driver local, ou sem driver, a política é a de antes, mesmo com `S3_*` definidas
 *      (o `docker-compose.yml` define-as com `STORAGE_DRIVER=local`);
 *   4. um S3 mal configurado não lança: a política é construída em todos os pedidos;
 *   5. `/registo` tem o mesmo `connect-src` (a navegação no cliente mantém a política do
 *      primeiro documento);
 *   6. o cabeçalho que sai do `src/proxy.ts` com `CSP_ENFORCE=true` traz a origem.
 *
 * As políticas de antes estão escritas por extenso, de propósito: derivá-las do código em teste
 * não provaria que ficaram iguais. Credenciais FALSAS; assinar não fala com a rede.
 */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next-auth/jwt', () => ({ getToken: async () => null }));

import { NextRequest } from 'next/server';
import { cspRegisto } from '@/app/registo/csp';
import { buildCspPolicy } from '@/lib/security/headers';
import { criarS3Storage } from '@/lib/storage/objeto/s3';

const NONCE = 'bm9uY2UtODMw';
const CHECKSUM = createHash('sha256').update('ficheiro-830').digest('base64');

type Ambiente = Record<string, string | undefined>;

const VARIAVEIS = [
  'STORAGE_DRIVER',
  'S3_BUCKET',
  'S3_REGION',
  'S3_ENDPOINT',
  'S3_FORCE_PATH_STYLE',
  'CSP_ENFORCE',
  'AWS_SESSION_TOKEN',
  'AWS_PROFILE',
] as const;

function ambiente(env: Ambiente) {
  for (const [nome, valor] of Object.entries(env)) vi.stubEnv(nome, valor);
}

beforeEach(() => {
  for (const nome of VARIAVEIS) vi.stubEnv(nome, undefined);
  vi.stubEnv('AWS_ACCESS_KEY_ID', 'AKIAORACULO830TESTE');
  vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'segredo-falso-do-oraculo-830');
});
afterEach(() => vi.unstubAllEnvs());

const S3: Ambiente = { STORAGE_DRIVER: 's3', S3_BUCKET: 'docs-830', S3_REGION: 'eu-central-1' };

const DESTINOS: Array<[string, Ambiente, string]> = [
  ['AWS sem endpoint', S3, 'https://docs-830.s3.eu-central-1.amazonaws.com'],
  [
    'S3_ENDPOINT com path-style',
    { ...S3, S3_ENDPOINT: 'http://minio.local:9000', S3_FORCE_PATH_STYLE: 'true' },
    'http://minio.local:9000',
  ],
  [
    'S3_ENDPOINT com virtual-host',
    { ...S3, S3_ENDPOINT: 'https://objectos.exemplo.mz:8443' },
    'https://docs-830.objectos.exemplo.mz:8443',
  ],
  [
    'S3_ENDPOINT com caminho, path-style',
    { ...S3, S3_ENDPOINT: 'https://objectos.exemplo.mz/s3/', S3_FORCE_PATH_STYLE: 'true' },
    'https://objectos.exemplo.mz',
  ],
];

function directivas(politica: string): Map<string, string[]> {
  return new Map(
    politica.split(';').map((parte) => {
      const [nome, ...fontes] = parte.trim().split(/\s+/);
      return [nome, fontes] as const;
    }),
  );
}

const POLITICAS = [
  ['geral', buildCspPolicy],
  ['/registo', cspRegisto],
] as const;

function politicaDeAntes(qual: 'geral' | '/registo', isDev: boolean): string {
  const turnstile = qual === '/registo' ? ' https://challenges.cloudflare.com' : '';
  const frame = qual === '/registo' ? 'https://challenges.cloudflare.com' : "'none'";
  return (
    "default-src 'self'; " +
    `script-src 'self' 'nonce-${NONCE}'${isDev ? " 'unsafe-eval'" : ''}${turnstile}; ` +
    "style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: https://images.pexels.com https://images.unsplash.com; " +
    "font-src 'self' data:; " +
    `connect-src 'self'${isDev ? ' ws://localhost:* wss://localhost:*' : ''}; ` +
    `frame-src ${frame}; ` +
    "frame-ancestors 'none'; form-action 'self'; base-uri 'self'; object-src 'none'; " +
    "worker-src 'self' blob:; report-uri /api/csp-report"
  );
}

describe('#830 — a CSP aceita a origem para onde o presign manda enviar', () => {
  it.each(DESTINOS)('%s: a origem da URL assinada está em connect-src', async (_n, env, origem) => {
    ambiente(env);
    const { url } = await criarS3Storage().presignPut('tenant/t/colaborador/c/1-a.pdf', {
      contentType: 'application/pdf',
      maxBytes: 1024,
      checksumSha256: CHECKSUM,
    });
    expect(new URL(url).origin).toBe(origem);
    expect(directivas(buildCspPolicy(NONCE, false)).get('connect-src')).toContain(
      new URL(url).origin,
    );
  });

  it.each(DESTINOS)('%s: origem exacta, só em connect-src', (_n, env, origem) => {
    const antes = directivas(buildCspPolicy(NONCE, false));
    ambiente(env);
    const depois = directivas(buildCspPolicy(NONCE, false));

    expect(depois.get('connect-src')).toEqual(["'self'", origem]);
    antes.delete('connect-src');
    depois.delete('connect-src');
    expect(depois).toEqual(antes);
  });

  it('em dev a origem junta-se ao WebSocket do HMR, não o substitui', () => {
    ambiente(S3);
    expect(directivas(buildCspPolicy(NONCE, true)).get('connect-src')).toEqual([
      "'self'",
      'ws://localhost:*',
      'wss://localhost:*',
      'https://docs-830.s3.eu-central-1.amazonaws.com',
    ]);
  });
});

describe('#830 — sem S3 a política não muda', () => {
  const S3_DEFINIDAS = {
    S3_BUCKET: 'docs-830',
    S3_REGION: 'local',
    S3_ENDPOINT: 'http://minio:9000',
    S3_FORCE_PATH_STYLE: 'true',
  };
  describe.each([
    ['driver local', { STORAGE_DRIVER: 'local' }],
    ['driver local com S3_* definidas', { STORAGE_DRIVER: 'local', ...S3_DEFINIDAS }],
    ['driver ausente', {}],
    ['driver ausente com S3_* definidas', S3_DEFINIDAS],
  ] as Array<[string, Ambiente]>)('%s', (_n, env) => {
    it.each([
      ['dev', true],
      ['produção', false],
    ])('%s', (_modo, isDev) => {
      ambiente(env);
      for (const [nome, construir] of POLITICAS) {
        expect(construir(NONCE, isDev), nome).toBe(politicaDeAntes(nome, isDev));
      }
    });
  });
});

describe('#830 — um S3 mal configurado não derruba os pedidos nem suja a política', () => {
  it.each([
    ['sem bucket', { ...S3, S3_BUCKET: undefined }],
    ['bucket vazio', { ...S3, S3_BUCKET: '' }],
    ['sem região', { ...S3, S3_REGION: undefined }],
    ['endpoint que não é URL', { ...S3, S3_ENDPOINT: 'isto não é um url' }],
    [
      'endpoint sem esquema, path-style',
      { ...S3, S3_ENDPOINT: 'minio:9000', S3_FORCE_PATH_STYLE: 'true' },
    ],
  ] as Array<[string, Ambiente]>)('%s', (_n, env) => {
    ambiente(env);
    for (const [nome, construir] of POLITICAS) {
      expect(construir(NONCE, false), nome).toBe(politicaDeAntes(nome, false));
    }
  });
});

// Só se exige que não lance: `new URL('minio:9000')` é válido (esquema `minio:`, origem opaca).
it('#830 — endpoint sem esquema, virtual-host: não lança e não abre origem nenhuma', () => {
  ambiente({ ...S3, S3_ENDPOINT: 'minio:9000' });
  for (const [, construir] of POLITICAS) {
    expect(construir(NONCE, false)).not.toMatch(/connect-src[^;]*(\*|:)/);
  }
});

describe('#830 — /registo acompanha a política geral', () => {
  it.each(DESTINOS)('%s: o mesmo connect-src, em dev e em produção', (_n, env, origem) => {
    ambiente(env);
    for (const isDev of [true, false]) {
      const registo = directivas(cspRegisto(NONCE, isDev)).get('connect-src');
      expect(registo).toContain(origem);
      expect(registo).toEqual(directivas(buildCspPolicy(NONCE, isDev)).get('connect-src'));
    }
  });
});

describe('#830 — o cabeçalho que sai do proxy', () => {
  async function connectSrcDe(caminho: string) {
    const { proxy } = await import('../../../proxy');
    const res = await proxy(new NextRequest(`http://localhost:3000${caminho}`));
    expect(res.headers.get('Content-Security-Policy-Report-Only')).toBeNull();
    const csp = res.headers.get('Content-Security-Policy');
    expect(csp, 'falta a CSP aplicada').not.toBeNull();
    return directivas(csp!).get('connect-src');
  }

  // `/dashboard` sem sessão responde com o redireccionamento, também com cabeçalhos.
  it.each(['/auth/login', '/registo', '/dashboard'])(
    '%s com CSP_ENFORCE=true traz a origem do bucket',
    async (caminho) => {
      ambiente({ ...S3, CSP_ENFORCE: 'true' });
      expect(await connectSrcDe(caminho)).toEqual([
        "'self'",
        'https://docs-830.s3.eu-central-1.amazonaws.com',
      ]);
    },
  );

  it('S3 mal configurado: o proxy responde na mesma', async () => {
    ambiente({ ...S3, S3_ENDPOINT: 'isto não é um url', CSP_ENFORCE: 'true' });
    expect(await connectSrcDe('/auth/login')).toEqual(["'self'"]);
  });
});
