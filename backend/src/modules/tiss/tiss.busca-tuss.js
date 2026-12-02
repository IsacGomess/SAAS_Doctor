const { CatalogoTussTiss, TermoTussTiss, codigoTuss22 } = require('./tiss.models.js');
const { ErroTiss, verificarIndicesUnicos } = require('./tiss.service.js');

const tabela = '22';
const variantes = {
  a: '[aáàâãä]', c: '[cç]', e: '[eéèêë]', i: '[iíìîï]',
  n: '[nñ]', o: '[oóòôõö]', u: '[uúùûü]', y: '[yýÿ]'
};

function campoTussNaData(versao, data) {
  return {
    versao, tabela, inicioVigencia: { $lte: data },
    $or: [{ fimVigencia: null }, { fimVigencia: { $gte: data } }]
  };
}

async function catalogoPublicado(versao, data) {
  await verificarIndicesUnicos(CatalogoTussTiss);
  const consultar = filtro => CatalogoTussTiss.findOne({ tabela, ...filtro }).read('primary');
  let catalogo;
  if (versao) catalogo = await consultar({ versao }).lean();
  // A edição contém o histórico por termo. Se a data anteceder o primeiro
  // catálogo local, o mais antigo disponível ainda permite filtrar esse histórico.
  else if (data) {
    const competencia = data.slice(0, 7).replace('-', '');
    catalogo = await consultar({ versao: { $lte: competencia } }).sort({ versao: -1 }).lean()
      ?? await consultar({}).sort({ versao: 1 }).lean();
  }
  if (!catalogo) {
    const mensagem = versao || !data ? 'A edição TUSS selecionada não está publicada.'
      : 'Nenhuma edição da tabela TUSS 22 foi publicada. Confira a preparação dos catálogos.';
    throw new ErroTiss(404, 'TISS_CATALOGO_NAO_ENCONTRADO', mensagem);
  }
  await verificarIndicesUnicos(TermoTussTiss);
  return catalogo;
}

function expressaoTermo(palavra) {
  const caracteres = palavra.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  if (!caracteres) return null;
  const padrao = [...caracteres].map(letra => variantes[letra] ?? letra.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('');
  return new RegExp(padrao, 'i');
}

async function pesquisarTermosTuss({ q = '', data, versao, limite = 12 }) {
  const { versao: edicao } = await catalogoPublicado(versao, data);
  if (!q || (/^\d+$/.test(q) && q.length > 8)) return { versao: edicao, itens: [] };

  const exato = codigoTuss22.test(q);
  const filtro = campoTussNaData(edicao, data);
  if (/^\d+$/.test(q)) filtro.codigo = exato ? q : new RegExp('^' + q);
  else {
    const expressoes = q.split(/\s+/).map(expressaoTermo).filter(Boolean);
    if (!expressoes.length) return { versao: edicao, itens: [] };
    filtro.$and = expressoes.map(termo => ({ termo }));
  }

  const itens = await TermoTussTiss.find(filtro).read('primary')
    .select('codigo termo inicioVigencia fimVigencia -_id').sort({ codigo: 1 }).limit(limite).maxTimeMS(3_000).lean();
  if (!exato || itens.length) return { versao: edicao, itens };

  const existente = await TermoTussTiss.findOne({ versao: edicao, tabela, codigo: q }).read('primary').select('_id').lean();
  return { versao: edicao, itens, motivo: existente ? 'codigo_fora_da_vigencia' : 'codigo_ausente' };
}

module.exports = { campoTussNaData, catalogoPublicado, pesquisarTermosTuss };
