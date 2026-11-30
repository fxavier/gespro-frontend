import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { MODULOS, type CodigoModulo, type EstadoModulo } from '@/lib/modulos';

/**
 * «Módulo não activo» — aviso para uma página cujo módulo está DESLIGADO ou
 * INDISPONIVEL (ADR-0051 §4). Usado pela guarda `exigirPermissaoPagina` em
 * `lib/auth`; molde: `sem-permissao.tsx`.
 */
export function ModuloNaoActivo({
  modulo,
  estado,
  podeConfigurar,
}: {
  modulo: CodigoModulo;
  estado: Exclude<EstadoModulo, 'ACTIVO' | 'LEITURA'>;
  podeConfigurar: boolean;
}) {
  const nome = MODULOS[modulo]?.nome ?? modulo;
  const titulo =
    estado === 'DESLIGADO'
      ? `O módulo «${nome}» está desligado`
      : `O módulo «${nome}» não está disponível no seu plano`;
  const mensagem =
    estado === 'DESLIGADO'
      ? 'Este módulo foi desligado pelo administrador.'
      : 'Este módulo não está incluído no seu plano actual. Actualize o plano para ter acesso.';

  return (
    <div
      role="alert"
      className="rounded-lg border border-destructive/40 bg-destructive/10 p-6 text-sm"
      data-testid="modulo-nao-activo"
    >
      <p className="font-medium text-destructive">{titulo}</p>
      <p className="mt-1 text-muted-foreground">{mensagem}</p>
      {estado === 'DESLIGADO' && (
        podeConfigurar ? (
          <Button asChild size="sm" variant="outline" className="mt-4">
            <Link href="/definicoes/modulos">Ir para Definições › Módulos</Link>
          </Button>
        ) : (
          <p className="mt-4 text-muted-foreground">
            Peça ao administrador do tenant para ligar este módulo.
          </p>
        )
      )}
    </div>
  );
}
