const indicesUnicosDisponiveis = require('../../shared/indices-unicos.js');
const Convenio = require('../convenios/convenio.model.js');
const { CAPACIDADES_TISS, ConcessaoTiss, ConvenioOperadora, OperadoraTiss } = require('./tiss.models.js');
const { normalizarNomeAns } = require('./tiss.catalogo-ans.js');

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

async function listarOperadoras({ cursor, limite = 25, q }) {
  await verificarIndicesUnicos(OperadoraTiss);

  const filter = { ativa: true };
  if (cursor) filter.registroAns = { $gt: cursor };
  if (q) {
    const texto = normalizarNomeAns(q);
    const escapar = valor => valor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [
      { nome: new RegExp(escapar(q), 'i') },
      { nomeBusca: new RegExp(escapar(texto || q)) }
    ];
    if (/^\d{1,6}$/.test(q)) {
      filter.$or.push({ registroAns: new RegExp('^' + q) }, { registroAns: q.padStart(6, '0') });
    }
  }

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

async function listarVinculos(clinicaId, { cursor, limite }) {
  const filtro = { clinicaId };
  if (cursor) filtro._id = { $gt: cursor };
  const vinculos = await ConvenioOperadora.find(filtro)
    .sort({ _id: 1 }).limit(limite + 1).select('convenioId operadoraId createdAt').read('primary').lean();
  const pagina = vinculos.slice(0, limite);
  if (!pagina.length) return { itens: [], proximoCursor: null };

  const [convenios, operadoras] = await Promise.all([
    Convenio.find({ clinicaId, _id: { $in: pagina.map(vinculo => vinculo.convenioId) } })
      .select('nome ativo').read('primary').lean(),
    OperadoraTiss.find({ _id: { $in: pagina.map(vinculo => vinculo.operadoraId) } })
      .select('nome registroAns ativa').read('primary').lean()
  ]);
  const conveniosPorId = new Map(convenios.map(doc => [String(doc._id), doc]));
  const operadorasPorId = new Map(operadoras.map(doc => [String(doc._id), doc]));
  const itens = pagina.map(vinculo => {
    const item = dadosVinculo(vinculo);
    const convenio = conveniosPorId.get(item.convenioId);
    const operadora = operadorasPorId.get(item.operadoraId);
    return {
      ...item,
      convenioNome: convenio?.nome ?? null,
      convenioAtivo: convenio?.ativo === true,
      operadoraNome: operadora?.nome ?? null,
      registroAns: operadora?.registroAns ?? null,
      operadoraAtiva: operadora?.ativa === true
    };
  });
  return { itens, proximoCursor: vinculos.length > limite ? itens.at(-1).id : null };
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
  if (!await indicesUnicosDisponiveis(model)) {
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

module.exports = {
  ErroTiss, verificarIndicesUnicos, obterCapacidades, listarOperadoras, listarVinculos, consultarVinculo, criarVinculo
};
