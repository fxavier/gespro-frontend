/**
 * #716 — o IaC do Railway nunca deixa de declarar as duas bases.
 *
 * O `railway config apply` APAGA o que o `.railway/railway.ts` omitir. Uma base
 * que saia do ficheiro (ou da lista `resources`) é uma base apagada no apply
 * seguinte — e o PITR vive no mesmo serviço. Este teste corre o ficheiro com o
 * SDK dobrado (como o `railway config plan`, sem conta) e falha se `erp-db` ou
 * `keycloak-db` faltarem ao projecto, ou se a cópia lógica deixar de ler as duas.
 */
import { describe, it, expect, vi } from "vitest";
import { fileURLToPath } from "node:url";

type No = {
  tipo: string;
  nome: string;
  cfg?: { env?: Record<string, unknown> };
};

describe("#716 — .railway/railway.ts declara erp-db e keycloak-db", () => {
  // Os dois ambientes do #760 — e sem nome, como o resto dos testes.
  it.each(["production", "staging", undefined])(
    "ambiente %s: as duas bases estão no projecto e a copia-bd lê as duas",
    async (ambiente) => {
      vi.resetModules();
      let recursos: No[] = [];
      vi.doMock("railway/iac", () => {
        const ref = (nome: string) => `\${{${nome}}}`;
        const env = (nome: string) =>
          new Proxy({}, { get: (_t, k) => ref(`${nome}.${String(k)}`) });
        return {
          defineRailway: (fn: (ctx: unknown, project: unknown) => unknown) => {
            const ctx = {
              environment: ambiente,
              shared: new Proxy(
                {},
                { get: (_t, k) => ref(`shared.${String(k)}`) },
              ),
            };
            return fn(ctx, (_nome: string, def: { resources: No[] }) => {
              recursos = def.resources;
              return def;
            });
          },
          github: (...a: unknown[]) => ({ github: a }),
          image: (...a: unknown[]) => ({ image: a }),
          preserve: () => "<preserve>",
          postgres: (nome: string) => ({
            tipo: "postgres",
            nome,
            env: env(nome),
          }),
          service: (nome: string, cfg: No["cfg"]) => ({
            tipo: "service",
            nome,
            cfg,
            env: env(nome),
          }),
        };
      });
      const ficheiro = fileURLToPath(
        new URL("../../../../../.railway/railway.ts", import.meta.url),
      );
      await import(/* @vite-ignore */ ficheiro);
      vi.doUnmock("railway/iac");

      const bases = recursos
        .filter((r) => r.tipo === "postgres")
        .map((r) => r.nome);
      expect(bases).toEqual(expect.arrayContaining(["erp-db", "keycloak-db"]));

      const copia = recursos.find((r) => r.nome === "copia-bd");
      expect(copia, "serviço copia-bd declarado").toBeDefined();
      expect(copia!.cfg?.env?.ERP_DATABASE_URL).toBe(
        "${{erp-db.DATABASE_URL}}",
      );
      expect(copia!.cfg?.env?.KEYCLOAK_DATABASE_URL).toBe(
        "${{keycloak-db.DATABASE_URL}}",
      );
    },
  );
});
