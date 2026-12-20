const { Schema } = require('mongoose');
const { z } = require('zod');

// Modelos são para classificações rotineiras escolhidas pela clínica.
// Os demais tipos, inclusive cirurgia, continuam disponíveis na conferência individual.
const tipos = ['03', '04', '23'];
const regimes = ['01', '02', '03', '04', '05'];
const modeloCampos = z.strictObject({
  tipoAtendimento: z.enum(tipos).optional(),
  regimeAtendimento: z.enum(regimes).optional(),
  caraterAtendimento: z.literal('1').optional(),
  identificacaoExecutante: z.enum(['codigo', 'cpf']).optional(),
  solicitanteDoContrato: z.boolean().optional(),
  seriado: z.boolean().optional()
});
const modeloSchema = new Schema({
  tipoAtendimento: { type: String, enum: tipos },
  regimeAtendimento: { type: String, enum: regimes },
  caraterAtendimento: { type: String, enum: ['1'] },
  identificacaoExecutante: { type: String, enum: ['codigo', 'cpf'] },
  solicitanteDoContrato: Boolean,
  seriado: Boolean
}, { _id: false, strict: 'throw' });

async function completarPeloModelo(dados, regras, convenio, consultarGlobal, incluirEquipe, solicitanteInterno) {
  const faltantes = new Set(Object.keys(modeloCampos.shape).filter(campo => dados[campo] == null || dados[campo] === ''));
  if (!incluirEquipe) faltantes.delete('identificacaoExecutante');
  if (!solicitanteInterno || dados.codigoPrestadorSolicitante || dados.nomeContratadoSolicitante) {
    faltantes.delete('solicitanteDoContrato');
  }
  const aplicados = {};
  function aplicar(origem, modelo) {
    if (!modelo) return;
    for (const campo of faltantes) {
      const valor = modelo?.[campo];
      if (valor === undefined || !modeloCampos.shape[campo].safeParse(valor).success) continue;
      // Uma classificação de consulta do atendimento é evidência específica de seu tipo.
      if (campo === 'tipoAtendimento' && dados.tipoConsulta && valor !== '04') continue;
      aplicados[campo] = { valor, origem };
      faltantes.delete(campo);
    }
  }
  aplicar('contrato', regras.modeloFaturamento);
  // A identidade do prestador só pode ser declarada na revisão contratual.
  faltantes.delete('solicitanteDoContrato');
  aplicar('convenio', convenio);
  if (faltantes.size) aplicar('global', await consultarGlobal());
  return { camposDoModelo: aplicados, dados: {
    ...dados, ...Object.fromEntries(Object.entries(aplicados).map(([campo, item]) => [campo, item.valor]))
  } };
}

module.exports = { modeloCampos, modeloSchema, completarPeloModelo };
