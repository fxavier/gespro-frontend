'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronRight, Home } from 'lucide-react';
import { construirMigalhas } from '@/lib/migalhas';

/**
 * Breadcrumbs dinâmicos gerados a partir do pathname.
 * Client Component (usa usePathname). Só ligam a caminhos com página (#695): os outros são texto —
 * um `<Link>` para um pai sem página dava 404 e, em `next start`, um prefetch pendurado (#594).
 */
export function Breadcrumbs() {
  const pathname = usePathname();
  const crumbs = construirMigalhas(pathname);

  if (crumbs.length === 0) return null;

  return (
    <nav
      aria-label="Navegação de fio de Ariadne"
      className="flex items-center gap-1 text-sm text-muted-foreground min-w-0"
    >
      <Link
        href="/dashboard"
        className="hover:text-foreground transition-colors flex-shrink-0"
        aria-label="Início"
      >
        <Home className="h-3.5 w-3.5" aria-hidden="true" />
      </Link>

      {crumbs.map((crumb, i) => {
        const ultima = i === crumbs.length - 1;
        return (
          <span key={i} className="flex items-center gap-1 min-w-0">
            <ChevronRight className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
            {crumb.href ? (
              <Link
                href={crumb.href}
                className="hover:text-foreground transition-colors truncate max-w-[120px] md:max-w-[200px]"
              >
                {crumb.label}
              </Link>
            ) : (
              <span
                className={
                  ultima
                    ? 'text-foreground font-medium truncate max-w-[120px] md:max-w-[200px]'
                    : 'truncate max-w-[120px] md:max-w-[200px]'
                }
                aria-current={ultima ? 'page' : undefined}
              >
                {crumb.label}
              </span>
            )}
          </span>
        );
      })}
    </nav>
  );
}
