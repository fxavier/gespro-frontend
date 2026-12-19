'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import type { Session } from 'next-auth';
import { SessionProvider } from 'next-auth/react';
import { z } from 'zod';
import { ThemeProvider } from '@/components/ThemeProvider';

// O Zod 4 sonda `new Function('')` para decidir se compila os parsers de
// objectos (JIT). Com a CSP aplicada (sem 'unsafe-eval', #739) a sonda falha —
// o Zod segue pelo caminho sem JIT, mas o browser regista uma violação
// `script-src eval` em cada página com formulário e o /api/csp-report enche-se
// de ruído. `jitless` salta a sonda. Aqui porque este módulo corre em todas as
// páginas antes de qualquer validação; o servidor não tem CSP e fica com o JIT.
z.config({ jitless: true });

/**
 * Providers globais da aplicação (client-side).
 * SessionProvider precisa de ser client component; por isso este wrapper existe.
 */
export function Providers({
  children,
  nonce,
  session,
}: {
  children: React.ReactNode;
  nonce?: string;
  /** A sessão lida pelo root layout no pedido do documento (`null` sem sessão). */
  session?: Session | null;
}) {
  // Nos ecrãs `/auth/*` o provider arranca com `null` e não faz pedido nenhum (nem no mount, nem
  // ao voltar ao separador). Cada `GET /api/auth/session` reemite o cookie da sessão que levou; um
  // que estivesse em voo durante o login repunha a sessão ANTERIOR por cima da nova (#782). Nenhum
  // ecrã de `/auth/*` usa `useSession`. A `key` remonta o provider ao cruzar a fronteira, para a
  // app voltar a ler a sessão.
  //
  // Fora de `/auth/*`, a sessão do servidor é o valor inicial (#909). Sem ela, o provider pedia
  // `/api/auth/session` ao montar e o valor do contexto mudava durante a hidratação. Uma mudança de
  // contexto marca TODAS as fronteiras `<Suspense>` ainda desidratadas por baixo (o React não sabe
  // que consumidores lá estão), e uma fronteira cuja revelação o React 19.2 ainda tem em lote
  // (`$~`, até ~300 ms) passa a render no cliente: o `<main>` recebe a cópia do cliente e a do
  // servidor fica no `<div hidden id="S:…">` até o `$RV` correr — o mesmo campo duas vezes no DOM.
  // Sessão `null` do servidor (documento carregado sem sessão) não serve de valor inicial: o
  // provider ficaria «sem sessão» até ao próximo carregamento — aí volta a pedir, como antes.
  const emAuth = usePathname()?.startsWith('/auth/') ?? false;
  const inicial = emAuth ? null : (session ?? undefined);
  return (
    <SessionProvider key={emAuth ? 'auth' : 'app'} session={inicial}>
      {inicial ? <RenovarSessao /> : null}
      <ThemeProvider
        attribute="class"
        defaultTheme="system"
        enableSystem
        disableTransitionOnChange
        // O script inline que aplica o tema antes da hidratação precisa do
        // nonce do pedido, senão a CSP aplicada bloqueia-o (#739).
        nonce={nonce}
      >
        {children}
      </ThemeProvider>
    </SessionProvider>
  );
}

/**
 * O `GET /api/auth/session` que o provider deixou de fazer ao montar (#909), sem tocar no contexto.
 * O pedido continua a fazer falta: reemite o cookie da sessão (é ele que grava a renovação e a
 * re-resolução do ADR-0011 — um Server Component não escreve cookies), e o `loginAs` dos E2E lê a
 * resposta dele para provar de quem é a sessão (#782, #853). Um só por documento, como antes: com
 * sessão inicial o provider não pede nada, e sem ela este componente não é montado — dois GETs em
 * paralelo no mesmo jar partiam o cookie em pedaços de cifras diferentes (#853).
 */
function RenovarSessao() {
  useEffect(() => {
    // O corpo LÊ-SE: um corpo por ler deixa o pedido por acabar aos olhos do DevTools — o
    // `response.json()` do `loginAs` e a «rede quieta» do `esperarPaginaPronta` esperavam para sempre.
    void fetch('/api/auth/session', { credentials: 'same-origin' })
      .then((r) => r.text())
      .catch(() => {});
  }, []);
  return null;
}
