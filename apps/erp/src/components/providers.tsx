'use client';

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
  return (
    <SessionProvider>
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
