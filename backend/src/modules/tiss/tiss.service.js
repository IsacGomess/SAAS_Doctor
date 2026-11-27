const { isDeepStrictEqual } = require('node:util');
const Convenio = require('../convenios/convenio.model.js');
const { CAPACIDADES_TISS, ConcessaoTiss, ConvenioOperadora, OperadoraTiss } = require('./tiss.models.js');

class ErroTiss extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function obterCapacidades(clinicaId, usuarioId) {
  const concessoes = await ConcessaoTiss.find({ clinicaId, usuarioId })
    .select('capacidades revogadoEm').limit(2).read('primary').lean();
  const concessao = concessoes[0];
  if (concessoes.length !== 1 || concessao.revogadoEm !== null || !Array.isArray(concessao.capacidades)) return [];

  return Object.values(CAPACIDADES_TISS).filter(capacidade => concessao.capacidades.includes(capacidade));
}

async function listarOperadoras({ cursor, limite = 25 }) {
  await verificarIndicesUnicos(OperadoraTiss);

  const filter = { ativa: true };
  if (cursor) filter.registroAns = { $gt: cursor };

  const operadoras = await OperadoraTiss.find(filter)
    .sort({ registroAns: 1 }).limit(limite + 1).select('registroAns nome').lean();

  const itens = operadoras.slice(0, limite).map(({ _id, registroAns, nome }) => ({ id: String(_id), registroAns, nome }));
  return { itens, proximoCursor: operadoras.length > limite ? itens.at(-1).registroAns : null };
}

function dadosVinculo(vinculo) {
  return {
    id: String(vinculo._id),
    convenioId: String(vinculo.convenioId),
    operadoraId: String(vinculo.operadoraId),
    criadoEm: vinculo.createdAt
  };
}

function buscarVinculo(clinicaId, convenioId) {
  return ConvenioOperadora.findOne({ clinicaId, convenioId }).select('convenioId operadoraId createdAt').read('primary').lean();
}

async function consultarVinculo(clinicaId, convenioId) {
  const vinculo = await buscarVinculo(clinicaId, convenioId);
  if (!vinculo) throw new ErroTiss(404, 'TISS_VINCULO_NAO_ENCONTRADO', 'Vínculo não encontrado.');

  return dadosVinculo(vinculo);
}

async function verificarIndicesUnicos(model) {
  let indices;
  try {
    indices = await model.listIndexes();
  } catch (error) {
    if (error.code !== 26) throw error;
    indices = [];
  }

  const exigidos = model.schema.indexes().filter(([, config]) => config.unique);
  const disponiveis = exigidos.every(([key, config]) => indices.some(index =>
    index.unique === true && !index.sparse &&
    isDeepStrictEqual(index.partialFilterExpression, config.partialFilterExpression) &&
    JSON.stringify(index.key) === JSON.stringify(key)
  ));
  if (!disponiveis) {
    throw new ErroTiss(503, 'TISS_INDICES_INDISPONIVEIS', 'Os índices de configuração TISS ainda não estão disponíveis.');
  }
}

function resolverRepeticao(vinculo, convenioId, operadoraId) {
  if (String(vinculo.convenioId) !== convenioId || String(vinculo.operadoraId) !== operadoraId) {
    throw new ErroTiss(409, 'TISS_SOLICITACAO_DIVERGENTE', 'A solicitação já foi usada com outros dados.');
  }
  return { criado: false, dados: dadosVinculo(vinculo) };
}

async function criarVinculo({ clinicaId, usuarioId }, { convenioId, operadoraId, requestId }) {
  await verificarIndicesUnicos(ConvenioOperadora);

  const solicitacao = { clinicaId, criadoPor: usuarioId, requestId };
  const buscarSolicitacao = () => ConvenioOperadora.findOne(solicitacao)
    .select('convenioId operadoraId createdAt').read('primary').lean();
  const anterior = await buscarSolicitacao();
  if (anterior) return resolverRepeticao(anterior, convenioId, operadoraId);

  const convenio = await Convenio.findOne({ clinicaId, _id: convenioId, ativo: true }).select('_id').lean();
  if (!convenio) {
    throw new ErroTiss(404, 'TISS_CONVENIO_NAO_ENCONTRADO', 'Convênio ativo não encontrado.');
  }
  await verificarIndicesUnicos(OperadoraTiss);
  const operadora = await OperadoraTiss.findOne({ _id: operadoraId, ativa: true }).select('_id').lean();
  if (!operadora) {
    throw new ErroTiss(404, 'TISS_OPERADORA_NAO_ENCONTRADA', 'Operadora ativa não encontrada.');
  }

  try {
    const vinculo = await ConvenioOperadora.create({ ...solicitacao, convenioId, operadoraId });
    return { criado: true, dados: dadosVinculo(vinculo) };
  } catch (error) {
    if (error.code !== 11000) throw error;

    const repetido = await buscarSolicitacao();
    if (repetido) return resolverRepeticao(repetido, convenioId, operadoraId);
    if (await buscarVinculo(clinicaId, convenioId)) {
      throw new ErroTiss(409, 'TISS_CONVENIO_JA_VINCULADO', 'O convênio já está vinculado a uma operadora.');
    }
    throw error;
  }
}

module.exports = { ErroTiss, verificarIndicesUnicos, obterCapacidades, listarOperadoras, consultarVinculo, criarVinculo };
