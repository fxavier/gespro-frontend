'use client';

import { usePathname } from 'next/navigation';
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
export function Providers({ children, nonce }: { children: React.ReactNode; nonce?: string }) {
  // Nos ecrãs `/auth/*` o provider arranca com `null` e não faz pedido nenhum (nem no mount, nem
  // ao voltar ao separador). Cada `GET /api/auth/session` reemite o cookie da sessão que levou; um
  // que estivesse em voo durante o login repunha a sessão ANTERIOR por cima da nova (#782). Nenhum
  // ecrã de `/auth/*` usa `useSession`. A `key` remonta o provider ao cruzar a fronteira, para a
  // app voltar a ler a sessão.
  const emAuth = usePathname()?.startsWith('/auth/') ?? false;
  return (
    <SessionProvider key={emAuth ? 'auth' : 'app'} session={emAuth ? null : undefined}>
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
