/**
 * Oráculo da issue #840 — `gerarAlertasManutencao` identifica a viatura por marca, modelo e matrícula
 * e nunca mostra um id interno. Uma manutenção cuja viatura não está na lista não tem o que mostrar:
 * não gera aviso (antes saía um aviso com o id da viatura no nome e na descrição).
 * Escrito pelo verificador; quem implementa não altera este ficheiro.
 */
import { describe, expect, it } from 'vitest';
import { gerarAlertasManutencao } from '../alertas.service';
import type { ManutencaoViaturaRef, ViaturaComDocumentos } from '../alertas.interface';

const ONTEM = new Date(Date.now() - 86_400_000);

const hilux: ViaturaComDocumentos = {
  id: 'cmviatura840conhecida000001',
  matricula: 'AAB-840-MC',
  marca: 'Toyota',
  modelo: 'Hilux',
  documentos: [],
};

const manutencao = (id: string, viaturaId: string): ManutencaoViaturaRef => ({
  id,
  viaturaId,
  tipo: 'PREVENTIVA',
  proximaManutencaoData: ONTEM,
});

describe('#840 — gerarAlertasManutencao', () => {
  it('viatura conhecida: o aviso diz marca, modelo e matrícula, sem o id', () => {
    const [alerta, ...resto] = gerarAlertasManutencao([hilux], [manutencao('cmmanut840a', hilux.id)]);
    expect(resto).toEqual([]);
    expect(alerta).toMatchObject({
      tipo: 'MANUTENCAO_PENDENTE',
      entidade: 'VIATURA',
      entidadeId: hilux.id,
      entidadeNome: 'Toyota Hilux (AAB-840-MC)',
    });
    expect(alerta.descricao).toMatch(/^Viatura AAB-840-MC: manutenção preventiva prevista para .+ está em atraso\.$/);
    for (const texto of [alerta.entidadeNome, alerta.descricao]) {
      expect(texto).not.toContain(hilux.id);
      expect(texto).not.toContain('cmmanut840a');
    }
  });

  it('viatura desconhecida: nenhum aviso, e nunca um id em texto nenhum', () => {
    const desconhecida = 'cmviatura840desconhecida0001';
    const alertas = gerarAlertasManutencao(
      [hilux],
      [manutencao('cmmanut840b', desconhecida), manutencao('cmmanut840c', hilux.id)],
    );
    // Só a da viatura conhecida.
    expect(alertas.map((a) => a.entidadeId)).toEqual([hilux.id]);
    for (const a of alertas) {
      for (const texto of [a.entidadeNome, a.descricao]) {
        expect(texto).not.toContain(desconhecida);
        expect(texto).not.toContain(hilux.id);
      }
    }
    // Sem viaturas nenhumas, nada.
    expect(gerarAlertasManutencao([], [manutencao('cmmanut840d', desconhecida)])).toEqual([]);
  });
});
