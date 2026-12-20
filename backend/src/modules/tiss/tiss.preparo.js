const Patient = require('../patients/patient.model.js');
const User = require('../users/user.model.js');
const { credencial, camposProfissional, prepararEquipe } = require('./tiss.equipe.js');
const { ErroExecucao, obterExecucaoConvenio } = require('../patients/execucao.service.js');
const { AutorizacaoTiss } = require('./tiss.autorizacao.model.js');
const { conselhosExternos, ufsExternas, cboVigente } = require('./tiss.solicitantes.js');
const { estadoDasSessoes, lerSenhaAutorizacao, dadosSolicitanteDaAutorizacao } = require('./tiss.autorizacao.service.js');
const {
  CoberturaPacienteTiss, ContratoTissVersao, OperadoraTiss, EntidadeFaturadoraTiss, UnidadeExecutanteTiss,
  CatalogoTussTiss, TermoTussTiss
} = require('./tiss.models.js');
const { revisaoNaData, autorizacaoExigida, vinculoAtivoDoConvenio, tarifaValida, consultarModeloGlobal } = require('./tiss.config.service.js');
const { completarPeloModelo } = require('./tiss.modelo-faturamento.js');
const { impressao } = require('./tiss.arquivo.js');
const { PADROES, CENTAVOS_MAX } = require('./tiss.xml.js');
const { lerCbosOficiais } = require('./tiss.xsd.js');

const relogio = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Recife', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});
const tiposComIndicacao = new Set(['02', '03', '08', '09', '10']);
const MAX_SESSOES_EMISSAO = 300;

function dataHoraEmissao(agora) {
  const partes = Object.fromEntries(relogio.formatToParts(agora).map(({ type, value }) => [type, value]));
  return { data: [partes.year, partes.month, partes.day].join('-'), hora: [partes.hour, partes.minute, partes.second].join(':') };
}

function cacheDeLeituras(sessaoMongo) {
  const cache = new Map();
  function guardar(chave, executar) {
    const referencia = JSON.stringify(chave);
    if (!cache.has(referencia)) cache.set(referencia, Promise.resolve().then(executar));
    return cache.get(referencia);
  }
  function um(modelo, filtro, campos) {
    return guardar([modelo.modelName, filtro, campos], () => {
      const consulta = modelo.findOne(filtro).select(campos).read('primary');
      if (sessaoMongo) consulta.session(sessaoMongo);
      return consulta.lean();
    });
  }
  function vigente(modelo, filtro, data, select) {
    return guardar([modelo.modelName, filtro, data], () => revisaoNaData(modelo, filtro, data, { sessaoMongo, select }));
  }
  return { guardar, um, vigente };
}

function validarComplementos(dados, doc, pendencia) {
  for (const campo of ['atendimentoRN', 'caraterAtendimento', 'tipoAtendimento', 'indicacaoAcidente',
    'regimeAtendimento', 'cboSolicitante']) {
    if (!dados[campo]) pendencia('TISS_CAMPO_NECESSARIO', campo);
  }
  if (!doc.dispensada && !dados.dataSolicitacao) pendencia('TISS_CAMPO_NECESSARIO', 'dataSolicitacao');
  if (tiposComIndicacao.has(dados.tipoAtendimento) && !dados.indicacaoClinica) {
    pendencia('TISS_CAMPO_NECESSARIO', 'indicacaoClinica');
  }
  if (dados.tipoAtendimento === '04' && !dados.tipoConsulta) pendencia('TISS_CAMPO_NECESSARIO', 'tipoConsulta');
  if (dados.tipoAtendimento !== '04' && dados.tipoConsulta) pendencia('TISS_CAMPO_INCOMPATIVEL', 'tipoConsulta');
  if (!dados.solicitanteDoContrato) {
    if (!dados.codigoPrestadorSolicitante) pendencia('TISS_CAMPO_NECESSARIO', 'codigoPrestadorSolicitante');
    if (!dados.nomeContratadoSolicitante) pendencia('TISS_CAMPO_NECESSARIO', 'nomeContratadoSolicitante');
  }
  if (dados.solicitanteDoContrato && (dados.codigoPrestadorSolicitante || dados.nomeContratadoSolicitante)) {
    pendencia('TISS_CAMPO_INCOMPATIVEL', 'solicitanteDoContrato');
  }
}

async function prepararItem({ doc, sessao, dadosOrigem, complemento, clinicaId, dia, ler, sessaoMongo,
  pendencia, validarGuia, informarModelo, informarEquipe }) {
  const { codigoTuss, dataRealizacao } = sessao;
  const filtro = { clinicaId, pacienteId: doc.pacienteId, codigo: doc.codigoCobertura };
  const cobertura = await ler.vigente(CoberturaPacienteTiss, filtro, dataRealizacao, '+carteira');
  if (!cobertura || (cobertura.codigoContrato && cobertura.codigoContrato !== doc.codigoContrato) ||
      (cobertura.validadeCarteira && dataRealizacao > cobertura.validadeCarteira)) {
    return pendencia('TISS_COBERTURA_NAO_VIGENTE', 'cobertura');
  }
  if (!cobertura.carteira) return pendencia('TISS_CAMPO_NECESSARIO', 'carteira');
  const vinculo = cobertura.convenioId ? await vinculoAtivoDoConvenio(clinicaId, cobertura.convenioId, ler.um) : null;
  if (cobertura.convenioId ? String(vinculo?.operadoraId) !== String(doc.operadoraId) : !cobertura.codigoContrato) {
    return pendencia('TISS_COBERTURA_NAO_VIGENTE', 'cobertura');
  }
  const contrato = await ler.vigente(ContratoTissVersao, { clinicaId, codigo: doc.codigoContrato }, dataRealizacao);
  if (!contrato?.regras || String(contrato.operadoraId) !== String(doc.operadoraId) || contrato.codigoPrestador !== doc.codigoPrestador) {
    return pendencia('TISS_CONTRATO_NAO_VIGENTE', 'contrato');
  }
  const { comunicacao, regras, catalogoTussVersao } = contrato;
  const tarifa = contrato.tarifas?.find(item => item.codigoTuss === codigoTuss);
  const { camposDoModelo, dados } = await completarPeloModelo(dadosOrigem, regras, vinculo?.modeloFaturamento,
    () => consultarModeloGlobal(clinicaId, ler.um), Boolean(tarifa?.honorarios || complemento?.equipe?.length),
    Boolean(doc.solicitanteId && !doc.solicitanteExternoId && !doc.contratadoSolicitante));
  if (Object.keys(camposDoModelo).length) informarModelo(sessao.id, camposDoModelo);
  validarComplementos(dados, doc, validarGuia);
  if (!Object.hasOwn(PADROES, comunicacao)) return pendencia('TISS_VERSAO_XML_INDISPONIVEL', 'comunicacao');
  if (regras.exigirAssinaturaDigital) return pendencia('TISS_ASSINATURA_DIGITAL_NECESSARIA', 'contrato');
  if (dataRealizacao > dia || dataRealizacao < doc.vigencia.inicio || (doc.vigencia.fim && dataRealizacao > doc.vigencia.fim)) {
    return pendencia('TISS_SESSAO_FORA_DA_VIGENCIA', 'dataRealizacao');
  }
  if (dados.dataSolicitacao > dataRealizacao) return pendencia('TISS_DATA_SOLICITACAO_POSTERIOR', 'dataSolicitacao');
  if (dados.validadeSenha && dados.validadeSenha < dataRealizacao) return pendencia('TISS_SENHA_FORA_DA_VALIDADE', 'validadeSenha');
  if (regras.prazoEnvioDias && (Date.parse(dia) - Date.parse(dataRealizacao)) / 86_400_000 > regras.prazoEnvioDias) {
    return pendencia('TISS_PRAZO_CONTRATUAL_EXCEDIDO', 'dataRealizacao');
  }
  if (!sessao.comprovacao && (regras.exigirComprovacao || sessao.origem === 'manual')) {
    return pendencia('TISS_COMPROVACAO_NECESSARIA', 'comprovacao');
  }
  if ((regras.separarSeriados || regras.exigirSeriadoCompleto) && typeof dados.seriado !== 'boolean') {
    return pendencia('TISS_CAMPO_NECESSARIO', 'seriado');
  }

  if (!tarifa || !tarifaValida(tarifa, regras)) return pendencia('TISS_TARIFA_INDISPONIVEL', 'tarifa');
  if (tarifa.exigeIndicacaoClinica && !dados.indicacaoClinica) validarGuia('TISS_CAMPO_NECESSARIO', 'indicacaoClinica');
  if (doc.dispensada && autorizacaoExigida(regras, tarifa)) {
    return pendencia('TISS_AUTORIZACAO_NECESSARIA', 'contrato');
  }
  if (!catalogoTussVersao) return pendencia('TISS_CATALOGO_NECESSARIO', 'catalogo');
  const catalogo = await ler.um(CatalogoTussTiss, { versao: catalogoTussVersao, tabela: '22' }, 'sha256');
  const termo = catalogo && await ler.um(TermoTussTiss, {
    versao: catalogoTussVersao, tabela: '22', codigo: codigoTuss, inicioVigencia: { $lte: dataRealizacao },
    $or: [{ fimVigencia: null }, { fimVigencia: { $gte: dataRealizacao } }]
  }, 'termo');
  if (!termo?.termo || termo.termo.length > 150) return pendencia('TISS_TERMO_INDISPONIVEL', 'codigoTuss');

  const origem = sessao.realizacao.origemAssistencial;
  let credencialExecutante;
  if (origem) {
    let execucao;
    try {
      const origemId = origem.execucaoId ?? origem.evolucaoId;
      execucao = await ler.guardar(['execucao', origemId], () => obterExecucaoConvenio(clinicaId, origemId, sessaoMongo));
    } catch (erro) {
      if (!(erro instanceof ErroExecucao)) throw erro;
      return pendencia('TISS_EXECUCAO_ORIGEM_INATIVA', 'origem');
    }
    const item = execucao.itens.find(item => item.id === origem.itemId);
    const mesmaConfirmacao = origem.execucaoId
      ? execucao.confirmadaEm?.getTime() === new Date(origem.confirmadaEm).getTime() &&
        execucao.confirmadaPor === origem.confirmadaPor && execucao.executanteId === origem.executanteId &&
        execucao.agendamentoId === origem.agendamentoId && item?.horaInicial === origem.horaInicial && item?.horaFinal === origem.horaFinal
      : execucao.assinadaEm?.getTime() === new Date(origem.assinadaEm).getTime();
    if (!item || execucao.pacienteId !== String(doc.pacienteId) || execucao.dataRealizacao !== dataRealizacao ||
      item.codigoTuss !== codigoTuss || !mesmaConfirmacao) {
      return pendencia('TISS_EXECUCAO_ORIGEM_INATIVA', 'origem');
    }
    credencialExecutante = execucao.credencialExecutante;
  }
  if (origem && (complemento?.horaInicial || complemento?.horaFinal)) {
    return pendencia('TISS_HORARIO_FONTE_ASSISTENCIAL', 'horarios');
  }
  const horaInicial = origem?.horaInicial ?? complemento?.horaInicial;
  const horaFinal = origem?.horaFinal ?? complemento?.horaFinal;
  if (dados.caraterAtendimento === '2' && (!horaInicial || !horaFinal)) {
    return pendencia('TISS_HORARIOS_NECESSARIOS', 'horarios');
  }
  if (dados.tipoAtendimento === '02' || tarifa.exigeDadosCirurgicos) {
    if (!complemento?.viaAcesso) pendencia('TISS_DADOS_CIRURGICOS_NECESSARIOS', 'viaAcesso');
    if (!complemento?.tecnicaUtilizada) pendencia('TISS_DADOS_CIRURGICOS_NECESSARIOS', 'tecnicaUtilizada');
    if (!complemento?.viaAcesso || !complemento?.tecnicaUtilizada) return null;
  }
  const cbos = await ler.guardar(['cbo', comunicacao], () => lerCbosOficiais(comunicacao));
  if (cbos && dados.cboSolicitante && !cbos.has(dados.cboSolicitante)) {
    return pendencia('TISS_CBO_INCOMPATIVEL', 'cboSolicitante');
  }
  const equipe = await prepararEquipe({ dataRealizacao, origem, snapshot: credencialExecutante, complemento, tarifa,
    identificacaoExecutante: dados.identificacaoExecutante,
    credenciamentos: regras.credenciamentosExecutantes, credenciamentosConvenio: vinculo?.credenciamentosExecutantes, cbos,
    buscarProfissional: profissionalId => ler.um(User, { _id: profissionalId, clinicaId }, camposProfissional),
    informar: executante => informarEquipe(sessao.id, executante),
    pendencia: (code, campo, profissionalId, profissionalNome) => profissionalId
      ? validarGuia(code, campo, { profissionalId, profissionalNome, ...(campo === 'grauPart' && { codigoTuss }),
        ...(cobertura.convenioId && ['cpfExecutante', 'codigoPrestadorExecutante'].includes(campo) &&
          { convenioId: String(cobertura.convenioId) }) })
      : pendencia(code, campo)
  });
  if (!equipe) return null;

  const operadora = await ler.um(OperadoraTiss, { _id: contrato.operadoraId, ativa: true }, 'registroAns');
  const entidade = await ler.um(EntidadeFaturadoraTiss, { _id: contrato.entidadeFaturadoraId, clinicaId }, 'nome');
  const unidade = await ler.um(UnidadeExecutanteTiss, { _id: contrato.unidadeExecutanteId, clinicaId }, 'nome cnes');
  if (!operadora || !entidade || !unidade?.cnes) return pendencia('TISS_PERFIL_PRESTADOR_INCOMPLETO', 'estabelecimento');
  const perfil = {
    registroAns: operadora.registroAns, codigoPrestador: contrato.codigoPrestador,
    entidadeId: String(entidade._id), entidadeNome: entidade.nome, unidadeId: String(unidade._id), cnes: unidade.cnes,
    codigoContrato: contrato.codigo, contratoVersao: contrato.versao, comunicacao,
    formatoRemessa: contrato.formatoRemessa, limiteGuias: contrato.limiteGuias, limiteArquivoBytes: regras.limiteArquivoBytes ?? null,
    agruparPorCompetencia: regras.agruparPorCompetencia, separarSeriados: regras.separarSeriados,
    guiaUnica: regras.guiaUnicaPorAutorizacao === true || (dados.seriado === true && regras.exigirSeriadoCompleto === true),
    catalogoTussVersao, catalogoSha256: catalogo.sha256
  };
  return {
    perfil, dados, camposDoModelo, cobertura: { versao: cobertura.versao, carteira: cobertura.carteira },
    item: {
      sessaoId: sessao.id, dataRealizacao, codigoTuss, descricao: termo.termo, quantidade: 1, valorCentavos: tarifa.valorCentavos,
      referenciaRealizacao: sessao.realizacao.referencia, comprovacao: sessao.comprovacao?.referencia ?? null,
      origem, horaInicial, horaFinal, viaAcesso: complemento?.viaAcesso, tecnicaUtilizada: complemento?.tecnicaUtilizada, equipe
    }
  };
}

async function prepararAutorizacao({ doc, entrada, estado, emitidas, sessoesIds, clinicaId, dia, ler, sessaoMongo,
  pendencia, informarModelo, informarOrigem, informarEquipe }) {
  const documentados = Object.fromEntries(Object.entries(doc.solicitacaoOriginal ?? {}).filter(([, valor]) => valor?.trim()));
  const dados = { ...entrada.dados, ...documentados };
  const paciente = await ler.um(Patient, { _id: doc.pacienteId, clinicaId }, 'name');
  const externo = Boolean(doc.solicitanteExternoId);
  const cadastro = await dadosSolicitanteDaAutorizacao(clinicaId, doc, ler.um);
  const contratado = doc.contratadoSolicitante;
  if (externo || contratado) {
    if (contratado?.proprio) {
      dados.solicitanteDoContrato = true;
      delete dados.codigoPrestadorSolicitante;
      delete dados.nomeContratadoSolicitante;
    } else {
      if (contratado?.codigo || contratado?.nome || contratado?.codigoNaoInformado) dados.solicitanteDoContrato = false;
      dados.codigoPrestadorSolicitante = contratado?.codigo ??
        (contratado?.codigoNaoInformado ? '99999999999999' : dados.codigoPrestadorSolicitante);
      dados.nomeContratadoSolicitante = contratado?.nome ?? dados.nomeContratadoSolicitante;
    }
    if (dados.codigoPrestadorSolicitante === '99999999999999' && !contratado?.codigoNaoInformado) {
      pendencia('TISS_CAMPO_INCOMPATIVEL', 'codigoPrestadorSolicitante');
    }
  }
  if (externo) {
    dados.cboSolicitante = cadastro.cbo ?? (doc.motivoCboDesconhecido ? '999999' : undefined);
    for (const [campo, valido] of [
      ['nomeSolicitante', cadastro.nome], ['conselhoSolicitante', Object.hasOwn(conselhosExternos, cadastro.conselho) && (cadastro.conselho !== 'OUTROS' || cadastro.nomeConselhoOutro)],
      ['registroSolicitante', cadastro.registro], ['ufSolicitante', Object.hasOwn(ufsExternas, cadastro.uf)]
    ]) {
      if (!valido) pendencia('TISS_SOLICITANTE_EXTERNO_INCOMPLETO', campo);
    }
  } else {
    dados.cboSolicitante = cadastro.cbo ?? dados.cboSolicitante;
  }
  if (dados.cboSolicitante === '999999' && !(externo && !cadastro.cbo && doc.motivoCboDesconhecido)) {
    pendencia('TISS_CBO_INCOMPATIVEL', 'cboSolicitante');
  }
  if (dados.cboSolicitante && dados.dataSolicitacao && !cboVigente(dados.cboSolicitante, dados.dataSolicitacao)) {
    pendencia('TISS_CBO_INCOMPATIVEL', 'cboSolicitante');
  }
  if (contratado?.proprio || contratado?.nome || contratado?.codigo || contratado?.codigoNaoInformado) {
    documentados.solicitanteDoContrato = dados.solicitanteDoContrato;
    if (contratado.nome) documentados.nomeContratadoSolicitante = contratado.nome;
    if (contratado.codigo || contratado.codigoNaoInformado) documentados.codigoPrestadorSolicitante = dados.codigoPrestadorSolicitante;
  }
  if (cadastro.cbo) documentados.cboSolicitante = cadastro.cbo;
  if (Object.keys(documentados).length) informarOrigem(documentados);
  if (!sessoesIds.length) validarComplementos(dados, doc, pendencia);
  const solicitante = credencial({
    name: cadastro.nome, conselhoProfissional: cadastro.conselho, registroProf: cadastro.registro, conselhoUf: cadastro.uf
  }, dados.cboSolicitante, externo ? { conselhos: conselhosExternos, ufs: ufsExternas } : undefined);
  if (!paciente) pendencia('TISS_PACIENTE_NAO_ENCONTRADO', 'paciente');
  if (!solicitante && !externo) pendencia('TISS_CREDENCIAL_NECESSARIA', 'solicitante');
  if (!sessoesIds.length) pendencia('TISS_SEM_SESSOES', 'sessoesIds');
  const selecionadas = new Set(sessoesIds);
  const complementos = new Map((entrada.linhas ?? []).map(item => [item.sessaoId, item]));
  for (const id of complementos.keys()) {
    if (!selecionadas.has(id)) pendencia('TISS_LINHA_FORA_DA_SELECAO', 'linhas', id);
  }
  const grupos = new Map();
  for (const id of sessoesIds) {
    const sessao = estado.sessoes.get(id);
    if (!sessao) {
      pendencia('TISS_SESSAO_NAO_ENCONTRADA', 'sessoesIds', id);
      continue;
    }
    if (sessao.faturamento || emitidas.has(id)) {
      pendencia('TISS_SESSAO_JA_COBRADA', 'sessoesIds', id);
      continue;
    }
    const linha = await prepararItem({
      doc, sessao, dadosOrigem: dados, complemento: complementos.get(id), clinicaId, dia, ler, sessaoMongo,
      validarGuia: (code, campo, contexto) => pendencia(code, campo, undefined, contexto), informarModelo, informarEquipe,
      pendencia: (code, campo) => pendencia(code, campo, id)
    });
    if (!linha || !paciente || !solicitante) continue;
    const { perfil, cobertura, item, dados: dadosGuia, camposDoModelo } = linha;
    const competencia = sessao.dataRealizacao.slice(0, 7);
    const chave = JSON.stringify([perfil.contratoVersao, cobertura.versao, perfil.agruparPorCompetencia ? competencia : null]);
    if (!grupos.has(chave)) {
      grupos.set(chave, {
        perfil, competencia: perfil.agruparPorCompetencia ? competencia : null, seriado: dadosGuia.seriado === true,
        autorizacaoId: String(doc._id), autorizacaoRevisao: doc.revisao, pacienteId: String(doc.pacienteId),
        pacienteNome: paciente.name, coberturaVersao: cobertura.versao, carteira: cobertura.carteira,
        codigoPrestador: perfil.codigoPrestador, cnes: perfil.cnes, contexto: dadosGuia,
        ...(Object.keys(camposDoModelo).length && { camposDoModelo }),
        solicitante: {
          ...solicitante, origemCbo: cadastro.origemCbo ?? (solicitante.cbo === '999999' ? 'excecao_justificada' : 'complemento_emissao'),
          ...(externo && { tipo: 'externo', nomeConselhoOutro: cadastro.nomeConselhoOutro, motivoCboDesconhecido: solicitante.cbo === '999999' ? doc.motivoCboDesconhecido : undefined }),
          codigoPrestador: dadosGuia.solicitanteDoContrato ? perfil.codigoPrestador : dados.codigoPrestadorSolicitante,
          nomeContratado: dadosGuia.solicitanteDoContrato ? perfil.entidadeNome : dados.nomeContratadoSolicitante
        },
        ...(doc.dispensada ? {} : { autorizacao: { numeroGuia: doc.numeroGuia, data: doc.dataAutorizacao } }),
        itens: [], totalCentavos: 0
      });
    }
    const guia = grupos.get(chave);
    guia.itens.push(item);
    guia.totalCentavos += item.valorCentavos;
  }

  const guias = [...grupos.values()];
  if (guias.some(guia => guia.perfil.guiaUnica)) {
    const faltaSessao = [...estado.procedimentos.values()].some(procedimento => procedimento.disponiveis > 0);
    if (faltaSessao || sessoesIds.length !== estado.sessoes.size || emitidas.size) pendencia('TISS_AUTORIZACAO_INCOMPLETA', 'sessoesIds');
    if (guias.length > 1) pendencia('TISS_GUIA_UNICA_INCOMPATIVEL', 'contrato');
  }
  for (const guia of guias) {
    guia.itens.sort((a, b) => a.dataRealizacao.localeCompare(b.dataRealizacao) ||
      (a.horaInicial ?? '24:00:00').localeCompare(b.horaInicial ?? '24:00:00') || a.sessaoId.localeCompare(b.sessaoId));
    if (guia.totalCentavos > CENTAVOS_MAX) pendencia('TISS_VALOR_FORA_DA_FAIXA', 'total');
    if (guia.solicitante.nomeContratado?.length > 70) pendencia('TISS_CAMPO_INCOMPATIVEL', 'nomeContratadoSolicitante');
  }
  if (guias.length && !doc.dispensada) {
    const senha = lerSenhaAutorizacao(doc);
    if (!senha && dados.validadeSenha) pendencia('TISS_CAMPO_INCOMPATIVEL', 'validadeSenha');
    for (const guia of guias) {
      guia.autorizacao.senha = senha;
      guia.autorizacao.validadeSenha = senha ? dados.validadeSenha : undefined;
    }
  }
  return guias;
}

async function prepararGuias({ clinicaId }, selecao, agora, sessaoMongo) {
  const ler = cacheDeLeituras(sessaoMongo);
  const { data: dia } = dataHoraEmissao(agora);
  const pendencias = [];
  const identificadoresPendencias = new Set();
  const guias = [];
  const modelosAplicados = [];
  const dadosDasAutorizacoes = [];
  const credenciaisDasSessoes = [];
  let totalSessoes = 0;
  for (const entrada of selecao) {
    const { autorizacaoId } = entrada;
    const pendencia = (code, campo, sessaoId, contexto) => {
      const chave = JSON.stringify([autorizacaoId, code, campo, sessaoId, contexto?.profissionalId, contexto?.codigoTuss]);
      if (!identificadoresPendencias.has(chave)) {
        identificadoresPendencias.add(chave);
        pendencias.push({ code, campo, autorizacaoId, ...(sessaoId ? { sessaoId } : {}), ...contexto });
      }
      return null;
    };
    const informarModelo = (sessaoId, campos) => modelosAplicados.push({ autorizacaoId, sessaoId, campos });
    const doc = await ler.um(AutorizacaoTiss, { _id: autorizacaoId, clinicaId }, '+eventos +emissoes +senhaCifrada');
    if (!doc) {
      pendencia('TISS_AUTORIZACAO_NAO_ENCONTRADA', 'autorizacao');
      continue;
    }
    const estado = estadoDasSessoes(doc, true);
    const emitidas = new Set((doc.emissoes ?? []).map(item => String(item.sessaoId)));
    const sessoesIds = entrada.sessoesIds ?? [...estado.sessoes.values()]
      .filter(sessao => !sessao.faturamento && !emitidas.has(sessao.id)).map(sessao => sessao.id).sort();
    totalSessoes += sessoesIds.length;
    if (totalSessoes > MAX_SESSOES_EMISSAO) {
      pendencia('TISS_SELECAO_EXCEDE_LIMITE', 'sessoesIds');
      break;
    }
    guias.push(...await prepararAutorizacao({
      doc, entrada, estado, emitidas, sessoesIds, clinicaId, dia, ler, sessaoMongo, pendencia, informarModelo,
      informarOrigem: campos => dadosDasAutorizacoes.push({ autorizacaoId, campos }),
      informarEquipe: (sessaoId, executante) => credenciaisDasSessoes.push({ autorizacaoId, sessaoId, executante })
    }));
  }
  const digest = pendencias.length ? null : impressao('preparo', [selecao, guias]);
  return { guias, pendencias, digest, modelosAplicados, dadosDasAutorizacoes, credenciaisDasSessoes };
}

module.exports = { prepararGuias, dataHoraEmissao, MAX_SESSOES_EMISSAO };
