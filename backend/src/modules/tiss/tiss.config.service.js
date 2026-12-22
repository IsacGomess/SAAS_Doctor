const { createHash } = require('node:crypto');
const Patient = require('../patients/patient.model.js');
const Clinica = require('../clinics/clinic.model.js');
const User = require('../users/user.model.js');
const Convenio = require('../convenios/convenio.model.js');
const { AutorizacaoTiss } = require('./tiss.autorizacao.model.js');
const { EmissaoTiss } = require('./tiss.emissao.model.js');
const {
  OperadoraTiss, EntidadeFaturadoraTiss, UnidadeExecutanteTiss, ContratoTissVersao,
  CoberturaPacienteTiss, TermoTussTiss, ConvenioOperadora
} = require('./tiss.models.js');
const { ErroTiss, verificarIndicesUnicos } = require('./tiss.service.js');
const { gravarComGuarda, gravarRevisaoParaEmissao } = require('./tiss.emissao.guarda.js');
const { campoTussNaData, catalogoPublicado } = require('./tiss.busca-tuss.js');

const publicados = { rascunho: { $ne: true } };
const calendario = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Recife', year: 'numeric', month: '2-digit', day: '2-digit'
});

const cadastros = {
  entidade: { model: EntidadeFaturadoraTiss, extra: () => ({}) },
  unidade: { model: UnidadeExecutanteTiss, extra: doc => ({ cnes: doc.cnes ?? null }) }
};

async function registrar(model, { clinicaId, usuarioId }, operacao, entrada, preparar, verificar) {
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
      ? await gravarRevisaoParaEmissao(model, documento, verificar) : await model.create(documento);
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
  dados.codigo ??= requestId;
  const { criado, doc } = await registrar(model, contexto, 'criar_' + tipo, entrada, async () => dados);
  return { criado, dados: dadosCadastro(doc, extra) };
}

function vigenciaDTO({ inicio, fim }) {
  return { inicio, fim: fim ?? null };
}

function tarifaValida(tarifa, regras) {
  return tarifa.valorCentavos > 0 || (tarifa.valorCentavos === 0 && regras?.permitirValorZero === true);
}

function contratoApto(doc) {
  return Boolean(doc && !doc.rascunho && doc.ativo !== false && doc.regras && doc.catalogoTussVersao &&
    doc.tarifas?.some(tarifa => tarifaValida(tarifa, doc.regras)));
}

function estadoContrato(doc, vigencia, data = calendario.format(new Date())) {
  if (doc.rascunho) return 'rascunho';
  if (doc.ativo === false) return 'inativo';
  if (!vigencia || (vigencia.fim && vigencia.fim <= data)) return 'vencido';
  return vigencia.inicio > data ? 'futuro' : 'vigente';
}

function dadosContrato(doc, detalhar, vigencia = doc.vigencia) {
  const resumo = {
    ...metadados(doc), codigo: doc.codigo, nome: doc.nome ?? null, versao: doc.versao, ativo: doc.ativo !== false,
    rascunho: doc.rascunho === true, estado: estadoContrato(doc, vigencia), aptoParaFaturar: contratoApto(doc),
    operadoraId: String(doc.operadoraId), entidadeFaturadoraId: doc.entidadeFaturadoraId ? String(doc.entidadeFaturadoraId) : null,
    unidadeExecutanteId: doc.unidadeExecutanteId ? String(doc.unidadeExecutanteId) : null, vigenciaDeclarada: vigenciaDTO(doc.vigencia)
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
      exigirAssinaturaDigital: regra.exigirAssinaturaDigital,
      modeloFaturamento: regra.modeloFaturamento ?? {},
      credenciamentosExecutantes: (regra.credenciamentosExecutantes ?? []).map(item => ({
        profissionalId: String(item.profissionalId), codigoPrestador: item.codigoPrestador,
        codigoTuss: item.codigoTuss, grauPart: item.grauPart
      }))
    } : null,
    catalogoTussVersao: doc.catalogoTussVersao ?? null,
    tarifas: (doc.tarifas ?? []).map(({ codigoTuss, valorCentavos, exigeAutorizacao, honorarios, grauPart, exigeIndicacaoClinica, exigeDadosCirurgicos }) => ({
      codigoTuss, valorCentavos, exigeAutorizacao: exigeAutorizacao ?? null, honorarios, grauPart, exigeIndicacaoClinica, exigeDadosCirurgicos
    }))
  };
}

function dadosCobertura(doc) {
  return {
    ...metadados(doc), pacienteId: String(doc.pacienteId), codigo: doc.codigo ?? null, versao: doc.versao ?? null,
    convenioId: doc.convenioId ? String(doc.convenioId) : null, codigoContrato: doc.codigoContrato ?? null,
    ativo: doc.ativo !== false, vigenciaDeclarada: vigenciaDTO(doc.vigencia),
    validadeCarteira: doc.validadeCarteira ?? null,
    ...(doc.plano && { plano: doc.plano }),
    ...(doc.carteira?.length > 4 && { finalCarteira: doc.carteira.slice(-4) })
  };
}

function ultimaRevisao(model, filtro, select = '+auditoria') {
  return model.findOne(filtro).sort({ versao: -1 }).select(select).read('primary').lean();
}

async function vigenciaEfetiva(model, filtro, doc) {
  if (doc.ativo === false || doc.rascunho) return null;

  const contrato = model === ContratoTissVersao;
  const sucessora = await model.findOne({ ...filtro, ...(contrato && publicados), versao: { $gt: doc.versao } })
    .sort(contrato ? { 'vigencia.inicio': 1, versao: 1 } : { versao: 1 }).select('vigencia').read('primary').lean();
  const { inicio, fim } = doc.vigencia;
  const fimEfetivo = [fim, sucessora?.vigencia.inicio].filter(Boolean).sort()[0] ?? null;
  return fimEfetivo && fimEfetivo <= inicio ? null : { inicio, fim: fimEfetivo };
}

async function revisaoNaData(model, filtro, data, { sessaoMongo, select = '+auditoria' } = {}) {
  const contrato = model === ContratoTissVersao;
  const query = model.findOne({ ...filtro, ...(contrato && publicados), 'vigencia.inicio': { $lte: data } })
    .sort(contrato ? { versao: -1 } : { 'vigencia.inicio': -1, versao: -1 }).select(select).read('primary');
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
  if (model !== ContratoTissVersao && anterior && vigencia.inicio < anterior.vigencia.inicio) {
    throw new ErroTiss(422, 'TISS_VIGENCIA_REVISAO', 'A nova vigência deve começar a partir do início da revisão atual.');
  }
  return { anterior, versao: versao + 1 };
}

async function exigirPaciente(clinicaId, pacienteId) {
  const paciente = await Patient.findOne({ clinicaId, _id: pacienteId }).select('_id').read('primary').lean();
  if (!paciente) throw new ErroTiss(404, 'TISS_PACIENTE_NAO_ENCONTRADO', 'Paciente não encontrado.');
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

async function listarContratos(clinicaId, { operadoraId, ...pagina }) {
  const filtro = { clinicaId, ...(operadoraId && { operadoraId }) };
  return listar(ContratoTissVersao, filtro, pagina, doc => dadosContrato(doc, false),
    'codigo nome versao ativo rascunho operadoraId entidadeFaturadoraId unidadeExecutanteId vigencia createdAt catalogoTussVersao tarifas regras +auditoria');
}

async function consultarContrato(clinicaId, codigo, query) {
  const revisao = await detalharRevisao(ContratoTissVersao, { clinicaId, codigo }, query);
  if (!revisao) throw new ErroTiss(404, 'TISS_CONTRATO_NAO_ENCONTRADO', 'Contrato não encontrado no recorte solicitado.');
  const dados = dadosContrato(revisao.doc, true, revisao.vigencia);
  if (dados.catalogoTussVersao && dados.tarifas.length) {
    const termos = await TermoTussTiss.find({
      versao: dados.catalogoTussVersao, tabela: '22', codigo: { $in: dados.tarifas.map(item => item.codigoTuss) }
    }).select('codigo termo -_id').read('primary').lean();
    const nomes = new Map(termos.map(item => [item.codigo, item.termo]));
    dados.tarifas = dados.tarifas.map(item => ({ ...item, termo: nomes.get(item.codigoTuss) ?? null }));
  }
  return { ...dados, vigenciaEfetiva: revisao.vigencia };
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

async function protegerVigenciaContrato({ clinicaId, codigo, versao, vigencia, rascunho }, sessaoMongo) {
  if (rascunho || versao === 1) return;
  const ler = query => {
    query.read('primary');
    if (sessaoMongo) query.session(sessaoMongo);
    return query.lean();
  };
  const inicio = vigencia.inicio;
  const arquivo = await ler(EmissaoTiss.exists({ clinicaId, lotes: { $elemMatch: {
    codigoContrato: codigo, competencias: { $gte: inicio.slice(0, 7) }
  } } }));
  const anotacoes = arquivo ? [] : await ler(AutorizacaoTiss.find({
    clinicaId, codigoContrato: codigo, 'eventos.tipo': 'faturamento',
    'eventos.dataRealizacao': { $gte: inicio }
  }).select({ 'eventos.tipo': 1, 'eventos.sessaoId': 1, 'eventos.dataRealizacao': 1, _id: 0 })
    .schemaLevelProjections(false));
  const manual = anotacoes.some(({ eventos }) => {
    const faturadas = new Set(eventos.filter(evento => evento.tipo === 'faturamento').map(evento => String(evento.sessaoId)));
    return eventos.some(evento => evento.tipo === 'realizacao' && evento.dataRealizacao >= inicio && faturadas.has(String(evento.sessaoId)));
  });
  if (arquivo || manual) {
    throw new ErroTiss(409, 'TISS_VIGENCIA_FATURADA',
      'Esta vigência alcança faturamentos já registrados. Informe uma data posterior à competência faturada.');
  }
}

async function salvarContrato(contexto, entrada) {
  const { clinicaId } = contexto;
  const { requestId, expectedRevision, ...dados } = entrada;
  dados.codigo ??= requestId;
  dados.tarifas ??= [];
  const operacao = expectedRevision === undefined ? 'criar_contrato' : 'revisar_contrato';
  const { criado, doc } = await registrar(ContratoTissVersao, contexto, operacao, entrada, async () => {
    const { anterior, versao } = await proximaRevisao(ContratoTissVersao, { clinicaId, codigo: dados.codigo }, entrada);
    if (anterior && String(anterior.operadoraId) !== dados.operadoraId) {
      throw new ErroTiss(422, 'TISS_OPERADORA_DO_CONTRATO', 'Use outro contrato para uma operadora diferente.');
    }
    await verificarIndicesUnicos(OperadoraTiss);
    const escopoOperadora = dados.ativo && !dados.rascunho ? { _id: dados.operadoraId, ativa: true } : { _id: dados.operadoraId };
    const referencias = await Promise.all([
      OperadoraTiss.findOne(escopoOperadora).select('_id').read('primary').lean(),
      !dados.entidadeFaturadoraId || EntidadeFaturadoraTiss.findOne({ clinicaId, _id: dados.entidadeFaturadoraId }).select('_id').read('primary').lean(),
      !dados.unidadeExecutanteId || UnidadeExecutanteTiss.findOne({ clinicaId, _id: dados.unidadeExecutanteId }).select('_id').read('primary').lean()
    ]);
    if (referencias.some(doc => !doc)) {
      throw new ErroTiss(404, 'TISS_REFERENCIA_INDISPONIVEL', 'Operadora, faturadora ou unidade indisponível.');
    }
    if (!anterior || anterior.rascunho) await exigirVinculoAtivo(clinicaId, dados.operadoraId);
    if (dados.ativo && !dados.rascunho && !dados.tarifas.length) {
      throw new ErroTiss(422, 'TISS_TARIFAS_NECESSARIAS', 'Adicione ao menos uma tarifa válida ou salve o contrato como rascunho.');
    }
    if (dados.tarifas.some(tarifa => !tarifaValida(tarifa, dados.regras))) {
      throw new ErroTiss(422, 'TISS_TARIFAS_INVALIDAS', 'Informe valores positivos ou habilite a regra de tarifa zero.');
    }
    dados.nome ??= anterior?.nome;
    if (anterior) {
      const antigas = new Map((anterior.tarifas ?? []).map(item => [item.codigoTuss, item]));
      dados.tarifas = dados.tarifas.map(item => {
        const antiga = antigas.get(item.codigoTuss);
        return { ...item, ...Object.fromEntries(['honorarios', 'grauPart', 'exigeIndicacaoClinica', 'exigeDadosCirurgicos']
          .filter(campo => item[campo] === undefined && antiga?.[campo] !== undefined).map(campo => [campo, antiga[campo]])) };
      });
    }
    if (dados.regras.modeloFaturamento === undefined && anterior?.regras?.modeloFaturamento) {
      dados.regras = { ...dados.regras, modeloFaturamento: anterior.regras.modeloFaturamento };
    }
    const credenciamentos = dados.regras.credenciamentosExecutantes ?? anterior?.regras?.credenciamentosExecutantes;
    if (credenciamentos) dados.regras = { ...dados.regras, credenciamentosExecutantes: credenciamentos };
    if (credenciamentos?.length) {
      await exigirProfissionaisCredenciamento(clinicaId, credenciamentos);
      const codigos = new Set(dados.tarifas.map(item => item.codigoTuss));
      if (credenciamentos.some(item => item.codigoTuss && !codigos.has(item.codigoTuss))) {
        throw new ErroTiss(422, 'TISS_CREDENCIAMENTO_SEM_TARIFA', 'Associe a participação a um procedimento deste contrato.');
      }
    }
    if (dados.tarifas.length && !dados.catalogoTussVersao) {
      const catalogo = await catalogoPublicado(undefined, dados.vigencia.inicio);
      dados.catalogoTussVersao = catalogo.versao;
    }
    await validarTarifas(dados);
    return { ...dados, versao };
  }, protegerVigenciaContrato);
  return { criado, dados: dadosContrato(doc, true) };
}

function autorizacaoExigida(regras, tarifa) {
  return regras.autorizacao === 'sempre' || (regras.autorizacao === 'por_procedimento' && tarifa.exigeAutorizacao === true);
}

async function consultarTarifa(clinicaId, codigo, data, codigoTuss, { incluirTermo = false } = {}) {
  const doc = await revisaoNaData(ContratoTissVersao, { clinicaId, codigo }, data);
  const tarifa = doc?.tarifas?.find(item => item.codigoTuss === codigoTuss);
  if (!tarifa || !doc.regras || !tarifaValida(tarifa, doc.regras)) {
    throw new ErroTiss(404, 'TISS_TARIFA_NAO_ENCONTRADA', 'Configure uma tarifa válida para o procedimento e a data do atendimento.');
  }

  const termo = await consultarTermo(doc.catalogoTussVersao, data, codigoTuss);
  return {
    contrato: codigo, contratoVersao: doc.versao, codigoTuss, catalogoTussVersao: termo.versao,
    ...(incluirTermo && { termo: termo.termo }),
    valorCentavos: tarifa.valorCentavos,
    exigeAutorizacao: autorizacaoExigida(doc.regras, tarifa)
  };
}

async function listarCoberturas(clinicaId, pacienteId, pagina) {
  await exigirPaciente(clinicaId, pacienteId);
  return listar(CoberturaPacienteTiss, { clinicaId, pacienteId }, pagina, dadosCobertura, '+auditoria +carteira');
}

async function consultarModeloGlobal(clinicaId, um = lerUm) {
  const clinica = await um(Clinica, { _id: clinicaId }, 'tissModeloFaturamento');
  return clinica?.tissModeloFaturamento ?? {};
}

// A função administrativa não impede o atendimento pela agenda.
const filtroExecutantes = clinicaId => ({ clinicaId, isActive: true, role: { $ne: 'recepcionista' } });

async function listarProfissionaisCredenciamento(clinicaId) {
  const profissionais = await User.find(filtroExecutantes(clinicaId))
    .select('name').sort('name _id').read('primary').lean();
  return profissionais.map(({ _id, name }) => ({ id: String(_id), nome: name }));
}

async function exigirProfissionaisCredenciamento(clinicaId, credenciamentos, sessao) {
  const ids = [...new Set(credenciamentos.map(item => String(item.profissionalId)))];
  if (!ids.length) return;
  const consulta = User.find({ _id: { $in: ids }, ...filtroExecutantes(clinicaId) }).select('_id').read('primary');
  if (sessao) consulta.session(sessao);
  if ((await consulta.lean()).length !== ids.length) {
    throw new ErroTiss(404, 'TISS_PROFISSIONAL_INDISPONIVEL', 'Selecione um profissional ativo da clínica que possa atender pela agenda.');
  }
}

async function listarCredenciamentosConvenio(clinicaId, convenioId) {
  const vinculo = await lerUm(ConvenioOperadora, { clinicaId, convenioId }, 'credenciamentosExecutantes');
  if (!vinculo) throw convenioIndisponivel();
  return vinculo.credenciamentosExecutantes ?? [];
}

async function salvarCredenciamentosConvenio(clinicaId, convenioId, credenciamentos) {
  return gravarComGuarda(clinicaId, async sessao => {
    await exigirProfissionaisCredenciamento(clinicaId, credenciamentos, sessao);
    const atualizado = await ConvenioOperadora.findOneAndUpdate({ clinicaId, convenioId },
      { $set: { credenciamentosExecutantes: credenciamentos } },
      { runValidators: true, returnDocument: 'after', session: sessao }).select('credenciamentosExecutantes').lean();
    if (!atualizado) throw convenioIndisponivel();
    return atualizado.credenciamentosExecutantes;
  });
}

function convenioIndisponivel() {
  return new ErroTiss(404, 'TISS_CONVENIO_INDISPONIVEL', 'Convênio vinculado indisponível nesta clínica.');
}

async function salvarModeloFaturamento(clinicaId, { convenioId, valores }) {
  const modelo = convenioId ? ConvenioOperadora : Clinica;
  const filtro = convenioId ? { clinicaId, convenioId } : { _id: clinicaId };
  const campo = convenioId ? 'modeloFaturamento' : 'tissModeloFaturamento';
  const alteracao = Object.keys(valores).length ? { $set: { [campo]: valores } } : { $unset: { [campo]: 1 } };
  return gravarComGuarda(clinicaId, async sessao => {
    const atualizado = await modelo.findOneAndUpdate(filtro, alteracao, {
      runValidators: true, returnDocument: 'after', session: sessao
    }).select(campo).lean();
    if (!atualizado) throw new ErroTiss(404, 'TISS_MODELO_ESCOPO_INDISPONIVEL', 'Clínica ou convênio vinculado indisponível.');
    return atualizado[campo] ?? {};
  });
}

function lerUm(modelo, filtro, campos) {
  return modelo.findOne(filtro).select(campos).read('primary').lean();
}

async function vinculoAtivoDoConvenio(clinicaId, convenioId, um = lerUm) {
  const convenio = await um(Convenio, { clinicaId, _id: convenioId, ativo: true }, '_id');
  if (!convenio) return null;
  const vinculo = await um(ConvenioOperadora, { clinicaId, convenioId }, 'operadoraId modeloFaturamento credenciamentosExecutantes');
  if (!vinculo) return null;
  const operadora = await um(OperadoraTiss, { _id: vinculo.operadoraId, ativa: true }, '_id');
  return operadora ? { ...vinculo, operadoraId: operadora._id } : null;
}

async function operadoraDoConvenio(clinicaId, convenioId, um = lerUm) {
  return (await vinculoAtivoDoConvenio(clinicaId, convenioId, um))?.operadoraId ?? null;
}

async function contratosDisponiveis(clinicaId, operadoraId, data) {
  const revisoes = await ContratoTissVersao.find({ clinicaId, operadoraId, ...publicados, 'vigencia.inicio': { $lte: data } })
    .sort({ versao: -1 }).select('codigo nome versao vigencia ativo operadoraId codigoPrestador regras tarifas catalogoTussVersao')
    .read('primary').lean();
  const porCodigo = new Map();
  for (const revisao of revisoes) if (!porCodigo.has(revisao.codigo)) porCodigo.set(revisao.codigo, revisao);
  const aptos = [...porCodigo.values()].filter(doc => contratoApto(doc) && (!doc.vigencia.fim || data < doc.vigencia.fim));
  const porEdicao = new Map();
  for (const doc of aptos) {
    const termos = porEdicao.get(doc.catalogoTussVersao) ?? new Set();
    for (const tarifa of doc.tarifas) if (tarifaValida(tarifa, doc.regras)) termos.add(tarifa.codigoTuss);
    porEdicao.set(doc.catalogoTussVersao, termos);
  }
  const vigentes = new Map(await Promise.all([...porEdicao].map(async ([versao, codigos]) => {
    try { return [versao, new Set(await consultarCodigosTuss(versao, data, codigos))]; }
    catch (erro) {
      if (!(erro instanceof ErroTiss) || ![404, 503].includes(erro.status)) throw erro;
      return [versao, new Set()];
    }
  })));
  return aptos.filter(doc => doc.tarifas.some(tarifa =>
    tarifaValida(tarifa, doc.regras) && vigentes.get(doc.catalogoTussVersao).has(tarifa.codigoTuss)));
}

async function listarContratosElegiveis(clinicaId, { convenioId, data }) {
  const operadoraId = await operadoraDoConvenio(clinicaId, convenioId);
  const contratos = operadoraId ? await contratosDisponiveis(clinicaId, operadoraId, data) : [];
  return contratos.map(doc => ({ codigo: doc.codigo, nome: doc.nome ?? null }));
}

function validarCarteiraNaData(cobertura, data) {
  if (cobertura.validadeCarteira && data > cobertura.validadeCarteira) {
    throw new ErroTiss(404, 'TISS_COBERTURA_NAO_VIGENTE', 'A carteirinha está vencida na data do atendimento.');
  }
}

async function resolverCoberturaVigente(clinicaId, pacienteId, codigo, data, codigoEsperado, seletor) {
  await exigirPaciente(clinicaId, pacienteId);
  const cobertura = await revisaoNaData(CoberturaPacienteTiss, { clinicaId, pacienteId, codigo }, data, { select: seletor });
  if (!cobertura) throw new ErroTiss(404, 'TISS_COBERTURA_NAO_VIGENTE', 'Cobertura indisponível na data solicitada.');
  validarCarteiraNaData(cobertura, data);
  if (codigoEsperado && cobertura.codigoContrato && cobertura.codigoContrato !== codigoEsperado) {
    throw new ErroTiss(422, 'TISS_AUTORIZACAO_CONTRATO_DIVERGENTE', 'O contrato deve corresponder à cobertura selecionada.');
  }
  const operadoraId = cobertura.convenioId && await operadoraDoConvenio(clinicaId, cobertura.convenioId);
  if (cobertura.convenioId && !operadoraId) {
    throw new ErroTiss(404, 'TISS_CONTRATO_PENDENTE', 'Vincule o convênio ativo a uma operadora ANS para planejar o atendimento.');
  }
  const codigoContrato = cobertura.codigoContrato ?? codigoEsperado;
  let contrato;
  if (codigoContrato) {
    contrato = await revisaoNaData(ContratoTissVersao, { clinicaId, codigo: codigoContrato }, data);
    if (operadoraId && String(operadoraId) !== String(contrato?.operadoraId)) contrato = null;
  } else {
    const disponiveis = await contratosDisponiveis(clinicaId, operadoraId, data);
    if (disponiveis.length > 1) {
      throw new ErroTiss(404, 'TISS_CONTRATO_AMBIGUO', 'Revise a cobertura e selecione um dos contratos vigentes do convênio.');
    }
    [contrato] = disponiveis;
  }
  if (!contratoApto(contrato)) {
    throw new ErroTiss(404, 'TISS_CONTRATO_PENDENTE', 'Publique um contrato com tarifas válidas para este convênio e data.');
  }
  return { cobertura, contrato };
}

async function consultarCobertura(clinicaId, pacienteId, codigo, query) {
  await exigirPaciente(clinicaId, pacienteId);
  const revisao = await detalharRevisao(CoberturaPacienteTiss, { clinicaId, pacienteId, codigo }, query, '+auditoria +carteira');
  if (!revisao) throw new ErroTiss(404, 'TISS_COBERTURA_NAO_ENCONTRADA', 'Cobertura não encontrada no recorte solicitado.');
  const { doc, vigencia } = revisao;
  if (query.data) validarCarteiraNaData(doc, query.data);
  return { ...dadosCobertura(doc), vigenciaEfetiva: vigencia, ...(query.identificacao === 'carteira' && { carteira: doc.carteira ?? null }) };
}

async function salvarCobertura(contexto, entrada) {
  const { clinicaId } = contexto;
  const { requestId, expectedRevision, ...dados } = entrada;
  dados.codigo ??= requestId;
  const { pacienteId, codigo } = dados;
  await exigirPaciente(clinicaId, pacienteId);
  const operacao = expectedRevision === undefined ? 'criar_cobertura' : 'revisar_cobertura';
  const { criado, doc } = await registrar(CoberturaPacienteTiss, contexto, operacao, entrada, async () => {
    const { anterior, versao } = await proximaRevisao(CoberturaPacienteTiss, { clinicaId, pacienteId, codigo }, entrada, '+carteira');
    const convenioId = dados.convenioId ?? anterior?.convenioId;
    let codigoContrato = dados.codigoContrato ?? anterior?.codigoContrato;
    if (!convenioId && !codigoContrato) {
      throw new ErroTiss(422, 'TISS_CONVENIO_NECESSARIO', 'Selecione o convênio da carteirinha.');
    }
    if (anterior?.codigoContrato && anterior.codigoContrato !== codigoContrato) {
      throw new ErroTiss(422, 'TISS_CONTRATO_DA_COBERTURA', 'Use outra cobertura para um contrato diferente.');
    }
    if (anterior?.convenioId && String(anterior.convenioId) !== String(convenioId)) {
      throw new ErroTiss(422, 'TISS_CONVENIO_DA_COBERTURA', 'Use outra cobertura para um convênio diferente.');
    }
    let vinculo;
    if (convenioId) {
      const convenio = await lerUm(Convenio, { clinicaId, _id: convenioId }, 'ativo');
      if (!convenio || (!anterior && convenio.ativo === false)) {
        throw new ErroTiss(404, 'TISS_CONVENIO_NAO_ENCONTRADO', 'Selecione um convênio ativo desta clínica.');
      }
      vinculo = await lerUm(ConvenioOperadora, { clinicaId, convenioId }, 'operadoraId');
    }
    if (codigoContrato) {
      const contrato = await ultimaRevisao(ContratoTissVersao, { clinicaId, codigo: codigoContrato });
      if (!contrato || (convenioId && String(vinculo?.operadoraId) !== String(contrato.operadoraId))) {
        throw new ErroTiss(404, 'TISS_CONTRATO_NAO_ENCONTRADO', 'Selecione um contrato deste convênio na sua clínica.');
      }
    } else if (vinculo && dados.ativo && await lerUm(OperadoraTiss, { _id: vinculo.operadoraId, ativa: true }, '_id')) {
      const disponiveis = await contratosDisponiveis(clinicaId, vinculo.operadoraId, dados.vigencia.inicio);
      if (disponiveis.length === 1) codigoContrato = disponiveis[0].codigo;
    }
    const validadeCarteira = dados.validadeCarteira === undefined ? anterior?.validadeCarteira : dados.validadeCarteira;
    if (dados.ativo && validadeCarteira && validadeCarteira < dados.vigencia.inicio) {
      throw new ErroTiss(422, 'TISS_CARTEIRA_EXPIRADA', 'A carteira deve estar válida no início da cobertura.');
    }
    return { ...dados, plano: dados.plano === undefined ? anterior?.plano : dados.plano, convenioId, codigoContrato, carteira: dados.carteira ?? anterior?.carteira, validadeCarteira, versao };
  });
  return { criado, dados: dadosCobertura(doc) };
}

module.exports = {
  consultarModeloGlobal, salvarModeloFaturamento, vinculoAtivoDoConvenio, listarProfissionaisCredenciamento,
  listarCredenciamentosConvenio, salvarCredenciamentosConvenio,
  listarCadastro, criarCadastro, listarContratos, consultarContrato, salvarContrato, consultarTarifa,
  listarCoberturas, consultarCobertura, salvarCobertura, consultarTermo, consultarCodigosTuss, consultarTermosTuss,
  resolverCoberturaVigente, revisaoNaData, autorizacaoExigida, operadoraDoConvenio, listarContratosElegiveis, tarifaValida
};
