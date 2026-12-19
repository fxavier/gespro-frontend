# ADR-0053 — CSP com nonce por pedido: nenhuma página HTML do ERP é estática

- **Estado**: Proposto (implementado no #739; registo e verificação automática no #61)
- **Data**: 2026-12-18
- **Contexto**: issue #61 (lane L3 da spec 21), issue #739 (SEC-05)
- **Cruza**: [ADR-0016](./ADR-0016-anti-abuso-registo.md) (excepção do Turnstile em `/registo`),
  [ADR-0018](./ADR-0018-desempenho-capacidade.md) (custo de render), [ADR-0050](./ADR-0050-producao-no-railway.md)
  (`CSP_ENFORCE=true` no serviço `erp`)

## Contexto

O `src/proxy.ts` gera um nonce **por pedido** e escreve a CSP `script-src 'self' 'nonce-…'`. Com a
política em *report-only* nada era bloqueado. Ao medir o que aconteceria com `CSP_ENFORCE=true`
(#61), as rotas prerendered no `next build` — `/auth/login`, `/auth/mudar-palavra-passe`,
`/contactos`, `/` — tinham 22 scripts e **zero** nonces: HTML gerado no build não pode transportar
um valor gerado depois, em cada pedido. O ecrã de login não hidratava; sem login, nada do resto do
ERP era alcançável. O script anti-flash do `next-themes` também saía sem nonce, mesmo nas rotas
dinâmicas.

## Alternativas

| Opção | Como | Porque não / porque sim |
|---|---|---|
| A. Hashes dos inline nas rotas estáticas | `'sha256-…'` de cada script inline, calculados no build | Os inline do Next (bootstrap, payload RSC) mudam a cada build e por página; a lista de hashes teria de ser gerada e injectada no proxy em cada deploy. Frágil e sem dono |
| B. `'strict-dynamic'` sem nonce nas estáticas | Confiança transitiva a partir de um script confiável | Precisa à mesma de um primeiro script com nonce ou hash — devolve-nos à A. E alarga a confiança a tudo o que esse script carregar |
| C. Política mais fraca nas estáticas | `'unsafe-inline'` só nessas rotas | O ecrã de login é exactamente onde um XSS mais rende (palavras-passe). Recusado |
| **D. Todas as páginas dinâmicas** | O layout raiz lê `headers()` (o `x-nonce`) e passa o nonce ao `next-themes` | É o requisito documentado do Next para nonces. Um só mecanismo, sem excepções por rota |

## Decisão

1. **Opção D.** O `src/app/layout.tsx` lê o nonce do pedido com `headers()`, o que torna **todas**
   as páginas dinâmicas, e passa-o ao `ThemeProvider` (`src/components/providers.tsx`). O proxy põe a
   CSP também no **pedido**, de onde o Next tira o nonce dos seus próprios scripts. (Feito no #739.)
2. **Nenhuma página nossa pode ser prerendered.** `export const dynamic = 'force-static'`,
   `revalidate` e `generateStaticParams` em páginas do ERP estão vedados: com o `force-static` o
   `headers()` devolve vazio e a página volta a sair sem nonce.
3. **Verificação automática** (#61): `apps/erp/scripts/verificar-rotas-estaticas-61.mjs` lê o
   `.next/prerender-manifest.json` depois do `next build` (job `build` do CI) e falha com qualquer
   entrada `routeType: 'page'` fora das excepções. Route handlers estáticos (ícones, `robots`) não
   têm scripts e passam. Oráculo: `src/lib/__tests__/rotas-estaticas-csp-61.test.ts`.
4. **Única excepção: `/_global-error`.** É a página do próprio Next para quando o layout raiz
   rebenta (`app/global-error.tsx` substitui-o, logo não lê o nonce). Com a CSP aplicada mostra-se
   sem hidratar. Aceite: só aparece quando a aplicação já está partida, e não tem formulário.

## Custo assumido

- **Desempenho**: nenhuma página é servida do cache de HTML estático; cada pedido renderiza no
  servidor. No ERP isto quase não muda nada — as páginas autenticadas já eram dinâmicas (sessão,
  tenant). O custo cai nas quatro rotas públicas (login, recuperação, contactos, `/`), que passam a
  custar um render por pedido. Com o tráfego de um ERP B2B, aceitável.
- **Sem CDN de HTML** para essas rotas. Os activos (`/_next/static`) continuam em cache.
- **Uma rota estática nova falha o CI**, mesmo que seja «só uma página informativa». É de propósito:
  é a regressão que o #61 descreve, e em *report-only* ninguém a veria.

## Consequências

- O `CLAUDE.md` deixa de ter de avisar que o enforce «parte o login»: a CSP está aplicada em produção
  e na pilha local desde o #739, e o E2E `71-csp-aplicada` prova as páginas críticas sem violações.
- Quem precisar um dia de uma página estática (ex.: marketing) põe-na no `apps/site`, que não tem a
  CSP do ERP — não no ERP.
