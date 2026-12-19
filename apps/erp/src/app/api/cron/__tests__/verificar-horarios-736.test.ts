/**
 * Oráculo da issue #736, critério (b) — o CI falha se o `ROTAS_CRON` do Railway
 * (`infra/railway/servicos.ts`) divergir do crontab local (`infra/local/cron/crontab`).
 *
 * Caixa preta: copia o script `infra/railway/cron/verificar-horarios.sh` e as duas fontes
 * para uma árvore temporária com a mesma estrutura, mexe só nas cópias e corre o script
 * com `sh` (como o CI). Igual ⇒ exit 0; horário alterado, rota a mais só no crontab ou
 * rota em falta no Railway ⇒ exit 1.
 *
 * E o passo tem de existir no `.github/workflows/ci.yml`, num job que corre em todos os
 * PRs para `main` (sem `if:` que o salte nem filtro de caminhos no gatilho).
 *
 * Teste de ficheiros e processo local (sem base nem servidor).
 * Escrito pelo verificador; um agente de implementação que o altere é BLOCKER.
 */
import { describe, it, expect, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// __tests__ → cron → api → app → src → erp → apps → raiz da worktree
const RAIZ = path.resolve(__dirname, '../../../../../../..');
const SCRIPT = 'infra/railway/cron/verificar-horarios.sh';
const CRONTAB = 'infra/local/cron/crontab';
const SERVICOS = 'infra/railway/servicos.ts';
const CI = path.join(RAIZ, '.github/workflows/ci.yml');

const arvores: string[] = [];
afterAll(() => {
  for (const d of arvores) rmSync(d, { recursive: true, force: true });
});

/** Árvore temporária com o script e as duas fontes; `mexer` altera as cópias. */
function correr(mexer?: (f: { crontab: string; servicos: string }) => { crontab: string; servicos: string }) {
  const raiz = mkdtempSync(path.join(tmpdir(), 'verificar-horarios-736-'));
  arvores.push(raiz);
  for (const rel of [SCRIPT, CRONTAB, SERVICOS]) {
    mkdirSync(path.dirname(path.join(raiz, rel)), { recursive: true });
    cpSync(path.join(RAIZ, rel), path.join(raiz, rel));
  }
  const fontes = {
    crontab: readFileSync(path.join(raiz, CRONTAB), 'utf8'),
    servicos: readFileSync(path.join(raiz, SERVICOS), 'utf8'),
  };
  if (mexer) {
    const novas = mexer(fontes);
    writeFileSync(path.join(raiz, CRONTAB), novas.crontab);
    writeFileSync(path.join(raiz, SERVICOS), novas.servicos);
  }
  // cwd neutro: o script tem de encontrar as fontes pela sua própria localização.
  const r = spawnSync('sh', [path.join(raiz, SCRIPT)], { cwd: tmpdir(), encoding: 'utf8' });
  return { codigo: r.status, saida: `${r.stdout}${r.stderr}` };
}

describe('#736 (b) — verificar-horarios.sh em caixa preta', () => {
  it('fontes do repositório tal como estão ⇒ exit 0', () => {
    const r = correr();
    expect(r.saida).toMatch(/ok: 7 rotas/); // +verificar-integridade-fiscal (#571)
    expect(r.codigo).toBe(0);
  });

  it('o mesmo horário mudado só no crontab ⇒ exit 1', () => {
    const r = correr((f) => {
      const antes = '30 3 * * * chamar /api/cron/transporte-alertas';
      expect(f.crontab).toContain(antes);
      return { ...f, crontab: f.crontab.replace(antes, '45 3 * * * chamar /api/cron/transporte-alertas') };
    });
    expect(r.codigo).toBe(1);
    expect(r.saida).toMatch(/divergentes/);
  });

  it('o horário mudado só no Railway ⇒ exit 1', () => {
    const r = correr((f) => {
      const antes = '{ rota: "/api/cron/expirar-trials", horario: "0 3 * * *" }';
      expect(f.servicos).toContain(antes);
      return {
        ...f,
        servicos: f.servicos.replace(antes, '{ rota: "/api/cron/expirar-trials", horario: "0 4 * * *" }'),
      };
    });
    expect(r.codigo).toBe(1);
  });

  it('uma rota a mais só no crontab ⇒ exit 1', () => {
    const r = correr((f) => ({ ...f, crontab: `${f.crontab}\n0 5 * * * chamar /api/cron/rota-nova-736\n` }));
    expect(r.codigo).toBe(1);
    expect(r.saida).toMatch(/rota-nova-736/);
  });

  it('uma rota do crontab em falta no Railway ⇒ exit 1', () => {
    const r = correr((f) => {
      const linha = /^.*\{ rota: "\/api\/cron\/reconciliar-identidades".*\n/m;
      expect(f.servicos).toMatch(linha);
      return { ...f, servicos: f.servicos.replace(linha, '') };
    });
    expect(r.codigo).toBe(1);
  });

  it('comentários e linhas em branco no crontab não contam como rotas ⇒ exit 0', () => {
    const r = correr((f) => ({ ...f, crontab: `# 0 9 * * * chamar /api/cron/comentada\n\n${f.crontab}\n\n` }));
    expect(r.codigo).toBe(0);
  });
});

describe('#736 (b) — o passo está no CI e corre em todos os PRs', () => {
  const linhas = readFileSync(CI, 'utf8').split('\n');

  it('o workflow corre em pull_request para main, sem filtro de caminhos', () => {
    const texto = linhas.join('\n');
    const bloco = texto.match(/^on:\n([\s\S]*?)^\S/m)?.[1] ?? '';
    expect(bloco).toMatch(/^ {2}pull_request:\n {4}branches:\n {6}- main\b/m);
    expect(bloco).not.toMatch(/paths(-ignore)?:/);
  });

  it('um job sem `if:` (nem no job nem no passo) corre `sh infra/railway/cron/verificar-horarios.sh`', () => {
    const iPasso = linhas.findIndex((l) => /^\s+run:\s*sh infra\/railway\/cron\/verificar-horarios\.sh\s*$/.test(l));
    expect(iPasso, 'passo verificar-horarios.sh no ci.yml').toBeGreaterThan(-1);

    // Job que o contém: o cabeçalho a 2 espaços mais próximo acima, dentro de `jobs:`.
    let iJob = iPasso;
    while (iJob >= 0 && !/^ {2}[A-Za-z0-9_-]+:\s*$/.test(linhas[iJob])) iJob -= 1;
    expect(iJob).toBeGreaterThan(-1);
    const iJobs = linhas.findIndex((l) => /^jobs:\s*$/.test(l));
    expect(iJobs).toBeGreaterThan(-1);
    expect(iJob).toBeGreaterThan(iJobs);

    let fimJob = iJob + 1;
    while (fimJob < linhas.length && !/^ {2}[A-Za-z0-9_-]+:\s*$/.test(linhas[fimJob]) && !/^\S/.test(linhas[fimJob]))
      fimJob += 1;
    const job = linhas.slice(iJob, fimJob);
    // `if:` ao nível do job (4 espaços).
    expect(job.filter((l) => /^ {4}(if|continue-on-error):/.test(l))).toEqual([]);

    // O passo: do `- name:`/`- ` acima até ao próximo `- `.
    let iIni = iPasso;
    while (iIni > iJob && !/^ {6}- /.test(linhas[iIni])) iIni -= 1;
    let iFim = iPasso + 1;
    while (iFim < fimJob && !/^ {6}- /.test(linhas[iFim])) iFim += 1;
    const passo = linhas.slice(iIni, iFim);
    expect(passo.filter((l) => /^\s+(if|continue-on-error):/.test(l))).toEqual([]);
  });
});
