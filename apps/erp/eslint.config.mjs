import base from "@gespro/eslint-config";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

// Regra local: ficheiros 'use server' devem usar createSafeAction.
const useServerNeedsSafeAction = require("./eslint-rules/use-server-needs-safe-action.js");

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
  // #712 (D4): a ordem de uma listagem paginada passa pelo `paginate` (`{ orderBy }` nas
  // opções), que lhe acrescenta o `id` a desempatar. Um `orderBy` escrito à mão no
  // `findMany` do callback esconde-o — e com uma ordem não-única o Prisma lê a tabela
  // inteira do tenant para posicionar o cursor.
  {
    files: ["src/**/*.ts", "src/**/*.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "CallExpression[callee.name='paginate'] > :function CallExpression[callee.property.name='findMany'] > ObjectExpression > Property[key.name='orderBy']",
          message:
            "Passa a ordem nas opções do paginate (`{ cursor, take, orderBy }`) e espalha `...args` no findMany: só assim leva o `id` a desempatar (#712).",
        },
      ],
    },
  },
];

export default eslintConfig;
