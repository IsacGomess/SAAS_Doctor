const { createHash } = require('node:crypto');
const Patient = require('../patients/patient.model.js');
const Convenio = require('../convenios/convenio.model.js');
const {
  OperadoraTiss, EntidadeFaturadoraTiss, UnidadeExecutanteTiss, ContratoTissVersao,
  CoberturaPacienteTiss, CatalogoTussTiss, TermoTussTiss, ConvenioOperadora
} = require('./tiss.models.js');
const { ErroTiss, verificarIndicesUnicos } = require('./tiss.service.js');
const { gravarRevisaoParaEmissao } = require('./tiss.emissao.guarda.js');

const cadastros = {
  entidade: { model: EntidadeFaturadoraTiss, extra: () => ({}) },
  unidade: { model: UnidadeExecutanteTiss, extra: doc => ({ cnes: doc.cnes ?? null }) }
};

async function registrar(model, { clinicaId, usuarioId }, operacao, entrada, preparar) {
  await verificarIndicesUnicos(model);

  const { requestId } = entrada;
  const identidade = { atorId: usuarioId, operacao, requestId };
  const filtro = {
    clinicaId, 'auditoria.atorId': usuarioId, 'auditoria.operacao': operacao, 'auditoria.requestId': requestId
  };
  const hash = createHash('sha256').update(JSON.stringify([clinicaId, identidade, entrada])).digest('hex');
  const buscar = () => model.findOne(filtro).select('+auditoria').read('primary').lean();
  const repetir = doc => {
    if (doc.auditoria?.hash !== hash) {
      throw new ErroTiss(409, 'TISS_SOLICITACAO_DIVERGENTE', 'A solicitação já foi usada com outros dados.');
    }
    return { criado: false, doc };
  };

  const existente = await buscar();
  if (existente) return repetir(existente);

  try {
    const dados = await preparar();
    const documento = { ...dados, clinicaId, auditoria: { ...identidade, hash } };
    const doc = model === ContratoTissVersao || model === CoberturaPacienteTiss
      ? await gravarRevisaoParaEmissao(model, documento) : await model.create(documento);
    return { criado: true, doc };
  } catch (error) {
    if (error.code === 11000 || (error instanceof ErroTiss && error.status === 409)) {
      const repetido = await buscar();
      if (repetido) return repetir(repetido);
    }
    if (error.code === 11000) {
      throw new ErroTiss(409, 'TISS_CONFIGURACAO_CONCORRENTE', 'Já existe uma configuração com este código ou revisão.');
    }
    throw error;
  }
}

function metadados(doc) {
  return {
    id: String(doc._id),
    criadoEm: doc.createdAt ?? null,
    criadoPor: doc.auditoria?.atorId ? String(doc.auditoria.atorId) : null
  };
}

function dadosCadastro(doc, extra) {
  return { ...metadados(doc), codigo: doc.codigo, nome: doc.nome, ...extra(doc) };
}

async function listar(model, filtro, { cursor, limite }, map, select = '+auditoria') {
  const alcance = cursor ? { ...filtro, _id: { $gt: cursor } } : filtro;
  const docs = await model.find(alcance).sort({ _id: 1 }).limit(limite + 1).select(select).read('primary').lean();
  const itens = docs.slice(0, limite).map(map);
  return { itens, proximoCursor: docs.length > limite ? itens.at(-1).id : null };
}

function listarCadastro(tipo, clinicaId, pagina) {
  const { model, extra } = cadastros[tipo];
  return listar(model, { clinicaId }, pagina, doc => dadosCadastro(doc, extra));
}

async function criarCadastro(tipo, contexto, entrada) {
  const { model, extra } = cadastros[tipo];
  const { requestId, ...dados } = entrada;
  const { criado, doc } = await registrar(model, contexto, 'criar_' + tipo, entrada, async () => dados);
  return { criado, dados: dadosCadastro(doc, extra) };
}

function vigenciaDTO({ inicio, fim }) {
  return { inicio, fim: fim ?? null };
}

function dadosContrato(doc, detalhar) {
  const resumo = {
    ...metadados(doc), codigo: doc.codigo, versao: doc.versao, ativo: doc.ativo !== false,
    operadoraId: String(doc.operadoraId), entidadeFaturadoraId: String(doc.entidadeFaturadoraId),
    unidadeExecutanteId: String(doc.unidadeExecutanteId), vigenciaDeclarada: vigenciaDTO(doc.vigencia)
  };
  if (!detalhar) return resumo;

  const regra = doc.regras;
  return {
    ...resumo, codigoPrestador: doc.codigoPrestador, comunicacao: doc.comunicacao,
    formatoRemessa: doc.formatoRemessa, limiteGuias: doc.limiteGuias,
    limiteOperacionalGuias: Math.min(50, doc.limiteGuias),
    regras: regra ? {
      autorizacao: regra.autorizacao, prazoEnvioDias: regra.prazoEnvioDias ?? null,
      limiteArquivoBytes: regra.limiteArquivoBytes ?? null,
      agruparPorCompetencia: regra.agruparPorCompetencia, separarSeriados: regra.separarSeriados,
      exigirSeriadoCompleto: regra.exigirSeriadoCompleto,
      guiaUnicaPorAutorizacao: regra.guiaUnicaPorAutorizacao,
      exigirComprovacao: regra.exigirComprovacao,
      permitirValorZero: regra.permitirValorZero,
      exigirAssinaturaDigital: regra.exigirAssinaturaDigital
    } : null,
    catalogoTussVersao: doc.catalogoTussVersao ?? null,
    tarifas: (doc.tarifas ?? []).map(({ codigoTuss, valorCentavos, exigeAutorizacao }) => ({
      codigoTuss, valorCentavos, exigeAutorizacao: exigeAutorizacao ?? null
    }))
  };
}

function dadosCobertura(doc) {
  return {
    ...metadados(doc), pacienteId: String(doc.pacienteId), codigo: doc.codigo ?? null, versao: doc.versao ?? null,
    codigoContrato: doc.codigoContrato, ativo: doc.ativo !== false, vigenciaDeclarada: vigenciaDTO(doc.vigencia),
    validadeCarteira: doc.validadeCarteira ?? null,
    ...(doc.carteira?.length > 4 && { finalCarteira: doc.carteira.slice(-4) })
  };
}

function ultimaRevisao(model, filtro, select = '+auditoria') {
  return model.findOne(filtro).sort({ versao: -1 }).select(select).read('primary').lean();
}

async function vigenciaEfetiva(model, filtro, doc) {
  if (doc.ativo === false) return null;

  const sucessora = await model.findOne({ ...filtro, versao: { $gt: doc.versao } })
    .sort({ versao: 1 }).select('vigencia').read('primary').lean();
  const { inicio, fim } = doc.vigencia;
  const fimEfetivo = [fim, sucessora?.vigencia.inicio].filter(Boolean).sort()[0] ?? null;
  return fimEfetivo && fimEfetivo <= inicio ? null : { inicio, fim: fimEfetivo };
}

async function revisaoNaData(model, filtro, data, { sessaoMongo, select = '+auditoria' } = {}) {
  const query = model.findOne({ ...filtro, 'vigencia.inicio': { $lte: data } })
    .sort({ 'vigencia.inicio': -1, versao: -1 }).select(select).read('primary');
  if (sessaoMongo) query.session(sessaoMongo);
  const doc = await query.lean();
  // Uma revisão encerrada ou inativa continua a substituir a anterior.
  return doc && doc.ativo !== false && (!doc.vigencia.fim || data < doc.vigencia.fim) ? doc : null;
}

function consultarRevisao(model, filtro, { data, versao }, select) {
  if (data) return revisaoNaData(model, filtro, data, { select });
  if (versao !== undefined) {
    return model.findOne({ ...filtro, versao }).select(select).read('primary').lean();
  }
  return ultimaRevisao(model, filtro, select);
}

async function detalharRevisao(model, filtro, query, select = '+auditoria') {
  for (let tentativa = 0; tentativa < 2; tentativa += 1) {
    const doc = await consultarRevisao(model, filtro, query, select);
    if (!doc) return null;
    const vigencia = await vigenciaEfetiva(model, filtro, doc);
    if (!query.data || (vigencia && (!vigencia.fim || query.data < vigencia.fim))) return { doc, vigencia };
    // A successor was inserted after the dated lookup. Resolve the same date again.
  }
  throw new ErroTiss(409, 'TISS_REVISAO_DESATUALIZADA', 'A versão da configuração mudou durante a consulta.');
}

async function proximaRevisao(model, filtro, { expectedRevision = 0, vigencia }, select) {
  const anterior = await ultimaRevisao(model, filtro, select);
  const versao = anterior?.versao ?? 0;
  if (versao !== expectedRevision || !Number.isSafeInteger(versao + 1)) {
    throw new ErroTiss(409, 'TISS_REVISAO_DESATUALIZADA', 'A versão da configuração mudou.');
  }
  if (anterior && vigencia.inicio < anterior.vigencia.inicio) {
    throw new ErroTiss(422, 'TISS_VIGENCIA_REVISAO', 'A nova vigência deve começar a partir do início da revisão atual.');
  }
  return { anterior, versao: versao + 1 };
}

async function exigirPaciente(clinicaId, pacienteId) {
  const paciente = await Patient.findOne({ clinicaId, _id: pacienteId }).select('_id').read('primary').lean();
  if (!paciente) throw new ErroTiss(404, 'TISS_PACIENTE_NAO_ENCONTRADO', 'Paciente não encontrado.');
}

function campoTussNaData(versao, data) {
  return {
    versao, tabela: '22', inicioVigencia: { $lte: data },
    $or: [{ fimVigencia: null }, { fimVigencia: { $gte: data } }]
  };
}

async function catalogoPublicado(versao) {
  await verificarIndicesUnicos(CatalogoTussTiss);
  const catalogo = await CatalogoTussTiss.findOne({ versao, tabela: '22' }).read('primary').lean();
  if (!catalogo) throw new ErroTiss(404, 'TISS_CATALOGO_NAO_ENCONTRADO', 'Versão do catálogo TUSS indisponível.');
  await verificarIndicesUnicos(TermoTussTiss);
  return catalogo;
}

async function consultarTermo(versao, data, codigo) {
  const catalogo = await catalogoPublicado(versao);
  const doc = await TermoTussTiss.findOne({ ...campoTussNaData(versao, data), codigo }).read('primary').lean();
  if (!doc) throw new ErroTiss(404, 'TISS_TERMO_NAO_VIGENTE', 'Termo TUSS indisponível na data solicitada.');
  return {
    versao, tabela: doc.tabela, codigo: doc.codigo, termo: doc.termo, inicioVigencia: doc.inicioVigencia,
    fimVigencia: doc.fimVigencia ?? null, fimImplantacao: doc.fimImplantacao ?? null,
    fonte: catalogo.fonte, sha256: catalogo.sha256
  };
}

async function consultarTermosTuss(versao, data, codigos) {
  await catalogoPublicado(versao);
  const filtro = { ...campoTussNaData(versao, data), codigo: { $in: [...codigos] } };
  return TermoTussTiss.find(filtro).select('codigo termo -_id').read('primary').lean();
}

async function consultarCodigosTuss(versao, data, codigos) {
  const termos = await consultarTermosTuss(versao, data, codigos);
  return termos.map(termo => termo.codigo);
}

async function validarTarifas({ regras, tarifas, catalogoTussVersao, vigencia }) {
  const codigos = new Set(tarifas.map(tarifa => tarifa.codigoTuss));
  const porProcedimento = regras.autorizacao === 'por_procedimento';
  if (codigos.size !== tarifas.length || tarifas.some(t => porProcedimento !== (typeof t.exigeAutorizacao === 'boolean'))) {
    throw new ErroTiss(422, 'TISS_TARIFAS_INVALIDAS', 'Confira códigos duplicados e a regra de autorização por procedimento.');
  }
  if (tarifas.length && !catalogoTussVersao) {
    throw new ErroTiss(422, 'TISS_CATALOGO_NECESSARIO', 'Informe a versão da tabela TUSS das tarifas.');
  }
  if (!tarifas.length) {
    if (catalogoTussVersao) await catalogoPublicado(catalogoTussVersao);
    return;
  }
  const termos = await consultarCodigosTuss(catalogoTussVersao, vigencia.inicio, codigos);
  if (termos.length !== codigos.size) {
    throw new ErroTiss(422, 'TISS_TARIFA_TERMO_NAO_VIGENTE', 'Há tarifas com código TUSS indisponível na data inicial.');
  }
}

function listarContratos(clinicaId, pagina) {
  return listar(ContratoTissVersao, { clinicaId }, pagina, doc => dadosContrato(doc, false),
    'codigo versao ativo operadoraId entidadeFaturadoraId unidadeExecutanteId vigencia createdAt +auditoria');
}

async function consultarContrato(clinicaId, codigo, query) {
  const revisao = await detalharRevisao(ContratoTissVersao, { clinicaId, codigo }, query);
  if (!revisao) throw new ErroTiss(404, 'TISS_CONTRATO_NAO_ENCONTRADO', 'Contrato não encontrado no recorte solicitado.');
  return { ...dadosContrato(revisao.doc, true), vigenciaEfetiva: revisao.vigencia };
}

async function exigirVinculoAtivo(clinicaId, operadoraId) {
  const vinculos = await ConvenioOperadora.find({ clinicaId, operadoraId }).select('convenioId').read('primary').lean();
  const ids = vinculos.map(item => item.convenioId);
  const convenio = ids.length && await Convenio.findOne({ clinicaId, _id: { $in: ids }, ativo: true })
    .select('_id').read('primary').lean();
  if (!convenio) {
    throw new ErroTiss(422, 'TISS_OPERADORA_SEM_VINCULO', 'Vincule esta operadora a um convênio ativo da clínica antes de cadastrar o contrato.');
  }
}

async function salvarContrato(contexto, entrada) {
  const { clinicaId } = contexto;
  const { requestId, expectedRevision, ...dados } = entrada;
  const operacao = expectedRevision === undefined ? 'criar_contrato' : 'revisar_contrato';
  const { criado, doc } = await registrar(ContratoTissVersao, contexto, operacao, entrada, async () => {
    const { anterior, versao } = await proximaRevisao(ContratoTissVersao, { clinicaId, codigo: dados.codigo }, entrada);
    if (anterior && String(anterior.operadoraId) !== dados.operadoraId) {
      throw new ErroTiss(422, 'TISS_OPERADORA_DO_CONTRATO', 'Use outro contrato para uma operadora diferente.');
    }
    await verificarIndicesUnicos(OperadoraTiss);
    const escopoOperadora = dados.ativo ? { _id: dados.operadoraId, ativa: true } : { _id: dados.operadoraId };
    const referencias = await Promise.all([
      OperadoraTiss.findOne(escopoOperadora).select('_id').read('primary').lean(),
      EntidadeFaturadoraTiss.findOne({ clinicaId, _id: dados.entidadeFaturadoraId }).select('_id').read('primary').lean(),
      UnidadeExecutanteTiss.findOne({ clinicaId, _id: dados.unidadeExecutanteId }).select('_id').read('primary').lean()
    ]);
    if (referencias.some(doc => !doc)) {
      throw new ErroTiss(404, 'TISS_REFERENCIA_INDISPONIVEL', 'Operadora, faturadora ou unidade indisponível.');
    }
    if (!anterior) await exigirVinculoAtivo(clinicaId, dados.operadoraId);
    await validarTarifas(dados);
    return { ...dados, versao };
  });
  return { criado, dados: dadosContrato(doc, true) };
}

function autorizacaoExigida(regras, tarifa) {
  return regras.autorizacao === 'sempre' || (regras.autorizacao === 'por_procedimento' && tarifa.exigeAutorizacao === true);
}

async function consultarTarifa(clinicaId, codigo, data, codigoTuss) {
  const doc = await revisaoNaData(ContratoTissVersao, { clinicaId, codigo }, data);
  const tarifa = doc?.tarifas?.find(item => item.codigoTuss === codigoTuss);
  if (!tarifa || !doc.regras) throw new ErroTiss(404, 'TISS_TARIFA_NAO_ENCONTRADA', 'Tarifa indisponível na data solicitada.');

  const termo = await consultarTermo(doc.catalogoTussVersao, data, codigoTuss);
  return {
    contrato: codigo, contratoVersao: doc.versao, codigoTuss, catalogoTussVersao: termo.versao,
    valorCentavos: tarifa.valorCentavos,
    exigeAutorizacao: autorizacaoExigida(doc.regras, tarifa)
  };
}

async function listarCoberturas(clinicaId, pacienteId, pagina) {
  await exigirPaciente(clinicaId, pacienteId);
  return listar(CoberturaPacienteTiss, { clinicaId, pacienteId }, pagina, dadosCobertura, '+auditoria +carteira');
}

async function contratoDaCobertura(clinicaId, cobertura, data) {
  const contrato = await revisaoNaData(ContratoTissVersao, { clinicaId, codigo: cobertura.codigoContrato }, data);
  if (!contrato || (cobertura.validadeCarteira && data > cobertura.validadeCarteira)) {
    throw new ErroTiss(404, 'TISS_COBERTURA_NAO_VIGENTE', 'Cobertura indisponível na data solicitada.');
  }
  return contrato;
}

async function resolverCoberturaVigente(clinicaId, pacienteId, codigo, data) {
  await exigirPaciente(clinicaId, pacienteId);
  const cobertura = await revisaoNaData(CoberturaPacienteTiss, { clinicaId, pacienteId, codigo }, data);
  if (!cobertura) throw new ErroTiss(404, 'TISS_COBERTURA_NAO_VIGENTE', 'Cobertura indisponível na data solicitada.');
  const contrato = await contratoDaCobertura(clinicaId, cobertura, data);
  return { cobertura, contrato };
}

async function consultarCobertura(clinicaId, pacienteId, codigo, query) {
  await exigirPaciente(clinicaId, pacienteId);
  const revisao = await detalharRevisao(CoberturaPacienteTiss, { clinicaId, pacienteId, codigo }, query, '+auditoria +carteira');
  if (!revisao) throw new ErroTiss(404, 'TISS_COBERTURA_NAO_ENCONTRADA', 'Cobertura não encontrada no recorte solicitado.');
  const { doc, vigencia } = revisao;
  if (query.data) await contratoDaCobertura(clinicaId, doc, query.data);
  return { ...dadosCobertura(doc), vigenciaEfetiva: vigencia, ...(query.identificacao === 'carteira' && { carteira: doc.carteira ?? null }) };
}

async function salvarCobertura(contexto, entrada) {
  const { clinicaId } = contexto;
  const { requestId, expectedRevision, ...dados } = entrada;
  const { pacienteId, codigo, codigoContrato } = dados;
  await exigirPaciente(clinicaId, pacienteId);
  const operacao = expectedRevision === undefined ? 'criar_cobertura' : 'revisar_cobertura';
  const { criado, doc } = await registrar(CoberturaPacienteTiss, contexto, operacao, entrada, async () => {
    const { anterior, versao } = await proximaRevisao(CoberturaPacienteTiss, { clinicaId, pacienteId, codigo }, entrada, '+carteira');
    if (anterior && anterior.codigoContrato !== codigoContrato) {
      throw new ErroTiss(422, 'TISS_CONTRATO_DA_COBERTURA', 'Use outra cobertura para um contrato diferente.');
    }
    const filtro = { clinicaId, codigo: codigoContrato };
    const contrato = dados.ativo
      ? await revisaoNaData(ContratoTissVersao, filtro, dados.vigencia.inicio)
      : await ultimaRevisao(ContratoTissVersao, filtro);
    if (!contrato) throw new ErroTiss(404, 'TISS_CONTRATO_NAO_ENCONTRADO', 'Contrato indisponível para a cobertura.');
    const validadeCarteira = dados.validadeCarteira === undefined ? anterior?.validadeCarteira : dados.validadeCarteira;
    if (dados.ativo && validadeCarteira && validadeCarteira < dados.vigencia.inicio) {
      throw new ErroTiss(422, 'TISS_CARTEIRA_EXPIRADA', 'A carteira deve estar válida no início da cobertura.');
    }
    return { ...dados, carteira: dados.carteira ?? anterior?.carteira, validadeCarteira, versao };
  });
  return { criado, dados: dadosCobertura(doc) };
}

module.exports = {
  listarCadastro, criarCadastro, listarContratos, consultarContrato, salvarContrato, consultarTarifa,
  listarCoberturas, consultarCobertura, salvarCobertura, consultarTermo, consultarCodigosTuss, consultarTermosTuss,
  resolverCoberturaVigente, revisaoNaData, autorizacaoExigida
};
