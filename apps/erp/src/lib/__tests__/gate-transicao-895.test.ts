/**
 * Oráculo do gate `scripts/gate-transicao.mjs` (#895, seguimento do #69).
 *
 * O dispatch devolvido pelo `useActionState` só pode ser chamado dentro de uma transição. O
 * `handleSubmit` do react-hook-form chama o callback FORA de uma: o React avisa na consola
 * («An async function with useActionState was called outside of a transition»), o `isPending`
 * desalinha e o `redirect()` da action não é aplicado — a escrita acontece e o utilizador fica no
 * formulário.
 *
 * CAIXA PRETA: `violacoesTransicao` sobre trechos (um caso que falha, um que passa, por forma),
 * `verificarTransicao` sobre árvores temporárias, e o script como processo contra uma árvore com
 * violação, uma sem, e o repositório real.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ERP = fileURLToPath(new URL('../../../', import.meta.url));
const CAMINHO_GATE = join(ERP, 'scripts/gate-transicao.mjs');

type Violacao = { linha: number; nome: string };
type Resultado = { analisados: number; violacoes: { ficheiro: string; linha: number; nome: string }[] };
type ModuloGate = {
  violacoesTransicao: (codigo: string, nome?: string) => Violacao[];
  verificarTransicao: (raiz: string) => Resultado;
};

/** Arrancar o Node e ler ~1400 ficheiros passa dos 5 s por omissão com a máquina carregada. */
const TEMPO_PROCESSO = 60_000;

let gate: ModuloGate;
beforeAll(async () => {
  gate = (await import(/* @vite-ignore */ CAMINHO_GATE)) as ModuloGate;
});

const criados: string[] = [];
afterAll(() => {
  for (const d of criados) rmSync(d, { recursive: true, force: true });
});

function arvore(ficheiros: Record<string, string>): string {
  const raiz = mkdtempSync(join(tmpdir(), 'gate-transicao-895-'));
  criados.push(raiz);
  for (const [rel, conteudo] of Object.entries(ficheiros)) {
    const p = join(raiz, 'src', rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, conteudo);
  }
  return raiz;
}

const CABECA = `'use client';
import { startTransition, useActionState, useTransition } from 'react';
import { useForm } from 'react-hook-form';
`;

/** Um formulário com `corpo` dentro do componente. */
const form = (corpo: string) => `${CABECA}export function F() {
  const [state, dispatch, isPending] = useActionState(accao, null);
  const form = useForm();
${corpo}
}
`;

const VIOLA = form(`  return <form onSubmit={form.handleSubmit((d) => dispatch(d))} />;`);
const CUMPRE = form(`  return <form onSubmit={form.handleSubmit((d) => startTransition(() => dispatch(d)))} />;`);

describe('violam', () => {
  it.each([
    ['handleSubmit((d) => dispatch(d))', `  return <form onSubmit={form.handleSubmit((d) => dispatch(d))} />;`],
    ['handleSubmit(dispatch) — referência passada a quem a chama fora', `  return <form onSubmit={form.handleSubmit(dispatch)} />;`],
    ['corpo de bloco', `  const onSubmit = (d) => { const fd = new FormData(); dispatch(fd); };\n  return <form onSubmit={form.handleSubmit(onSubmit)} />;`],
    ['onClick directo', `  return <button onClick={() => dispatch(new FormData())} />;`],
    ['startTransition chamado mas dispatch fora dele', `  const s = (d) => { startTransition(() => {}); dispatch(d); };\n  return <form onSubmit={form.handleSubmit(s)} />;`],
  ])('%s → 1', (_nome, corpo) => {
    const v = gate.violacoesTransicao(form(corpo), 'f.tsx');
    expect(v).toHaveLength(1);
    expect(v[0].nome).toBe('dispatch');
  });

  it('nomes livres na desestruturação (formAction, submeter)', () => {
    const codigo = `${CABECA}export function F() {
  const [, formAction] = useActionState(a, null);
  const [estado, submeter] = useActionState(b, null);
  const form = useForm();
  return <><form onSubmit={form.handleSubmit((d) => formAction(d))} /><button onClick={() => submeter(1)} /></>;
}
`;
    expect(gate.violacoesTransicao(codigo, 'f.tsx').map((v) => v.nome)).toEqual(['formAction', 'submeter']);
  });

  it('React.useActionState e useFormState também contam', () => {
    const a = `import * as React from 'react';\nexport function F() {\n  const [s, d] = React.useActionState(x, null);\n  return <button onClick={() => d(1)} />;\n}\n`;
    const b = `import { useFormState } from 'react-dom';\nexport function F() {\n  const [s, d] = useFormState(x, null);\n  return <button onClick={() => d(1)} />;\n}\n`;
    expect(gate.violacoesTransicao(a, 'a.tsx')).toHaveLength(1);
    expect(gate.violacoesTransicao(b, 'b.tsx')).toHaveLength(1);
  });

  it('a linha é a da chamada', () => {
    expect(gate.violacoesTransicao(VIOLA, 'f.tsx')).toEqual([{ linha: 7, nome: 'dispatch' }]);
  });
});

describe('cumprem', () => {
  it.each([
    ['handleSubmit((d) => startTransition(() => dispatch(d)))', `  return <form onSubmit={form.handleSubmit((d) => startTransition(() => dispatch(d)))} />;`],
    ['startTransition com corpo de bloco', `  const onSubmit = (d) => { startTransition(() => { const fd = new FormData(); dispatch(fd); }); };\n  return <form onSubmit={form.handleSubmit(onSubmit)} />;`],
    ['startTransition do useTransition, com outro nome', `  const [pendente, iniciar] = useTransition();\n  return <form onSubmit={form.handleSubmit((d) => iniciar(() => dispatch(d)))} />;`],
    ['React.startTransition', `  return <form onSubmit={form.handleSubmit((d) => React.startTransition(() => dispatch(d)))} />;`],
    ['action={dispatch} — o React já envolve numa transição', `  return <form action={dispatch} />;`],
    ['formAction={dispatch} num botão', `  return <form><button formAction={dispatch} /></form>;`],
    ['async dentro de startTransition', `  return <form onSubmit={form.handleSubmit((d) => startTransition(async () => { dispatch(d); }))} />;`],
  ])('%s → 0', (_nome, corpo) => {
    expect(gate.violacoesTransicao(form(corpo), 'f.tsx')).toEqual([]);
  });

  it('um dispatch homónimo que não vem do useActionState não conta', () => {
    const codigo = `export function F() {\n  const [s, dispatch] = useReducer(r, 0);\n  return <button onClick={() => dispatch(1)} />;\n}\n`;
    expect(gate.violacoesTransicao(codigo, 'f.tsx')).toEqual([]);
  });

  it('texto em comentários e strings não conta', () => {
    const codigo = `// const [s, d] = useActionState(a); handleSubmit((x) => d(x))\nconst s = "useActionState handleSubmit(dispatch)";\n`;
    expect(gate.violacoesTransicao(codigo, 'a.ts')).toEqual([]);
  });
});

describe('gate-transicao como processo', { timeout: TEMPO_PROCESSO }, () => {
  function correr(args: string[]) {
    const env = { ...process.env };
    delete env.GATE_TRANSICAO_ROOT;
    const r = spawnSync(process.execPath, [CAMINHO_GATE, ...args], { cwd: ERP, encoding: 'utf8', env });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
  }

  it('árvore com violação → 1, com ficheiro:linha e o nome do dispatch', () => {
    const r = correr([arvore({ 'app/x/_components/f.tsx': VIOLA, 'app/y/_components/g.tsx': CUMPRE })]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('src/app/x/_components/f.tsx:7');
    expect(r.stderr).toContain('dispatch');
    expect(r.stderr).not.toContain('g.tsx');
    expect(r.stderr).toContain('startTransition');
  });

  it('árvore só com formulários conformes → 0', () => {
    const r = correr([arvore({ 'app/y/_components/g.tsx': CUMPRE })]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  it('testes ficam de fora', () => {
    const r = correr([arvore({ 'app/__tests__/f.tsx': VIOLA, 'app/h.test.tsx': VIOLA, 'app/ok.tsx': CUMPRE })]);
    expect(r.status).toBe(0);
  });

  it('raiz sem src (cwd errado) → 1, não passa por «zero violações»', () => {
    expect(correr([arvore({})]).status).toBe(1);
  });

  it('o repositório real está a zero', () => {
    const v = gate.verificarTransicao(ERP);
    expect(v.violacoes).toEqual([]);
    expect(v.analisados).toBeGreaterThan(1000);
    const r = correr([]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  it('está ligado ao pnpm gates (gates.mjs)', () => {
    expect(readFileSync(join(ERP, 'scripts/gates.mjs'), 'utf8')).toMatch(/script: join\(__dirname, 'gate-transicao\.mjs'\)/);
  });
});
