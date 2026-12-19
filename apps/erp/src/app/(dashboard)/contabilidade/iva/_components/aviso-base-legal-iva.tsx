/**
 * Aviso de base legal por confirmar (#729, CMP-11).
 *
 * O ADR-0034 está `Proposto`: as regras do apuramento seguem análises de
 * consultoras sobre a Lei n.º 10/2025 e não o articulado do Boletim da
 * República (#64). Enquanto o ADR não passar a `Aceite` (acto humano), as
 * páginas de IVA dizem-no ao utilizador. Retirar este componente é o último
 * passo da confirmação — nunca o primeiro.
 *
 * Sem 'use client': só marcação, serve Server Components.
 */
import { TriangleAlert } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

export function AvisoBaseLegalIva() {
  return (
    <Alert data-testid="iva-aviso-base-legal" className="border-warning/40 bg-warning/10">
      <TriangleAlert className="h-4 w-4" aria-hidden="true" />
      <AlertTitle>Base legal por confirmar</AlertTitle>
      <AlertDescription>
        As regras deste apuramento seguem a Lei n.º 10/2025 (IVA) tal como foi descrita em análises
        publicadas; o texto do Boletim da República ainda não foi conferido. Prazos, modelos
        declarativos e regras de dedução podem mudar. Confirme o apuramento com o seu técnico de
        contas antes de entregar a declaração à Autoridade Tributária.
      </AlertDescription>
    </Alert>
  );
}
