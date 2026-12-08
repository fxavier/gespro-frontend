// Pré-carregado (`node --import`) no processo do `pnpm db:seed` que os oráculos golden
// correm contra o Postgres efémero (#718). Desloca o relógio do processo para que o
// «agora» comece em RELOGIO_ANCORA (ISO-8601) e continue a andar ao ritmo real:
// o seed gera datas RELATIVAS ao dia em que corre, e as fixtures foram apuradas à mão
// sobre o seed corrido nesse dia. Só `Date` muda; os timers reais ficam intactos.
// Código de TESTE — nada de produção depende disto.
const ancora = Date.parse(process.env.RELOGIO_ANCORA ?? '');
if (Number.isNaN(ancora)) {
  throw new Error(`relogio-ancorado: RELOGIO_ANCORA inválida («${process.env.RELOGIO_ANCORA}»).`);
}
const DateReal = Date;
const desvio = ancora - DateReal.now();

class DateAncorada extends DateReal {
  constructor(...args) {
    if (args.length === 0) super(DateReal.now() + desvio);
    else super(...args);
  }
  static now() {
    return DateReal.now() + desvio;
  }
}
// `Date()` chamado como função devolve uma string do instante actual.
const DateFuncao = new Proxy(DateAncorada, {
  apply: () => new DateAncorada().toString(),
});
globalThis.Date = DateFuncao;
