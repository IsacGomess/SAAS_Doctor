const Patient = require('./patient.model.js');
const Evolution = require('./evolution.model.js');
const Appointment = require('../appointments/appointment.model.js');
const User = require('../users/user.model.js');
const Clinica = require('../clinics/clinic.model.js');
const indicesUnicosDisponiveis = require('../../shared/indices-unicos.js');
const { ExecucaoAssistencial } = require('./execucao.model.js');

const fuso = 'America/Recife';
const calendario = new Intl.DateTimeFormat('en-CA', { timeZone: fuso, year: 'numeric', month: '2-digit', day: '2-digit' });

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

function dadosExecucao(doc, detalhar = true) {
  const resumo = {
    evolucaoId: String(doc._id), pacienteId: String(doc.pacienteId), executanteId: String(doc.executanteId),
    agendamentoId: doc.agendamentoId ? String(doc.agendamentoId) : null, modalidade: doc.modalidade,
    dataRealizacao: doc.dataRealizacao, fuso, confirmadaEm: doc.confirmadaEm
  };
  if (!detalhar) return resumo;
  return {
    ...resumo, assinadaEm: doc.assinadaEm,
    itens: doc.itens.map(item => ({
      id: String(item._id), tabela: '22', codigoTuss: item.codigoTuss,
      horaInicial: item.horaInicial ?? null, horaFinal: item.horaFinal ?? null
    }))
  };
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
      .select('signingRecord.completedAt').read('primary').lean(),
    Clinica.findOne({ _id: clinicaId }).select('_id').read('primary').lean()
  ]);
  const assinadaEm = evolucao?.signingRecord?.completedAt;
  if (!paciente || !clinica || !(assinadaEm instanceof Date) || !Number.isFinite(assinadaEm.getTime())) {
    throw new ErroExecucao(404, 'EXECUCAO_ORIGEM_INDISPONIVEL', 'Evolução assinada do paciente indisponível.');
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
    const agenda = await Appointment.findOne({
      _id: entrada.agendamentoId, clinicaId, patientId: pacienteId, profissionalId: executanteId,
      status: { $in: ['agendado', 'confirmado', 'atendido'] }
    }).select('appointmentDate').read('primary').lean();
    if (!(agenda?.appointmentDate instanceof Date) || !Number.isFinite(agenda.appointmentDate.getTime()) ||
      calendario.format(agenda.appointmentDate) !== entrada.dataRealizacao) {
      throw new ErroExecucao(422, 'EXECUCAO_AGENDAMENTO_INCOMPATIVEL', 'Agendamento indisponível para esse paciente, profissional e data.');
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
    clinicaId, modalidade: 'convenio', ...(pacienteId ? { pacienteId } : {}),
    ...(cursor ? { _id: { [recentes ? '$lt' : '$gt']: cursor } } : {}), ...(data ? { dataRealizacao: data } : {})
  };
  const docs = await ExecucaoAssistencial.find(filtro).sort({ _id: recentes ? -1 : 1 }).limit(limite + 1)
    .select('_id pacienteId executanteId dataRealizacao agendamentoId modalidade confirmadaEm assinadaEm').read('primary').lean();
  const pagina = docs.slice(0, limite);
  const registros = pagina.map(doc => ({ ...dadosExecucao(doc, false), assinadaEm: doc.assinadaEm }));
  const ativas = await identificarOrigensAtivas(clinicaId, registros);
  const itens = registros.map(({ assinadaEm, ...doc }) => ativas.has(doc.evolucaoId)
    ? { ...doc, origemAtiva: true } : { evolucaoId: doc.evolucaoId, origemAtiva: false });
  return { itens, proximoCursor: docs.length > limite ? itens.at(-1).evolucaoId : null };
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
  const evolucoesIds = [...new Set(registros.map(doc => doc.evolucaoId))];
  const [evolucoes, pacientes, executantes, clinica] = await Promise.all([
    Evolution.find(assinaturaAtiva({ clinicaId, _id: { $in: evolucoesIds } }))
      .select('patientId belongsTo signingRecord.completedAt').read('primary').lean(),
    Patient.find({ clinicaId, _id: { $in: pacientesIds } }).select('_id').read('primary').lean(),
    User.find({ clinicaId, _id: { $in: executantesIds } }).select('_id').read('primary').lean(),
    Clinica.findOne({ _id: clinicaId }).select('_id').read('primary').lean()
  ]);
  if (!clinica) return new Set();
  const porId = new Map(evolucoes.map(doc => [String(doc._id), doc]));
  const pacientesDaClinica = new Set(pacientes.map(doc => String(doc._id)));
  const executantesDaClinica = new Set(executantes.map(doc => String(doc._id)));
  const ativas = registros.filter(({ evolucaoId, pacienteId, executanteId, assinadaEm }) => {
    const evolucao = porId.get(evolucaoId);
    return evolucao && String(evolucao.patientId) === pacienteId && String(evolucao.belongsTo) === executanteId &&
      assinadaEm instanceof Date && evolucao.signingRecord?.completedAt?.getTime() === assinadaEm.getTime() &&
      pacientesDaClinica.has(pacienteId) && executantesDaClinica.has(executanteId);
  });
  return new Set(ativas.map(doc => doc.evolucaoId));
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
  const { evolucaoId, pacienteId, executanteId, assinadaEm } = origem;
  const gravado = await Evolution.updateOne(assinaturaAtiva({
    _id: evolucaoId, patientId: pacienteId, belongsTo: executanteId, clinicaId, 'signingRecord.completedAt': assinadaEm
  }), { $set: { tissEmissaoGuard: emissaoId } }, { session: sessaoMongo, timestamps: false });
  if (gravado.matchedCount !== 1) throw new ErroExecucao(409, 'EXECUCAO_ORIGEM_INATIVA', 'A origem clínica da execução foi alterada ou cancelada.');
}

async function obterExecucaoConvenio(clinicaId, evolucaoId, sessaoMongo) {
  const doc = await procurarExecucao({ _id: evolucaoId, clinicaId, modalidade: 'convenio' }, sessaoMongo);
  if (!doc) throw new ErroExecucao(404, 'EXECUCAO_NAO_ENCONTRADA', 'Execução de convênio indisponível.');
  const dados = dadosExecucao(doc);
  await exigirAssinaturaAtiva(clinicaId, dados, sessaoMongo);
  return dados;
}

module.exports = {
  consultarExecucaoClinica, profissionalPodeConfirmarExecucao,
  ErroExecucao, confirmarExecucao, listarExecucoesConvenio, identificarOrigensAtivas, obterExecucaoConvenio,
  exigirAssinaturaAtiva, resguardarAssinaturaParaEmissao
};
