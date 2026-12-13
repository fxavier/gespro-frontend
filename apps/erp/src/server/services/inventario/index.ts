/**
 * Contrato publicado do domínio inventário para leituras de outros domínios (ADR-0024 §1).
 * As mutações de stock continuam em `stock.service` (lista branca do gate-dominios).
 */
export { obterCategoria } from './catalogo.service';
