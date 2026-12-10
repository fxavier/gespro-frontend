import { randomInt } from 'node:crypto';

/** Colaborador mínimo, escrito directamente na base (sem passar pelo serviço nem pelo trilho). */
export async function criarColaborador(db: any, tenantId: string, extra: Record<string, unknown> = {}): Promise<string> {
  const n = String(randomInt(1e7, 1e8));
  const { id } = await db.colaborador.create({
    data: {
      tenantId,
      codigo: `C-${n}`,
      nome: `Colaborador ${n}`,
      dataNascimento: new Date('1990-05-05T10:00:00Z'),
      genero: 'FEMININO',
      estadoCivil: 'SOLTEIRO',
      nacionalidade: 'Moçambicana',
      naturalidadeProvincia: 'Maputo',
      naturalidadeDistrito: 'KaMpfumo',
      bi: `1102${n}B`,
      nuit: `2${n}`,
      email: `colaborador-${n}@test.mz`,
      telefone: '+258840000001',
      enderecoRua: 'Av. 24 de Julho',
      enderecoNumero: '1',
      enderecoBairro: 'Polana',
      enderecoCidade: 'Maputo',
      enderecoProvincia: 'Maputo',
      emergenciaNome: 'Contacto',
      emergenciaParentesco: 'Irmão',
      emergenciaTelefone: '+258840000002',
      dataAdmissao: new Date('2020-01-01T10:00:00Z'),
      status: 'ACTIVO',
      tipoContrato: 'EFECTIVO',
      regimeTrabalho: 'TEMPO_INTEGRAL',
      salarioBase: '30000',
      nivelAcesso: 'USUARIO',
      ...extra,
    },
    select: { id: true },
  });
  return id;
}
