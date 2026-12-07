1. **88 issues: 0 Críticas, 19 Altas, 42 Médias, 27 Baixas.** Foram descartados 66 falsos positivos e fundidos 6 duplicados (ver o fim deste documento).
2. **O núcleo transaccional aguenta**: trancas, numeração sem lacunas, partida dobrada, isolamento por tenant nos serviços e webhook Stripe. Varridos a fundo, sem achados. Os problemas estão à volta dele.
3. **A corrigir já: SEC-01.** Um GESTOR pode repor a palavra-passe de um ADMIN e ficar com a conta. Está verificado e a correcção é pequena (S). Logo a seguir, SEC-02: a autorização das páginas só existe nos `layout.tsx`.
4. **Produção não está pronta para o primeiro cliente:**
   - a imagem standalone perde a instrumentação e a guarda do #552 (RES-01);
   - não há alertas (RES-02);
   - o PITR nunca foi ensaiado e não há cópia fora do Railway (RES-03).
5. **Compliance:**
   - o trilho de auditoria não cobre facturas, caixa nem payroll (CMP-01);
   - os Termos prometem exportação total e 60 dias, e o produto dá 3 datasets e 30 dias (CMP-04);
   - a cobrança não tem guarda fiscal (CMP-08).
6. **Performance a 10×:**
   - os índices de FK nunca foram aplicados (PERF-01);
   - a paginação por cursor devolve a tabela inteira (PERF-02);
   - os KPIs com `take: 1000` dão valores errados acima de 1000 registos (PERF-03).
7. **Testes:** as golden fixtures não correm no CI (TST-01), e o teste de isolamento multi-tenant não exercita a extensão (TST-02).
8. **Funcional:** o IRPS ignora os dependentes (FUN-02, confiança Média, a validar com a skill `fiscalidade-mz`).
9. **24 quick wins** (Média ou acima, esforço S). Há 9 perguntas regulamentares que precisam de jurista antes de fechar CMP-07 e CMP-10.
