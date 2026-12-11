import base from "@gespro/eslint-config";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

// Regra local: ficheiros 'use server' devem usar createSafeAction.
const useServerNeedsSafeAction = require("./eslint-rules/use-server-needs-safe-action.js");

// #712 (D4): a ordem de uma listagem paginada passa pelo `paginate` (`{ orderBy }` nas
// opções), que lhe acrescenta o `id` a desempatar. Um `orderBy` escrito à mão no
// `findMany` do callback esconde-o — e com uma ordem não-única o Prisma lê a tabela
// inteira do tenant para posicionar o cursor.
const ordemNoPaginate = {
  selector:
    "CallExpression[callee.name='paginate'] > :function CallExpression[callee.property.name='findMany'] > ObjectExpression > Property[key.name='orderBy']",
  message:
    "Passa a ordem nas opções do paginate (`{ cursor, take, orderBy }`) e espalha `...args` no findMany: só assim leva o `id` a desempatar (#712).",
};

// #747: o bootstrap e as migrações geram uuid; o `cuid` do Zod recusa esses registos reais.
const semCuid = {
  selector: "CallExpression[callee.property.name='cuid']",
  message: "Usa `idEntidade()` de `@/lib/validations/common` em vez de `.cuid()`: há registos reais com uuid (#747).",
};

// #747: apanha o número e a string ("0.16" num Select).
const semTaxaIvaLiteral = {
  selector: "Literal[value=0.16]",
  message: "Não escrevas a taxa de IVA à mão: usa `TAXA_IVA_NORMAL` ou `TAXAS_IVA` de `@/lib/iva` (#747).",
};

// #594/#763: contra o build de produção o prefetch de segmentos pendura e o `networkidle` nunca chega.
const semNetworkidle = {
  // A chamada directa e a opção `waitUntil: 'networkidle'` (goto, waitForURL, reload…).
  selector:
    "CallExpression[callee.property.name='waitForLoadState'] > Literal[value='networkidle'], Property[key.name='waitUntil'] > Literal[value='networkidle']",
  message: "Usa `esperarPaginaPronta(page)` de `e2e/helpers/pagina-pronta` (rede quieta sem prefetch + hidratação): o `networkidle` pendura contra `next start` (#594).",
};

// Base partilhada em packages/eslint-config (flat config nativo do eslint-config-next).
const eslintConfig = [
  ...base,
  // Regra de arquitectura: 'use server' → createSafeAction obrigatório.
  // Aplicada apenas a ficheiros de actions (não a route handlers).
  {
    files: ["src/**/*.actions.ts", "src/**/*.actions.tsx"],
    plugins: {
      local: { rules: { "use-server-needs-safe-action": useServerNeedsSafeAction } },
    },
    rules: {
      "local/use-server-needs-safe-action": "error",
    },
  },
  // No flat config a última entrada que declara `no-restricted-syntax` SUBSTITUI as anteriores:
  // cada uma destas repete, por isso, todas as restrições que valem para os seus ficheiros.
  {
    files: ["src/**/*.ts", "src/**/*.tsx"],
    rules: { "no-restricted-syntax": ["error", ordemNoPaginate, semCuid] },
  },
  {
    files: ["src/app/**/*.ts", "src/app/**/*.tsx"],
    rules: { "no-restricted-syntax": ["error", ordemNoPaginate, semCuid, semTaxaIvaLiteral] },
  },
  {
    files: ["src/**/__tests__/**", "src/**/*.test.ts", "src/**/*.test.tsx"],
    rules: { "no-restricted-syntax": ["error", ordemNoPaginate] },
  },
  {
    files: ["e2e/**/*.ts"],
    rules: { "no-restricted-syntax": ["error", semNetworkidle] },
  },
];

export default eslintConfig;
