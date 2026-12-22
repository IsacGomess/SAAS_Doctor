const Patient = require('./patient.model.js');
const Evolution = require('./evolution.model.js');
const Appointment = require('../appointments/appointment.model.js');
const User = require('../users/user.model.js');
const Clinica = require('../clinics/clinic.model.js');
const indicesUnicosDisponiveis = require('../../shared/indices-unicos.js');
const { ExecucaoAssistencial } = require('./execucao.model.js');
const { diaDaAgenda, duracaoMinutos, interpretarDataAgendamento } = require('../appointments/appointment.horarios.js');
const { numeroRegistroParaTiss } = require('../users/user.credenciais.js');

const fuso = 'America/Recife';
const calendario = new Intl.DateTimeFormat('en-CA', { timeZone: fuso, year: 'numeric', month: '2-digit', day: '2-digit' });
const relogio = new Intl.DateTimeFormat('en-GB', { timeZone: fuso, timeStyle: 'medium', hourCycle: 'h23' });

class ErroExecucao extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function profissionalPodeConfirmarExecucao(clinicaId, profissional) {
  return Boolean(clinicaId && String(profissional?.registroProf ?? '').trim() && profissional.role !== 'recepcionista');
}

function escopoAgendaClinica({ clinicaId, pacienteId, executanteId }) {
  return { clinicaId, patientId: pacienteId, profissionalId: executanteId, status: { $in: ['agendado', 'confirmado', 'atendido'] } };
}

function buscarAgendamentoClinico(contexto, agendamentoId) {
  return Appointment.findOne({ ...escopoAgendaClinica(contexto), _id: agendamentoId }).read('primary');
}

function dadosExecucao(doc, detalhar = true) {
  const resumo = {
    ...(doc.confirmadaPor ? { execucaoId: String(doc._id), confirmadaPor: String(doc.confirmadaPor) } : { evolucaoId: String(doc._id) }),
    pacienteId: String(doc.pacienteId), executanteId: String(doc.executanteId),
    agendamentoId: doc.agendamentoId ? String(doc.agendamentoId) : null, modalidade: doc.modalidade,
    dataRealizacao: doc.dataRealizacao, fuso, confirmadaEm: doc.confirmadaEm
  };
  if (!detalhar) return resumo;
  return {
    ...resumo, ...(doc.assinadaEm && { assinadaEm: doc.assinadaEm }),
    ...(doc.credencialExecutante && { credencialExecutante: doc.credencialExecutante }),
    itens: doc.itens.map(item => ({
      id: String(item._id), tabela: '22', codigoTuss: item.codigoTuss,
      horaInicial: item.horaInicial ?? null, horaFinal: item.horaFinal ?? null
    }))
  };
}

const idDaOrigem = origem => String(origem.execucaoId ?? origem.evolucaoId);

async function registrarExecucaoDaAgenda(agenda, usuarioId, sessaoMongo, horarioRealizado, executante) {
  if (!await indicesUnicosDisponiveis(ExecucaoAssistencial)) {
    throw new ErroExecucao(503, 'EXECUCAO_INDICE_INDISPONIVEL', 'A confirmação está temporariamente indisponível.');
  }
  const agora = new Date();
  const data = diaDaAgenda(agenda.appointmentDate);
  const inicio = horarioRealizado ? interpretarDataAgendamento(data + 'T' + horarioRealizado.inicio) : agenda.appointmentDate;
  const fim = horarioRealizado ? interpretarDataAgendamento(data + 'T' + horarioRealizado.fim)
    : new Date(inicio.getTime() + (agenda.durationMinutes || duracaoMinutos) * 60_000);
  if (fim > agora || fim <= inicio || data !== diaDaAgenda(fim)) {
    throw new ErroExecucao(422, 'EXECUCAO_HORARIO_INCOMPATIVEL', 'Informe um intervalo já realizado no mesmo dia do atendimento.');
  }
  const credencialExecutante = executante && Object.fromEntries(Object.entries({
    name: executante.name, conselhoProfissional: executante.conselhoProfissional, conselhoUf: executante.conselhoUf,
    numeroRegistroProfissional: numeroRegistroParaTiss(executante), cboTiss: executante.cboTiss
  }).filter(([, valor]) => Boolean(valor)));
  const [doc] = await ExecucaoAssistencial.create([{
    clinicaId: agenda.clinicaId, pacienteId: agenda.patientId, executanteId: agenda.profissionalId,
    agendamentoId: agenda._id, modalidade: 'convenio', dataRealizacao: data,
    confirmadaPor: usuarioId, confirmadaEm: agora, statusAgendaAnterior: agenda.status, credencialExecutante,
    itens: [{ codigoTuss: agenda.convenio.codigoTuss, horaInicial: relogio.format(inicio), horaFinal: relogio.format(fim) }]
  }], { session: sessaoMongo });
  return dadosExecucao(doc);
}

function assinaturaAtiva(filtro) {
  return {
    ...filtro, canceled: { $ne: true }, 'signingRecord.completed': true
  };
}

function procurarExecucao(filtro, sessaoMongo) {
  const query = ExecucaoAssistencial.findOne(filtro).read('primary');
  if (sessaoMongo) query.session(sessaoMongo);
  return query.lean();
}

async function estornarRegistroDaAgenda(clinicaId, agendamentoId, execucaoId, usuarioId, sessaoMongo) {
  const resultado = await ExecucaoAssistencial.updateOne({
    _id: execucaoId, clinicaId, agendamentoId, confirmadaPor: { $exists: true }, estorno: { $exists: false }
  }, {
    $set: { estorno: { agendamentoId, usuarioId, em: new Date() } }, $unset: { agendamentoId: 1 }
  }, { session: sessaoMongo, runValidators: true });
  if (resultado.modifiedCount !== 1) throw new ErroExecucao(409, 'EXECUCAO_ORIGEM_INATIVA', 'A confirmação mudou ou já foi desfeita.');
}

function conferirRepeticao(anterior, entrada) {
  const codigos = itens => itens.map(({ codigoTuss, horaInicial, horaFinal }) => [codigoTuss, horaInicial ?? null, horaFinal ?? null]);
  if (anterior.modalidade !== entrada.modalidade || anterior.dataRealizacao !== entrada.dataRealizacao ||
    String(anterior.agendamentoId ?? '') !== (entrada.agendamentoId ?? '') ||
    JSON.stringify(codigos(anterior.itens)) !== JSON.stringify(codigos(entrada.itens))) {
    throw new ErroExecucao(409, 'EXECUCAO_JA_CONFIRMADA', 'Já existe uma confirmação para esta evolução.');
  }
  return { criado: false, dados: dadosExecucao(anterior) };
}

async function confirmarExecucao({ clinicaId, executanteId }, { pacienteId, evolucaoId }, entrada) {
  const [paciente, evolucao, clinica] = await Promise.all([
    Patient.findOne({ _id: pacienteId, clinicaId }).select('_id').read('primary').lean(),
    Evolution.findOne(assinaturaAtiva({ _id: evolucaoId, patientId: pacienteId, belongsTo: executanteId, clinicaId }))
      .select('signingRecord.completedAt agendamentoId').read('primary').lean(),
    Clinica.findOne({ _id: clinicaId }).select('_id').read('primary').lean()
  ]);
  const assinadaEm = evolucao?.signingRecord?.completedAt;
  if (!paciente || !clinica || !(assinadaEm instanceof Date) || !Number.isFinite(assinadaEm.getTime())) {
    throw new ErroExecucao(404, 'EXECUCAO_ORIGEM_INDISPONIVEL', 'Evolução assinada do paciente indisponível.');
  }
  if (evolucao.agendamentoId && String(evolucao.agendamentoId) !== entrada.agendamentoId) {
    throw new ErroExecucao(422, 'EXECUCAO_AGENDAMENTO_INCOMPATIVEL', 'Use o atendimento vinculado à evolução.');
  }
  const escopo = { _id: evolucaoId, clinicaId, pacienteId, executanteId, assinadaEm };
  const anterior = await procurarExecucao(escopo);
  if (anterior) return conferirRepeticao(anterior, entrada);

  if (entrada.dataRealizacao > calendario.format(new Date())) {
    throw new ErroExecucao(422, 'EXECUCAO_DATA_FUTURA', 'Informe a data em que o procedimento foi realizado.');
  }
  if (entrada.dataRealizacao > calendario.format(assinadaEm)) {
    throw new ErroExecucao(422, 'EXECUCAO_DATA_APOS_ASSINATURA', 'A realização deve estar dentro do período documentado pela evolução.');
  }
  if (entrada.agendamentoId) {
    if (!await indicesUnicosDisponiveis(ExecucaoAssistencial)) {
      throw new ErroExecucao(503, 'EXECUCAO_INDICE_INDISPONIVEL', 'O vínculo com agenda está temporariamente indisponível.');
    }
    const agenda = await buscarAgendamentoClinico({ clinicaId, pacienteId, executanteId }, entrada.agendamentoId)
      .select('appointmentDate convenio').lean();
    if (!(agenda?.appointmentDate instanceof Date) || !Number.isFinite(agenda.appointmentDate.getTime()) ||
      calendario.format(agenda.appointmentDate) !== entrada.dataRealizacao) {
      throw new ErroExecucao(422, 'EXECUCAO_AGENDAMENTO_INCOMPATIVEL', 'Agendamento indisponível para esse paciente, profissional e data.');
    }
    if (evolucao.agendamentoId && entrada.modalidade !== (agenda.convenio ? 'convenio' : 'particular')) {
      throw new ErroExecucao(422, 'EXECUCAO_MODALIDADE_INCOMPATIVEL', 'A modalidade deve corresponder ao atendimento vinculado.');
    }
    if (agenda.convenio) {
      const confirmadaNaAgenda = await procurarExecucao({
        clinicaId, pacienteId, executanteId, agendamentoId: entrada.agendamentoId, confirmadaPor: { $exists: true }
      });
      if (confirmadaNaAgenda) return { criado: false, dados: dadosExecucao(confirmadaNaAgenda) };
    }
    if (agenda.convenio && entrada.itens.filter(item => item.codigoTuss === agenda.convenio.codigoTuss).length > 1) {
      throw new ErroExecucao(422, 'EXECUCAO_PROCEDIMENTO_DUPLICADO', 'O procedimento autorizado pode ser confirmado uma vez por atendimento.');
    }
  }

  try {
    const doc = await ExecucaoAssistencial.create({ ...entrada, ...escopo });
    return { criado: true, dados: dadosExecucao(doc) };
  } catch (error) {
    if (error.code !== 11000) throw error;
    const repetido = await procurarExecucao(escopo);
    if (repetido) return conferirRepeticao(repetido, entrada);
    if (error.keyPattern?.agendamentoId) {
      throw new ErroExecucao(409, 'EXECUCAO_AGENDAMENTO_JA_VINCULADO', 'Use a confirmação já vinculada a este agendamento.');
    }
    throw new ErroExecucao(409, 'EXECUCAO_JA_CONFIRMADA', 'Já existe uma confirmação para esta evolução.');
  }
}

async function listarExecucoesConvenio(clinicaId, { cursor, limite, pacienteId, data, recentes = false }) {
  const filtro = {
    clinicaId, modalidade: 'convenio', estorno: { $exists: false }, ...(pacienteId ? { pacienteId } : {}),
    ...(cursor ? { _id: { [recentes ? '$lt' : '$gt']: cursor } } : {}), ...(data ? { dataRealizacao: data } : {})
  };
  const docs = await ExecucaoAssistencial.find(filtro).sort({ _id: recentes ? -1 : 1 }).limit(limite + 1)
    .select('_id pacienteId executanteId dataRealizacao agendamentoId modalidade confirmadaEm assinadaEm confirmadaPor').read('primary').lean();
  const pagina = docs.slice(0, limite);
  const registros = pagina.map(doc => ({ ...dadosExecucao(doc, false), assinadaEm: doc.assinadaEm }));
  const ativas = await identificarOrigensAtivas(clinicaId, registros);
  const itens = registros.map(({ assinadaEm, ...doc }) => ativas.has(idDaOrigem(doc))
    ? { ...doc, origemAtiva: true } : { ...(doc.execucaoId ? { execucaoId: doc.execucaoId } : { evolucaoId: doc.evolucaoId }), origemAtiva: false });
  return { itens, proximoCursor: docs.length > limite ? idDaOrigem(itens.at(-1)) : null };
}

async function consultarExecucaoClinica({ clinicaId, executanteId }, { pacienteId, evolucaoId }) {
  const doc = await procurarExecucao({ _id: evolucaoId, clinicaId, pacienteId, executanteId });
  if (!doc) throw new ErroExecucao(404, 'EXECUCAO_NAO_ENCONTRADA', 'Confirmação de procedimentos ainda não registrada.');
  return dadosExecucao(doc);
}

async function identificarOrigensAtivas(clinicaId, registros) {
  if (!registros.length) return new Set();
  const pacientesIds = [...new Set(registros.map(doc => doc.pacienteId))];
  const executantesIds = [...new Set(registros.map(doc => doc.executanteId))];
  const evolucoesIds = [...new Set(registros.map(doc => doc.evolucaoId).filter(Boolean))];
  const execucoesIds = [...new Set(registros.map(doc => doc.execucaoId).filter(Boolean))];
  const [evolucoes, execucoes, pacientes, executantes, clinica] = await Promise.all([
    evolucoesIds.length ? Evolution.find(assinaturaAtiva({ clinicaId, _id: { $in: evolucoesIds } }))
      .select('patientId belongsTo signingRecord.completedAt').read('primary').lean() : [],
    execucoesIds.length ? ExecucaoAssistencial.find({
      _id: { $in: execucoesIds }, clinicaId, estorno: { $exists: false }, confirmadaPor: { $exists: true }
    }).select('pacienteId executanteId confirmadaEm').read('primary').lean() : [],
    Patient.find({ clinicaId, _id: { $in: pacientesIds } }).select('_id').read('primary').lean(),
    User.find({ clinicaId, _id: { $in: executantesIds } }).select('_id').read('primary').lean(),
    Clinica.findOne({ _id: clinicaId }).select('_id').read('primary').lean()
  ]);
  if (!clinica) return new Set();
  const porId = new Map(evolucoes.map(doc => [String(doc._id), doc]));
  const porExecucao = new Map(execucoes.map(doc => [String(doc._id), doc]));
  const pacientesDaClinica = new Set(pacientes.map(doc => String(doc._id)));
  const executantesDaClinica = new Set(executantes.map(doc => String(doc._id)));
  const ativas = registros.filter(({ evolucaoId, execucaoId, pacienteId, executanteId, assinadaEm, confirmadaEm }) => {
    if (!pacientesDaClinica.has(pacienteId) || !executantesDaClinica.has(executanteId)) return false;
    if (execucaoId) {
      const execucao = porExecucao.get(execucaoId);
      return execucao && String(execucao.pacienteId) === pacienteId && String(execucao.executanteId) === executanteId &&
        execucao.confirmadaEm?.getTime() === confirmadaEm?.getTime();
    }
    const evolucao = porId.get(evolucaoId);
    return evolucao && String(evolucao.patientId) === pacienteId && String(evolucao.belongsTo) === executanteId &&
      assinadaEm instanceof Date && evolucao.signingRecord?.completedAt?.getTime() === assinadaEm.getTime();
  });
  return new Set(ativas.map(idDaOrigem));
}

async function exigirAssinaturaAtiva(clinicaId, { evolucaoId, pacienteId, executanteId, assinadaEm }, sessaoMongo) {
  const query = Evolution.findOne(assinaturaAtiva({
    _id: evolucaoId, patientId: pacienteId, belongsTo: executanteId, clinicaId, 'signingRecord.completedAt': assinadaEm
  })).select('_id').read('primary');
  if (sessaoMongo) query.session(sessaoMongo);
  const ativa = await query.lean();
  if (!ativa) throw new ErroExecucao(409, 'EXECUCAO_ORIGEM_INATIVA', 'A origem clínica da execução foi alterada ou cancelada.');
}

async function resguardarAssinaturaParaEmissao(clinicaId, origem, emissaoId, sessaoMongo) {
  if (origem.execucaoId) {
    // Estorno e fechamento escrevem na mesma guarda da clínica dentro da transação.
    await obterExecucaoConvenio(clinicaId, origem.execucaoId, sessaoMongo);
    return;
  }
  const { evolucaoId, pacienteId, executanteId, assinadaEm } = origem;
  const gravado = await Evolution.updateOne(assinaturaAtiva({
    _id: evolucaoId, patientId: pacienteId, belongsTo: executanteId, clinicaId, 'signingRecord.completedAt': assinadaEm
  }), { $set: { tissEmissaoGuard: emissaoId } }, { session: sessaoMongo, timestamps: false });
  if (gravado.matchedCount !== 1) throw new ErroExecucao(409, 'EXECUCAO_ORIGEM_INATIVA', 'A origem clínica da execução foi alterada ou cancelada.');
}

async function obterExecucaoConvenio(clinicaId, origemId, sessaoMongo) {
  const doc = await procurarExecucao({ _id: origemId, clinicaId, modalidade: 'convenio' }, sessaoMongo);
  if (!doc || doc.estorno) throw new ErroExecucao(404, 'EXECUCAO_NAO_ENCONTRADA', 'Execução de convênio indisponível.');
  const dados = dadosExecucao(doc);
  if (!dados.execucaoId) await exigirAssinaturaAtiva(clinicaId, dados, sessaoMongo);
  return dados;
}

module.exports = {
  escopoAgendaClinica, buscarAgendamentoClinico, idDaOrigem, registrarExecucaoDaAgenda, estornarRegistroDaAgenda, procurarExecucao,
  dadosExecucao,
  consultarExecucaoClinica, profissionalPodeConfirmarExecucao,
  ErroExecucao, confirmarExecucao, listarExecucoesConvenio, identificarOrigensAtivas, obterExecucaoConvenio,
  exigirAssinaturaAtiva, resguardarAssinaturaParaEmissao
};
