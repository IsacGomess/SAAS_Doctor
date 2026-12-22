const { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID } = require('node:crypto');
const { Types } = require('mongoose');
const Patient = require('../patients/patient.model.js');
const User = require('../users/user.model.js');
const Appointment = require('../appointments/appointment.model.js');
const { diaDaAgenda } = require('../appointments/appointment.horarios.js');
const { SolicitanteExternoTiss, buscarSolicitanteExterno, cboVigente, descricaoCbo } = require('./tiss.solicitantes.js');
const { numeroRegistroParaTiss, cboProfissional, conselhos, ufs } = require('../users/user.credenciais.js');
const { camposProfissional } = require('./tiss.equipe.js');
const { AutorizacaoTiss } = require('./tiss.autorizacao.model.js');
const { OperadoraTiss, ContratoTissVersao } = require('./tiss.models.js');
const { consultarCodigosTuss, resolverCoberturaVigente, consultarTarifa, tarifaValida, revisaoNaData } = require('./tiss.config.service.js');
const { idDaOrigem } = require('../patients/execucao.service.js');
const { consultarExecucao, identificarOrigensAtivas, revalidarAssinatura } = require('./tiss.assistencial.service.js');
const { ErroTiss, verificarIndicesUnicos } = require('./tiss.service.js');
const { gravarComGuarda } = require('./tiss.emissao.guarda.js');

const papeisProfissionais = ['medico', 'enfermeiro', 'fisioterapeuta', 'nutricionista', 'esteticista', 'dentista', 'nutrologo'];
const calendario = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Recife', year: 'numeric', month: '2-digit', day: '2-digit' });
const hoje = () => calendario.format(new Date());
const diaMs = 24 * 60 * 60 * 1000;
const camposInternos = '+auditoria +eventos +emissoes';
const camposLista = [
  'pacienteId solicitanteId solicitanteExternoId solicitante operadoraId numeroGuia codigoCobertura coberturaVersao codigoContrato contratoVersao',
  'catalogoTussVersao dataAutorizacao vigencia procedimentos auditoria.atorId auditoria.registradoEm',
  'eventos.tipo eventos.sessaoId eventos.codigoTuss emissoes.sessaoId'
].join(' ');
const prefixosReferencia = { realizacao: ['execucao:manual:'], faturamento: ['faturamento:manual:'] };
const contagemVazia = { autorizadas: 0, realizadas: 0, comprovadas: 0, faturadas: 0, disponiveis: 0 };

function dentroDaVigencia(vigencia, data) {
  return data >= vigencia.inicio && (!vigencia.fim || data <= vigencia.fim);
}

function chavesDaSenha() {
  const codificada = process.env.TISS_AUTORIZACAO_KEY ?? '';
  const chave = Buffer.from(codificada, 'base64');
  if (chave.length !== 32 || chave.toString('base64') !== codificada) {
    throw new ErroTiss(503, 'TISS_CHAVE_AUTORIZACAO_INDISPONIVEL', 'O armazenamento de senhas de autorização está indisponível.');
  }
  const derivar = rotulo => createHmac('sha256', chave).update('MED1 TISS autorizacao v1 ' + rotulo).digest();
  return { cifra: derivar('cifra'), idempotencia: derivar('idempotencia') };
}

function cifrarSenha(senha, chave, { clinicaId, pacienteId, numeroGuia }) {
  const nonce = randomBytes(12);
  const cifra = createCipheriv('aes-256-gcm', chave, nonce);
  cifra.setAAD(Buffer.from(JSON.stringify([clinicaId, pacienteId, numeroGuia])));
  const valor = Buffer.concat([cifra.update(senha, 'utf8'), cifra.final()]);
  return { versao: 1, nonce: nonce.toString('base64'), tag: cifra.getAuthTag().toString('base64'), valor: valor.toString('base64') };
}

function lerSenhaAutorizacao({ senhaCifrada, clinicaId, pacienteId, numeroGuia }) {
  if (!senhaCifrada) return undefined;
  const { cifra } = chavesDaSenha();
  try {
    if (senhaCifrada.versao !== 1) throw new Error('Versão da cifra.');
    const nonce = Buffer.from(senhaCifrada.nonce, 'base64');
    const abrir = createDecipheriv('aes-256-gcm', cifra, nonce);
    abrir.setAAD(Buffer.from(JSON.stringify([String(clinicaId), String(pacienteId), numeroGuia])));
    abrir.setAuthTag(Buffer.from(senhaCifrada.tag, 'base64'));
    return abrir.update(senhaCifrada.valor, 'base64', 'utf8') + abrir.final('utf8');
  } catch {
    throw new ErroTiss(503, 'TISS_SENHA_INDISPONIVEL', 'Senha da autorização indisponível para emissão.');
  }
}

function pedido({ clinicaId, usuarioId, origemRegistro }, tipo, recurso, entrada, chaveHmac) {
  const chave = 'solicitacao:' + tipo + ':' + usuarioId + ':' + entrada.requestId;
  const resumo = chaveHmac ? createHmac('sha256', chaveHmac) : createHash('sha256');
  const hash = resumo.update(JSON.stringify([clinicaId, chave, recurso, entrada])).digest('hex');
  return {
    ato: { atorId: usuarioId, chave, hash, ...(origemRegistro && { origem: origemRegistro }), registradoEm: new Date() },
    clinicaId
  };
}

function registroPor(filtro, campos = camposInternos, sessaoMongo) {
  const consulta = AutorizacaoTiss.findOne(filtro).select(campos).read('primary');
  if (sessaoMongo) consulta.session(sessaoMongo);
  return consulta.lean();
}

function conferirRepeticao(auditoria, ato) {
  if (auditoria?.hash !== ato.hash) {
    throw new ErroTiss(409, 'TISS_SOLICITACAO_DIVERGENTE', 'A solicitação já foi usada com outros dados.');
  }
}

function dadosAto(auditoria) {
  return {
    registradoEm: auditoria.registradoEm, registradoPor: String(auditoria.atorId),
    ...(auditoria.origem && { origemRegistro: auditoria.origem })
  };
}

function dadosEvento(evento) {
  const { sessaoId, tipo, referencia, codigoTuss, dataRealizacao, coberturaVersao, contratoVersao, catalogoTussVersao, origemAssistencial, auditoria } = evento;
  return {
    sessaoId: String(sessaoId), tipo, referencia, codigoTuss, dataRealizacao, coberturaVersao, contratoVersao, catalogoTussVersao,
    ...(origemAssistencial ? { origemAssistencial: {
      ...(origemAssistencial.execucaoId ? {
        execucaoId: String(origemAssistencial.execucaoId), confirmadaEm: origemAssistencial.confirmadaEm,
        confirmadaPor: String(origemAssistencial.confirmadaPor)
      } : { evolucaoId: String(origemAssistencial.evolucaoId), assinadaEm: origemAssistencial.assinadaEm }),
      itemId: String(origemAssistencial.itemId),
      executanteId: String(origemAssistencial.executanteId), agendamentoId: origemAssistencial.agendamentoId ? String(origemAssistencial.agendamentoId) : null,
      horaInicial: origemAssistencial.horaInicial ?? null, horaFinal: origemAssistencial.horaFinal ?? null
    } } : {}),
    ...dadosAto(auditoria)
  };
}

function dadosAutorizacao(doc) {
  const { _id, pacienteId, solicitanteId, operadoraId, numeroGuia, codigoCobertura, coberturaVersao,
    codigoContrato, contratoVersao, catalogoTussVersao, dataAutorizacao, vigencia, procedimentos, auditoria } = doc;
  return {
    id: String(_id), pacienteId: String(pacienteId), solicitanteId: solicitanteId ? String(solicitanteId) : null,
    ...(doc.solicitanteExternoId && { solicitanteExternoId: String(doc.solicitanteExternoId) }),
    ...(doc.solicitante?.nome && { solicitanteNome: doc.solicitante.nome }), operadoraId: String(operadoraId),
    ...(doc.dispensada ? { dispensada: true } : { numeroGuia, dataAutorizacao }),
    codigoCobertura, coberturaVersao, codigoContrato, contratoVersao, catalogoTussVersao,
    vigencia: { inicio: vigencia.inicio, fim: vigencia.fim ?? null },
    procedimentos: procedimentos.map(({ codigoTuss, quantidadeAutorizada }) => ({ codigoTuss, quantidadeAutorizada })),
    ...dadosAto(auditoria)
  };
}

function estadoDasSessoes(doc, detalhar = false) {
  const procedimentos = new Map(doc.procedimentos.map(({ codigoTuss, quantidadeAutorizada }) => [
    codigoTuss, { codigoTuss, ...contagemVazia, autorizadas: quantidadeAutorizada, disponiveis: quantidadeAutorizada }
  ]));
  const sessoes = new Map();

  for (const evento of doc.eventos) {
    const { tipo, codigoTuss, dataRealizacao } = evento;
    const sessaoId = String(evento.sessaoId);
    const registro = detalhar ? dadosEvento(evento) : true;
    if (tipo === 'realizacao') {
      const origem = evento.origemAssistencial ? 'assistencial' : 'manual';
      sessoes.set(sessaoId, { id: sessaoId, codigoTuss, dataRealizacao, origem, realizacao: registro, comprovacao: null, faturamento: null });
      const procedimento = procedimentos.get(codigoTuss);
      procedimento.realizadas += 1;
      procedimento.disponiveis -= 1;
    } else {
      const sessao = sessoes.get(sessaoId);
      const procedimento = procedimentos.get(sessao.codigoTuss);
      if (tipo === 'estorno') {
        procedimento.realizadas -= 1;
        procedimento.disponiveis += 1;
        if (sessao.comprovacao) procedimento.comprovadas -= 1;
        sessoes.delete(sessaoId);
      } else {
        sessao[tipo] = registro;
        procedimento[tipo === 'comprovacao' ? 'comprovadas' : 'faturadas'] += 1;
      }
    }
  }
  return { procedimentos, sessoes };
}

function resumo(doc, data, detalhar) {
  const estado = estadoDasSessoes(doc, detalhar);
  const emitidas = new Set((doc.emissoes ?? []).map(item => String(item.sessaoId)));
  for (const sessaoId of emitidas) {
    const sessao = estado.sessoes.get(sessaoId);
    if (sessao && !sessao.faturamento) estado.procedimentos.get(sessao.codigoTuss).faturadas += 1;
  }

  const procedimentos = [...estado.procedimentos.values()];
  const contagem = { ...contagemVazia };
  for (const procedimento of procedimentos) {
    for (const campo of Object.keys(contagem)) contagem[campo] += procedimento[campo];
  }

  const fim = doc.vigencia.fim;
  const dias = fim ? (Date.parse(fim) - Date.parse(data)) / diaMs : null;
  const alertas = {
    vencida: dias !== null && dias < 0,
    venceEmBreve: dias !== null && dias >= 0 && dias <= 7,
    diasParaVencer: dias,
    esgotada: contagem.disponiveis === 0,
    procedimentosEsgotados: procedimentos.filter(item => item.disponiveis === 0).map(item => item.codigoTuss)
  };
  return {
    ...dadosAutorizacao(doc), procedimentos, contagem, vigenteNaData: dentroDaVigencia(doc.vigencia, data), alertas,
    ...(detalhar ? { sessoes: [...estado.sessoes.values()] } : {})
  };
}

function exigirAutorizacao(doc) {
  if (!doc) throw new ErroTiss(404, 'TISS_AUTORIZACAO_NAO_ENCONTRADA', 'Autorização não encontrada.');
  return doc;
}

async function listarAutorizacoes(clinicaId, { pacienteId, cursor, limite, data = hoje() }) {
  const filtro = { clinicaId, dispensada: { $ne: true }, ...(pacienteId ? { pacienteId } : {}), ...(cursor ? { _id: { $gt: cursor } } : {}) };
  const docs = await AutorizacaoTiss.find(filtro).sort({ _id: 1 }).limit(limite + 1)
    .select(camposLista).schemaLevelProjections(false).read('primary').lean();
  const itens = docs.slice(0, limite).map(doc => resumo(doc, data, false));
  return { itens, proximoCursor: docs.length > limite ? itens.at(-1).id : null };
}

// A fila usa apenas informações fiscais e os nomes necessários para conferência.
async function listarFilaFaturamento(clinicaId, { pacienteId, cursor, limite }) {
  const docs = await AutorizacaoTiss.find({
    clinicaId, 'eventos.tipo': 'realizacao', ...(pacienteId ? { pacienteId } : {}), ...(cursor ? { _id: { $lt: cursor } } : {})
  }).sort({ _id: -1 }).limit(limite + 1).select([
    'pacienteId solicitanteId solicitanteExternoId solicitante ajusteSolicitante operadoraId numeroGuia codigoContrato procedimentos dispensada',
    'eventos.tipo eventos.sessaoId eventos.codigoTuss eventos.dataRealizacao eventos.origemAssistencial',
    'emissoes.sessaoId'
  ].join(' ')).schemaLevelProjections(false).read('primary').lean();
  const pagina = docs.slice(0, limite);
  const proximoCursor = docs.length > limite ? String(pagina.at(-1)._id) : null;
  const origens = [];
  const grupos = [];
  for (const doc of pagina) {
    const finalizadas = new Set((doc.emissoes ?? []).map(item => String(item.sessaoId)));
    const eventosRealizacao = new Map(doc.eventos.filter(evento => evento.tipo === 'realizacao').map(evento => [
      String(evento.sessaoId), evento.origemAssistencial
    ]));
    const sessoes = [...estadoDasSessoes(doc).sessoes.values()].filter(sessao => !sessao.faturamento && !finalizadas.has(sessao.id));
    if (!sessoes.length) continue;
    for (const sessao of sessoes) {
      const origem = eventosRealizacao.get(sessao.id);
      if (!origem) continue;
      origens.push({
        ...(origem.execucaoId ? { execucaoId: String(origem.execucaoId), confirmadaEm: origem.confirmadaEm }
          : { evolucaoId: String(origem.evolucaoId), assinadaEm: origem.assinadaEm }),
        executanteId: String(origem.executanteId), pacienteId: String(doc.pacienteId)
      });
    }
    grupos.push({ doc, sessoes, eventosRealizacao });
  }
  if (!grupos.length) return { itens: [], proximoCursor };

  const pacientesIds = [...new Set(grupos.map(({ doc }) => String(doc.pacienteId)))];
  const profissionaisIds = [...new Set([...grupos.flatMap(({ doc }) => doc.solicitanteId ? [String(doc.solicitanteId)] : []), ...origens.map(doc => doc.executanteId)])];
  const operadorasIds = [...new Set(grupos.map(({ doc }) => String(doc.operadoraId)))];
  const porContratoData = new Map();
  for (const { doc, sessoes, eventosRealizacao } of grupos) {
    for (const sessao of sessoes) {
      if (!eventosRealizacao.get(sessao.id)?.execucaoId) continue;
      const chave = JSON.stringify([doc.codigoContrato, sessao.dataRealizacao]);
      if (!porContratoData.has(chave)) porContratoData.set(chave, { codigo: doc.codigoContrato, data: sessao.dataRealizacao });
    }
  }
  const [pacientes, profissionais, operadoras, ativas] = await Promise.all([
    Patient.find({ clinicaId, _id: { $in: pacientesIds } }).select('name').read('primary').lean(),
    User.find({ clinicaId, _id: { $in: profissionaisIds } }).select('name').read('primary').lean(),
    OperadoraTiss.find({ _id: { $in: operadorasIds } }).select('nome').read('primary').lean(),
    identificarOrigensAtivas(clinicaId, origens),
    Promise.all([...porContratoData].map(async ([chave, { codigo, data }]) => {
      const contrato = await revisaoNaData(ContratoTissVersao, { clinicaId, codigo }, data, { select: 'nome ativo vigencia regras' });
      porContratoData.set(chave, contrato);
    }))
  ]);
  const nomes = (docs, campo) => new Map(docs.map(doc => [String(doc._id), doc[campo]]));
  const porPaciente = nomes(pacientes, 'name');
  const porProfissional = nomes(profissionais, 'name');
  const porOperadora = nomes(operadoras, 'nome');
  const itens = grupos.map(({ doc, sessoes, eventosRealizacao }) => {
    const pacienteId = String(doc.pacienteId);
    const solicitanteId = doc.solicitanteId ? String(doc.solicitanteId) : null;
    const operadoraId = String(doc.operadoraId);
    const pacienteNome = porPaciente.get(pacienteId) ?? null;
    return {
      id: String(doc._id), pacienteId, pacienteNome, solicitanteId,
      solicitanteNome: doc.ajusteSolicitante?.nome ?? doc.solicitante?.nome ?? porProfissional.get(solicitanteId) ?? null,
      operadoraId, operadoraNome: porOperadora.get(operadoraId) ?? null, codigoContrato: doc.codigoContrato,
      contratoNome: porContratoData.get(JSON.stringify([doc.codigoContrato, sessoes[0].dataRealizacao]))?.nome ?? null,
      ...(doc.dispensada ? { dispensada: true } : { numeroGuia: doc.numeroGuia }),
      sessoes: sessoes.map(sessao => {
        const origem = eventosRealizacao.get(sessao.id);
        const executanteId = origem ? String(origem.executanteId) : null;
        const pendencias = [];
        if (!pacienteNome) pendencias.push('TISS_PACIENTE_NAO_ENCONTRADO');
        if (origem && !ativas.has(idDaOrigem(origem))) pendencias.push('TISS_EXECUCAO_ORIGEM_INATIVA');
        const regras = porContratoData.get(JSON.stringify([doc.codigoContrato, sessao.dataRealizacao]))?.regras;
        if ((!origem || regras?.exigirComprovacao) && !sessao.comprovacao) pendencias.push('TISS_COMPROVACAO_NECESSARIA');
        if (regras?.exigirAssinaturaDigital) pendencias.push('TISS_ASSINATURA_DIGITAL_NECESSARIA');
        return {
          id: sessao.id, codigoTuss: sessao.codigoTuss, dataRealizacao: sessao.dataRealizacao, comprovada: Boolean(sessao.comprovacao),
          executanteId, executanteNome: porProfissional.get(executanteId) ?? null, origem: sessao.origem, pendencias,
          ...(origem?.execucaoId && origem.agendamentoId && { origemHorario: 'agenda' }),
          horaInicial: origem?.horaInicial ?? null, horaFinal: origem?.horaFinal ?? null
        };
      }).sort((a, b) => b.dataRealizacao.localeCompare(a.dataRealizacao) || a.id.localeCompare(b.id))
    };
  });
  return { itens, proximoCursor };
}

async function consultarAutorizacao(clinicaId, id, { data = hoje() }) {
  const doc = exigirAutorizacao(await registroPor({ clinicaId, _id: id }));
  const dados = resumo(doc, data, true);
  const assistenciais = dados.sessoes.filter(sessao => sessao.origem === 'assistencial');
  const registros = assistenciais.map(sessao => ({ ...sessao.realizacao.origemAssistencial, pacienteId: dados.pacienteId }));
  const ativas = await identificarOrigensAtivas(clinicaId, registros);
  for (const sessao of assistenciais) {
    if (!ativas.has(idDaOrigem(sessao.realizacao.origemAssistencial))) sessao.pendenciaOrigem = 'TISS_EXECUCAO_ORIGEM_INATIVA';
  }
  const emissoes = new Map((doc.emissoes ?? []).map(item => [String(item.sessaoId), item]));
  for (const sessao of dados.sessoes) {
    const emissao = emissoes.get(sessao.id);
    if (emissao) sessao.emissao = { id: String(emissao.emissaoId), numeroGuia: emissao.numeroGuia };
  }
  const solicitante = await dadosSolicitanteDaAutorizacao(clinicaId, doc);
  return { ...dados, revisao: doc.revisao, solicitante: { ...solicitante, cboDescricao: descricaoCbo(solicitante.cbo) },
    contratadoSolicitante: doc.contratadoSolicitante, solicitacaoOriginal: doc.solicitacaoOriginal,
    motivoCboDesconhecido: doc.motivoCboDesconhecido ?? null };
}

const preenchidos = dados => Object.fromEntries(Object.entries(dados ?? {}).filter(([, valor]) => valor?.trim()));

async function dadosSolicitanteDaAutorizacao(clinicaId, doc, ler) {
  const um = ler ?? ((modelo, filtro, campos) => modelo.findOne(filtro).select(campos).read('primary').lean());
  const fonte = doc.solicitanteExternoId
    ? (await um(SolicitanteExternoTiss, { _id: doc.solicitanteExternoId, clinicaId }, 'dados'))?.dados
    : doc.solicitanteId && credenciaisDoMembro(await um(User, { _id: doc.solicitanteId, clinicaId }, camposProfissional));
  const cadastro = preenchidos(fonte);
  const original = preenchidos(doc.solicitante);
  const ajuste = preenchidos(doc.ajusteSolicitante);
  if (!doc.solicitanteExternoId) {
    const codigo = cboProfissional.safeParse(original.cbo).data;
    const data = doc.solicitacaoOriginal?.dataSolicitacao || doc.dataAutorizacao;
    if (codigo && (!data || cboVigente(codigo, data))) original.cbo = codigo;
    else delete original.cbo;
    if (original.conselho) original.conselho = original.conselho.trim().toUpperCase();
    if (original.uf) original.uf = original.uf.trim().toUpperCase();
    if (!Object.hasOwn(conselhos, original.conselho)) delete original.conselho;
    if (!Object.hasOwn(ufs, original.uf)) delete original.uf;
    if (!numeroRegistroParaTiss({ registroProf: original.registro })) delete original.registro;
  }
  const origemCbo = ajuste.cbo ? 'ajuste_autorizacao' : original.cbo ? 'snapshot_autorizacao' :
    cadastro.cbo ? (doc.solicitanteExternoId ? 'cadastro_externo' : 'cadastro_interno') : null;
  return { ...cadastro, ...original, ...ajuste, origemCbo };
}

function validarExcecaoCbo({ solicitanteExternoId, motivoCboDesconhecido, tentativaObterCboConfirmada }, cbo) {
  if (!motivoCboDesconhecido) return;
  if (!solicitanteExternoId || cbo || !tentativaObterCboConfirmada) {
    throw new ErroTiss(422, 'TISS_CBO_EXCECAO_INCOMPATIVEL',
      'A exceção exige um solicitante externo sem CBO informado, com tentativa de obtenção confirmada e justificativa.');
  }
}

async function revisarAutorizacao(contexto, id, entrada) {
  const { clinicaId, ato } = pedido(contexto, 'revisar_autorizacao', id, entrada);
  const escopo = { clinicaId, _id: id };
  await verificarIndicesUnicos(AutorizacaoTiss);
  await gravarComGuarda(clinicaId, async sessao => {
    const doc = exigirAutorizacao(await registroPor(escopo, camposInternos + ' +revisoesCadastro +senhaCifrada', sessao));
    if (doc.dispensada) throw new ErroTiss(422, 'TISS_DISPENSA_IMUTAVEL', 'Esta sessão tem dispensa contratual.');
    const anterior = doc.revisoesCadastro?.find(item => item.auditoria.chave === ato.chave);
    if (anterior) return conferirRepeticao(anterior.auditoria, ato);
    if (doc.revisao !== entrada.expectedRevision) throw novaRevisaoNecessaria();
    validarValidadeSenha(entrada, doc.senhaCifrada, doc.dataAutorizacao);
    const { procedimentos, vigencia } = entrada;
    const estado = estadoDasSessoes(doc);
    if (procedimentos.length !== estado.procedimentos.size || procedimentos.some(item => {
      const atual = estado.procedimentos.get(item.codigoTuss);
      return !atual || item.quantidadeAutorizada < atual.realizadas;
    })) {
      throw new ErroTiss(422, 'TISS_REVISAO_SESSOES_INVALIDA', 'Mantenha os procedimentos e informe quantidades iguais ou superiores às sessões já realizadas.');
    }
    if (doc.eventos.some(evento => evento.tipo === 'realizacao' && !dentroDaVigencia(vigencia, evento.dataRealizacao))) {
      throw new ErroTiss(422, 'TISS_REVISAO_VIGENCIA_INVALIDA', 'A vigência deve preservar todas as realizações registradas.');
    }
    if (vigencia.inicio !== doc.vigencia.inicio || vigencia.fim !== (doc.vigencia.fim ?? null)) {
      const { contrato } = await resolverCoberturaVigente(clinicaId, doc.pacienteId, doc.codigoCobertura, vigencia.inicio, doc.codigoContrato);
      if (String(contrato.operadoraId) !== String(doc.operadoraId) || contrato.codigoPrestador !== doc.codigoPrestador ||
        procedimentos.some(item => !contrato.tarifas.some(tarifa => tarifa.codigoTuss === item.codigoTuss && tarifaValida(tarifa, contrato.regras)))) {
        throw new ErroTiss(422, 'TISS_REVISAO_VIGENCIA_INVALIDA', 'A cobertura, o prestador e os procedimentos devem permanecer compatíveis com o contrato.');
      }
      await exigirCodigos(contrato.catalogoTussVersao, vigencia.inicio, procedimentos.map(item => item.codigoTuss));
    }
    const ajusteSolicitante = { ...doc.ajusteSolicitante, ...preenchidos(entrada.ajusteSolicitante) };
    const cadastro = await dadosSolicitanteDaAutorizacao(clinicaId, { ...doc, ajusteSolicitante });
    const motivoCboDesconhecido = entrada.motivoCboDesconhecido;
    validarExcecaoCbo({ ...entrada, solicitanteExternoId: doc.solicitanteExternoId }, cadastro.cbo);
    if (entrada.ajusteSolicitante?.cbo && !cboVigente(cadastro.cbo, doc.dataAutorizacao)) {
      throw new ErroTiss(422, 'TISS_CBO_INCOMPATIVEL', 'Selecione um CBO vigente para o solicitante.');
    }
    if (cadastro.conselho === 'OUTROS' && (!doc.solicitanteExternoId || !cadastro.nomeConselhoOutro)) {
      throw new ErroTiss(422, 'TISS_CREDENCIAL_NECESSARIA', 'Informe o nome do conselho do solicitante externo.');
    }
    const atualizado = await AutorizacaoTiss.updateOne({ ...escopo, revisao: doc.revisao }, {
      $set: { vigencia, procedimentos, ajusteSolicitante, motivoCboDesconhecido,
        ...(entrada.contratadoSolicitante && { contratadoSolicitante: entrada.contratadoSolicitante }),
        ...(entrada.solicitacaoOriginal && { solicitacaoOriginal: { ...doc.solicitacaoOriginal, ...entrada.solicitacaoOriginal } }) },
      $inc: { revisao: 1 },
      $push: { revisoesCadastro: { auditoria: ato, vigencia: doc.vigencia, procedimentos: doc.procedimentos,
        ajusteSolicitante: doc.ajusteSolicitante, motivoCboDesconhecido: doc.motivoCboDesconhecido,
        contratadoSolicitante: doc.contratadoSolicitante, solicitacaoOriginal: doc.solicitacaoOriginal } }
    }, { runValidators: true, session: sessao });
    if (atualizado.modifiedCount !== 1) throw novaRevisaoNecessaria();
  });
  return consultarAutorizacao(clinicaId, id, {});
}

function novaRevisaoNecessaria() {
  return new ErroTiss(409, 'TISS_AUTORIZACAO_DESATUALIZADA', 'A autorização mudou. Reabra os detalhes antes de salvar.');
}

async function saldoPlanejado({ clinicaId, pacienteId }, { autorizacaoId, codigoCobertura, codigoTuss }, data, sessaoMongo) {
  const doc = await registroPor({ clinicaId, pacienteId, _id: autorizacaoId, codigoCobertura }, undefined, sessaoMongo);
  if (!doc || doc.dispensada) return null;
  const procedimento = resumo(doc, data, false).procedimentos.find(item => item.codigoTuss === codigoTuss);
  if (!procedimento) return null;
  const { autorizadas, realizadas, faturadas, disponiveis } = procedimento;
  return { autorizadas, realizadas, faturadas, disponiveis };
}

async function exigirCodigos(versao, inicio, codigos) {
  if (!versao) throw new ErroTiss(422, 'TISS_CATALOGO_NECESSARIO', 'O contrato deve indicar a edição TUSS da autorização.');
  const termos = await consultarCodigosTuss(versao, inicio, codigos);
  if (termos.length !== codigos.length) {
    throw new ErroTiss(422, 'TISS_AUTORIZACAO_PROCEDIMENTO_INVALIDO', 'Há procedimento TUSS indisponível na data informada.');
  }
}

async function exigirSolicitante(clinicaId, solicitanteId) {
  const solicitante = await User.findOne({ _id: solicitanteId, clinicaId, isActive: true, role: { $in: papeisProfissionais } })
    .select(camposProfissional).read('primary').lean();
  if (!solicitante) throw new ErroTiss(404, 'TISS_SOLICITANTE_NAO_ENCONTRADO', 'Profissional solicitante indisponível.');
  return solicitante;
}

function credenciaisDoMembro(membro) {
  if (!membro) return {};
  return Object.fromEntries(Object.entries({
    nome: membro.name, conselho: membro.conselhoProfissional?.trim().toUpperCase(), registro: numeroRegistroParaTiss(membro),
    uf: membro.conselhoUf?.trim().toUpperCase(), cbo: cboProfissional.safeParse(membro.cboTiss).data
  }).filter(([, valor]) => valor));
}

function validarValidadeSenha(entrada, senha, dataAutorizacao) {
  const validade = entrada.solicitacaoOriginal?.validadeSenha;
  if (validade && (!senha || validade < dataAutorizacao)) {
    throw new ErroTiss(422, 'TISS_VALIDADE_SENHA_INVALIDA',
      'Informe a validade somente para uma senha registrada e a partir da data da autorização.');
  }
}

async function criarAutorizacao(contexto, entrada) {
  validarValidadeSenha(entrada, entrada.senha, entrada.dataAutorizacao);
  await verificarIndicesUnicos(AutorizacaoTiss);
  const chaves = entrada.senha ? chavesDaSenha() : null;
  const { ato, clinicaId } = pedido(contexto, 'autorizacao', null, entrada, chaves?.idempotencia);
  const buscarRepeticao = () => registroPor({ clinicaId, chavesUnicas: ato.chave }, '+auditoria');
  const repeticao = doc => {
    conferirRepeticao(doc.auditoria, ato);
    return { criado: false, dados: dadosAutorizacao(doc) };
  };
  const anterior = await buscarRepeticao();
  if (anterior) return repeticao(anterior);

  const { requestId, senha, cboSolicitante, tentativaObterCboConfirmada, ...dados } = entrada;
  if (dados.dataAutorizacao > hoje()) {
    throw new ErroTiss(422, 'TISS_DATA_FUTURA', 'A autorização informada ainda não ocorreu.');
  }
  const { pacienteId, codigoCobertura, codigoContrato, solicitanteId, vigencia } = dados;
  const [{ cobertura, contrato }, pessoa] = await Promise.all([
    resolverCoberturaVigente(clinicaId, pacienteId, codigoCobertura, vigencia.inicio),
    dados.solicitanteExternoId ? buscarSolicitanteExterno(clinicaId, dados.solicitanteExternoId) :
      exigirSolicitante(clinicaId, solicitanteId)
  ]);
  if (contrato.codigo !== codigoContrato) {
    throw new ErroTiss(422, 'TISS_AUTORIZACAO_CONTRATO_DIVERGENTE', 'O contrato deve corresponder à cobertura selecionada.');
  }
  const solicitante = dados.solicitanteExternoId ? pessoa.dados : credenciaisDoMembro(pessoa);
  if (cboSolicitante && !cboVigente(cboSolicitante, dados.dataAutorizacao)) {
    throw new ErroTiss(422, 'TISS_CBO_INCOMPATIVEL', 'Selecione um CBO vigente na data da autorização.');
  }
  validarExcecaoCbo({ ...dados, tentativaObterCboConfirmada }, cboSolicitante ?? solicitante.cbo);
  const { operadoraId, codigoPrestador, catalogoTussVersao } = contrato;
  const tarifas = new Set((contrato.tarifas ?? []).filter(tarifa => tarifaValida(tarifa, contrato.regras)).map(tarifa => tarifa.codigoTuss));
  if (dados.procedimentos.some(item => !tarifas.has(item.codigoTuss))) {
    throw new ErroTiss(422, 'TISS_AUTORIZACAO_PROCEDIMENTO_INVALIDO', 'Selecione procedimentos com tarifa vigente neste contrato.');
  }
  await exigirCodigos(catalogoTussVersao, vigencia.inicio, dados.procedimentos.map(item => item.codigoTuss));

  try {
    const senhaCifrada = chaves ? cifrarSenha(senha, chaves.cifra, { clinicaId, pacienteId, numeroGuia: dados.numeroGuia }) : undefined;
    const doc = await AutorizacaoTiss.create({
      ...dados, solicitante, ...(cboSolicitante && { ajusteSolicitante: { cbo: cboSolicitante } }),
      clinicaId, operadoraId, codigoPrestador, catalogoTussVersao, senhaCifrada,
      coberturaVersao: cobertura.versao, contratoVersao: contrato.versao, auditoria: ato, chavesUnicas: [ato.chave]
    });
    return { criado: true, dados: dadosAutorizacao(doc) };
  } catch (error) {
    if (error.code !== 11000) throw error;
    const repetido = await buscarRepeticao();
    if (repetido) return repeticao(repetido);
    throw new ErroTiss(409, 'TISS_GUIA_DUPLICADA', 'Já existe uma autorização para esta guia da operadora e prestador.');
  }
}

async function confirmarRealizacao(doc, { codigoTuss, dataRealizacao }, estado) {
  const procedimento = estado.procedimentos.get(codigoTuss);
  if (!procedimento) throw new ErroTiss(422, 'TISS_SESSAO_PROCEDIMENTO', 'Procedimento ausente na autorização.');
  if (!procedimento.disponiveis) throw new ErroTiss(409, 'TISS_SESSOES_ESGOTADAS', 'Saldo autorizado esgotado para o procedimento.');
  if (dataRealizacao > hoje() || !dentroDaVigencia(doc.vigencia, dataRealizacao)) {
    throw new ErroTiss(422, 'TISS_SESSAO_FORA_DA_VIGENCIA', 'A sessão deve ter ocorrido dentro da vigência da autorização.');
  }
  const { cobertura, contrato } = await resolverCoberturaVigente(doc.clinicaId, doc.pacienteId, doc.codigoCobertura, dataRealizacao, doc.codigoContrato);
  if (String(contrato.operadoraId) !== String(doc.operadoraId) || contrato.codigoPrestador !== doc.codigoPrestador) {
    throw new ErroTiss(422, 'TISS_AUTORIZACAO_CONTRATO_DIVERGENTE', 'O credenciamento da sessão deve corresponder ao da autorização.');
  }
  await exigirCodigos(contrato.catalogoTussVersao, dataRealizacao, [codigoTuss]);
  return {
    sessaoId: new Types.ObjectId(), codigoTuss, dataRealizacao,
    catalogoTussVersao: contrato.catalogoTussVersao, contratoVersao: contrato.versao, coberturaVersao: cobertura.versao
  };
}

async function prepararEvento(doc, tipo, entrada) {
  const estado = estadoDasSessoes(doc);
  if (tipo === 'realizacao') return confirmarRealizacao(doc, entrada, estado);

  const sessao = estado.sessoes.get(entrada.sessaoId);
  if (!sessao) throw new ErroTiss(404, 'TISS_SESSAO_NAO_ENCONTRADA', 'Sessão não encontrada.');
  if (tipo === 'faturamento' && doc.emissoes?.some(item => String(item.sessaoId) === entrada.sessaoId)) {
    throw new ErroTiss(409, 'TISS_SESSAO_EMITIDA', 'A sessão já integra uma emissão. Registre a cobrança pelo fluxo da remessa.');
  }
  if (sessao[tipo] || (tipo === 'faturamento' && !sessao.comprovacao)) {
    throw new ErroTiss(409, 'TISS_SESSAO_ESTADO', 'A sessão não permite este registro no estado atual.');
  }
  if (sessao.origem === 'assistencial') {
    const realizacao = doc.eventos.find(item => item.tipo === 'realizacao' && String(item.sessaoId) === entrada.sessaoId);
    await consultarExecucao(String(doc.clinicaId), idDaOrigem(realizacao.origemAssistencial));
  }
  return { sessaoId: entrada.sessaoId };
}

function repetirEvento(doc, ato) {
  const evento = doc?.eventos.find(item => item.auditoria.chave === ato.chave);
  if (!evento) return null;
  conferirRepeticao(evento.auditoria, ato);
  return { criado: false, dados: dadosEvento(evento) };
}

function referenciaDuplicada() {
  return new ErroTiss(409, 'TISS_REFERENCIA_DUPLICADA', 'Esta referência já foi registrada na clínica.');
}

async function gravarSessao(contexto, id, tipo, entrada, {
  operacao = tipo, prefixos = prefixosReferencia[tipo] ?? [], preparar = prepararEvento, sessaoMongo
} = {}) {
  await verificarIndicesUnicos(AutorizacaoTiss);
  const { ato, clinicaId } = pedido(contexto, operacao, id, entrada);
  const escopo = { clinicaId, _id: id };
  const chaves = [ato.chave, ...prefixos.map(prefixo => prefixo + entrada.referencia)];
  const buscarRepeticao = async () => repetirEvento(await registroPor({ clinicaId, chavesUnicas: ato.chave }, undefined, sessaoMongo), ato);

  for (let tentativa = 0; tentativa < 3; tentativa += 1) {
    const repetido = await buscarRepeticao();
    if (repetido) return repetido;
    const doc = exigirAutorizacao(await registroPor(escopo, undefined, sessaoMongo));
    if (doc.dispensada && tipo === 'realizacao') {
      throw new ErroTiss(422, 'TISS_DISPENSA_IMUTAVEL', 'A realização dispensada vem da execução clínica confirmada.');
    }
    const repetidoNoRegistro = repetirEvento(doc, ato);
    if (repetidoNoRegistro) return repetidoNoRegistro;
    if (prefixos.length && doc.eventos.some(item => item.tipo === tipo && item.referencia === entrada.referencia)) throw referenciaDuplicada();

    const dados = await preparar(doc, tipo, entrada);
    const evento = { ...dados, tipo, referencia: entrada.referencia, auditoria: ato };
    try {
      const resultado = await AutorizacaoTiss.updateOne(
        { ...escopo, revisao: doc.revisao, chavesUnicas: { $nin: chaves } },
        { $inc: { revisao: 1 }, $push: { eventos: evento, chavesUnicas: { $each: chaves } } },
        { runValidators: true, ...(sessaoMongo && { session: sessaoMongo }) }
      );
      if (resultado.modifiedCount === 1) return { criado: true, dados: dadosEvento(evento) };
    } catch (error) {
      if (error.code !== 11000) throw error;
      if (sessaoMongo) throw referenciaDuplicada();
      const duplicado = await buscarRepeticao();
      if (duplicado) return duplicado;
      throw referenciaDuplicada();
    }
  }
  const repetido = await buscarRepeticao();
  if (repetido) return repetido;
  throw new ErroTiss(409, 'TISS_AUTORIZACAO_CONCORRENTE', 'A autorização mudou durante a gravação. Atualize a consulta e tente novamente.');
}

function registrarSessao(contexto, id, tipo, entrada, opcoes) {
  if (tipo !== 'faturamento') return gravarSessao(contexto, id, tipo, entrada, opcoes);
  return gravarComGuarda(contexto.clinicaId, sessaoMongo =>
    gravarSessao(contexto, id, tipo, entrada, { ...opcoes, sessaoMongo }));
}

function origemDaSessao(execucao, item) {
  return {
    ...(execucao.execucaoId ? { execucaoId: execucao.execucaoId, confirmadaPor: execucao.confirmadaPor, confirmadaEm: execucao.confirmadaEm }
      : { evolucaoId: execucao.evolucaoId, assinadaEm: execucao.assinadaEm }),
    itemId: item.id, executanteId: execucao.executanteId, agendamentoId: execucao.agendamentoId ?? undefined,
    horaInicial: item.horaInicial ?? undefined, horaFinal: item.horaFinal ?? undefined
  };
}

function registrarSessaoAssistencial(contexto, id, entrada, sessaoMongo) {
  if (entrada.execucaoId && !sessaoMongo) {
    return gravarComGuarda(contexto.clinicaId, sessao => registrarSessaoAssistencial(contexto, id, entrada, sessao), { exigeTransacao: true });
  }
  const { itemId } = entrada;
  const origemId = idDaOrigem(entrada);
  const referencia = origemId + ':' + itemId;
  return registrarSessao(contexto, id, 'realizacao', { ...entrada, referencia }, {
    operacao: 'realizacao_assistencial', sessaoMongo,
    prefixos: [...prefixosReferencia.realizacao, 'execucao:assistencial:'],
    async preparar(doc) {
      const execucao = await consultarExecucao(contexto.clinicaId, origemId, sessaoMongo);
      if (Boolean(entrada.execucaoId) !== Boolean(execucao.execucaoId)) {
        throw new ErroTiss(404, 'TISS_EXECUCAO_NAO_ENCONTRADA', 'Execução indisponível para esta origem.');
      }
      if (execucao.pacienteId !== String(doc.pacienteId)) {
        throw new ErroTiss(422, 'TISS_EXECUCAO_PACIENTE_DIVERGENTE', 'A execução deve pertencer ao paciente da autorização.');
      }
      const item = execucao.itens.find(item => item.id === itemId);
      if (!item) throw new ErroTiss(404, 'TISS_EXECUCAO_ITEM_NAO_ENCONTRADO', 'Item de execução indisponível.');
      if (execucao.execucaoId) {
        const agenda = await Appointment.findOne({ _id: execucao.agendamentoId, clinicaId: contexto.clinicaId })
          .select('convenio.codigoCobertura').session(sessaoMongo).read('primary').lean();
        if (agenda?.convenio?.codigoCobertura !== doc.codigoCobertura) {
          throw new ErroTiss(422, 'TISS_EXECUCAO_COBERTURA_DIVERGENTE', 'A autorização deve pertencer à cobertura do atendimento.');
        }
      }
      const evento = await confirmarRealizacao(doc, {
        codigoTuss: item.codigoTuss, dataRealizacao: execucao.dataRealizacao
      }, estadoDasSessoes(doc));
      if (!execucao.execucaoId) await revalidarAssinatura(contexto.clinicaId, execucao, sessaoMongo);
      return { ...evento, origemAssistencial: origemDaSessao(execucao, item) };
    }
  });
}

async function registrarSessaoDispensada(contexto, entrada, sessaoMongo) {
  if (entrada.execucaoId && !sessaoMongo) {
    return gravarComGuarda(contexto.clinicaId, sessao => registrarSessaoDispensada(contexto, entrada, sessao), { exigeTransacao: true });
  }
  const { itemId } = entrada;
  const origemId = idDaOrigem(entrada);
  await verificarIndicesUnicos(AutorizacaoTiss);
  const referencia = origemId + ':' + itemId;
  const chaveOrigem = 'execucao:assistencial:' + referencia;
  const { ato, clinicaId } = pedido(contexto, 'dispensa', referencia, entrada);
  const filtro = { clinicaId, chavesUnicas: chaveOrigem };
  const repetir = doc => {
    if (!doc.dispensada) throw referenciaDuplicada();
    if (doc.auditoria?.chave === ato.chave) conferirRepeticao(doc.auditoria, ato);
    return { criado: false, dados: dadosAutorizacao(doc) };
  };
  const mesmoPedido = await registroPor({ clinicaId, chavesUnicas: ato.chave }, undefined, sessaoMongo);
  if (mesmoPedido) return repetir(mesmoPedido);
  const anterior = await registroPor(filtro, undefined, sessaoMongo);
  if (anterior) return repetir(anterior);

  const execucao = await consultarExecucao(clinicaId, origemId, sessaoMongo);
  if (Boolean(entrada.execucaoId) !== Boolean(execucao.execucaoId)) {
    throw new ErroTiss(404, 'TISS_EXECUCAO_NAO_ENCONTRADA', 'Execução indisponível para esta origem.');
  }
  const item = execucao.itens.find(linha => linha.id === itemId);
  if (!item || !execucao.agendamentoId) {
    throw new ErroTiss(422, 'TISS_DISPENSA_SEM_ORIGEM', 'A dispensa exige um item confirmado e agendamento correspondente.');
  }
  const agenda = await Appointment.findOne({
    _id: execucao.agendamentoId, clinicaId, patientId: execucao.pacienteId, profissionalId: execucao.executanteId,
    status: { $ne: 'cancelado' }
  }).select('appointmentDate convenio').read('primary').lean();
  const plano = agenda?.convenio;
  if (!plano?.solicitanteId || plano.autorizacaoId || plano.codigoTuss !== item.codigoTuss ||
    !agenda.appointmentDate || diaDaAgenda(agenda.appointmentDate) !== execucao.dataRealizacao) {
    throw new ErroTiss(422, 'TISS_DISPENSA_SEM_ORIGEM', 'Confira o procedimento e o solicitante indicados na agenda.');
  }
  const data = execucao.dataRealizacao;
  const { cobertura, contrato } = await resolverCoberturaVigente(clinicaId, execucao.pacienteId, plano.codigoCobertura, data);
  const tarifa = await consultarTarifa(clinicaId, contrato.codigo, data, item.codigoTuss);
  if (tarifa.exigeAutorizacao) {
    throw new ErroTiss(422, 'TISS_AUTORIZACAO_NECESSARIA', 'O contrato exige uma autorização para a sessão.');
  }
  await exigirSolicitante(clinicaId, plano.solicitanteId);
  if (!execucao.execucaoId) await revalidarAssinatura(clinicaId, execucao, sessaoMongo);
  // Referência interna para manter o índice da coleção. Dispensas não levam dados de autorização no XML.
  const numeroGuia = 'D' + createHash('sha256').update(referencia).digest('hex').slice(0, 19);
  const versoes = {
    coberturaVersao: cobertura.versao, contratoVersao: contrato.versao, catalogoTussVersao: tarifa.catalogoTussVersao
  };
  try {
    const dados = {
      ...versoes, clinicaId, pacienteId: execucao.pacienteId, solicitanteId: plano.solicitanteId,
      operadoraId: contrato.operadoraId, codigoPrestador: contrato.codigoPrestador,
      codigoCobertura: cobertura.codigo, codigoContrato: contrato.codigo, numeroGuia, dispensada: true,
      vigencia: { inicio: data, fim: data },
      procedimentos: [{ codigoTuss: item.codigoTuss, quantidadeAutorizada: 1 }], auditoria: ato,
      chavesUnicas: [ato.chave, chaveOrigem, 'execucao:manual:' + referencia],
      eventos: [{
        ...versoes, tipo: 'realizacao', sessaoId: new Types.ObjectId(), referencia, codigoTuss: item.codigoTuss,
        dataRealizacao: data, auditoria: ato, origemAssistencial: origemDaSessao(execucao, item)
      }]
    };
    const doc = sessaoMongo ? (await AutorizacaoTiss.create([dados], { session: sessaoMongo }))[0] : await AutorizacaoTiss.create(dados);
    return { criado: true, dados: dadosAutorizacao(doc) };
  } catch (erro) {
    if (erro.code !== 11000 || sessaoMongo) throw erro;
    const existente = await registroPor({ clinicaId, chavesUnicas: ato.chave }) ?? await registroPor(filtro);
    if (existente) return repetir(existente);
    throw referenciaDuplicada();
  }
}

async function estornarSessaoDaAgenda(contexto, execucao, sessaoMongo) {
  const referencia = execucao.execucaoId + ':' + execucao.itens[0].id;
  const doc = await registroPor({
    clinicaId: contexto.clinicaId, chavesUnicas: 'execucao:assistencial:' + referencia
  }, undefined, sessaoMongo);
  if (!doc) return;
  const evento = doc.eventos.find(item => item.tipo === 'realizacao' && item.referencia === referencia);
  if (!evento) throw new ErroTiss(409, 'TISS_SESSAO_ESTADO', 'A origem da sessão precisa ser conferida pelo faturamento.');
  const sessaoId = String(evento.sessaoId);
  return gravarSessao(contexto, String(doc._id), 'estorno', { sessaoId, referencia, requestId: randomUUID() }, {
    sessaoMongo,
    async preparar(atual) {
      const sessao = estadoDasSessoes(atual).sessoes.get(sessaoId);
      if (!sessao || sessao.faturamento || atual.emissoes?.some(item => String(item.sessaoId) === sessaoId)) {
        throw new ErroTiss(409, 'TISS_SESSAO_ESTORNO_INDISPONIVEL', 'Uma confirmação faturada ou já estornada não pode ser corrigida pela agenda.');
      }
      return { sessaoId };
    }
  });
}

module.exports = {
  listarAutorizacoes, listarFilaFaturamento, consultarAutorizacao, revisarAutorizacao, dadosSolicitanteDaAutorizacao,
  saldoPlanejado, criarAutorizacao, registrarSessao, registrarSessaoAssistencial,
  estadoDasSessoes, lerSenhaAutorizacao, exigirSolicitante, credenciaisDoMembro, registrarSessaoDispensada, estornarSessaoDaAgenda
};
