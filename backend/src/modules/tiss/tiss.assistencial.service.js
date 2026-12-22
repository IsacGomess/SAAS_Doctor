const Patient = require('../patients/patient.model.js');
const User = require('../users/user.model.js');
const { numeroRegistroParaTiss } = require('../users/user.credenciais.js');
const Clinica = require('../clinics/clinic.model.js');
const Appointment = require('../appointments/appointment.model.js');
const { diaDaAgenda } = require('../appointments/appointment.horarios.js');
const { ExecucaoAssistencial } = require('../patients/execucao.model.js');
const { AutorizacaoTiss } = require('./tiss.autorizacao.model.js');
const { ErroExecucao, listarExecucoesConvenio, identificarOrigensAtivas, obterExecucaoConvenio, exigirAssinaturaAtiva,
  idDaOrigem } = require('../patients/execucao.service.js');
const { ErroTiss } = require('./tiss.service.js');
const completarNomesDeAgenda = require('./tiss.agenda.nomes.js');

function propagarErro(error) {
  if (!(error instanceof ErroExecucao)) throw error;
  throw new ErroTiss(error.status, 'TISS_' + error.code, error.message);
}

async function consultarExecucao(clinicaId, origemId, sessaoMongo) {
  const execucao = await obterExecucaoConvenio(clinicaId, origemId, sessaoMongo).catch(propagarErro);
  const [paciente, executante, clinica] = await Promise.all([
    Patient.findOne({ _id: execucao.pacienteId, clinicaId }).select('name').read('primary').lean(),
    User.findOne({ _id: execucao.executanteId, clinicaId })
      .select('name conselhoProfissional registroProf numeroRegistroProfissional conselhoUf').read('primary').lean(),
    Clinica.findOne({ _id: clinicaId }).select('name').read('primary').lean()
  ]);
  if (!paciente || !executante || !clinica) {
    throw new ErroTiss(404, 'TISS_REFERENCIA_ASSISTENCIAL_INDISPONIVEL', 'Paciente, executante ou clínica indisponível para esta execução.');
  }
  return {
    ...execucao,
    beneficiario: { id: String(paciente._id), nome: paciente.name },
    executante: {
      id: String(executante._id), nome: executante.name, conselho: executante.conselhoProfissional ?? null,
      numeroConselho: numeroRegistroParaTiss(executante), uf: executante.conselhoUf ?? null
    },
    clinica: { id: String(clinica._id), nome: clinica.name }
  };
}

function revalidarAssinatura(clinicaId, execucao, sessaoMongo) {
  return exigirAssinaturaAtiva(clinicaId, execucao, sessaoMongo).catch(propagarErro);
}

async function listarExecucoesPendentes(clinicaId, filtros) {
  const pagina = await listarExecucoesConvenio(clinicaId, { ...filtros, recentes: true });
  const ativas = pagina.itens.filter(item => item.origemAtiva);
  if (!ativas.length) return { itens: [], proximoCursor: pagina.proximoCursor };
  const [execucoes, agendas, pacientes] = await Promise.all([
    ExecucaoAssistencial.find({ clinicaId, _id: { $in: ativas.map(idDaOrigem) } })
      .select('itens').read('primary').lean(),
    Appointment.find({ clinicaId, _id: { $in: ativas.map(item => item.agendamentoId).filter(Boolean) }, status: { $ne: 'cancelado' } })
      .select('patientId profissionalId appointmentDate convenio').read('primary').lean(),
    Patient.find({ clinicaId, _id: { $in: ativas.map(item => item.pacienteId) } }).select('name').read('primary').lean()
  ]);
  const detalhes = new Map(execucoes.map(doc => [String(doc._id), doc.itens]));
  await completarNomesDeAgenda(clinicaId, agendas).catch(() => {});
  const planos = new Map(agendas.map(doc => [String(doc._id), doc]));
  const nomes = new Map(pacientes.map(doc => [String(doc._id), doc.name]));
  const chaves = execucoes.flatMap(doc => doc.itens.map(item => `execucao:assistencial:${doc._id}:${item._id}`));
  const vinculadas = new Set(chaves.length
    ? await AutorizacaoTiss.distinct('chavesUnicas', { clinicaId, chavesUnicas: { $in: chaves } }).read('primary') : []);
  const itens = ativas.flatMap(execucao => {
    const origemId = idDaOrigem(execucao);
    const agenda = planos.get(execucao.agendamentoId);
    const plano = String(agenda?.patientId) === execucao.pacienteId && String(agenda?.profissionalId) === execucao.executanteId &&
      agenda.appointmentDate && diaDaAgenda(agenda.appointmentDate) === execucao.dataRealizacao
      ? agenda.convenio : null;
    return (detalhes.get(origemId) ?? []).filter(item =>
      !vinculadas.has(`execucao:assistencial:${origemId}:${item._id}`)).map(item => ({
      ...(execucao.execucaoId ? { execucaoId: origemId } : { evolucaoId: origemId }),
      pacienteId: execucao.pacienteId, pacienteNome: nomes.get(execucao.pacienteId),
      executanteId: execucao.executanteId, operadoraId: plano?.operadoraId ? String(plano.operadoraId) : null,
      dataRealizacao: execucao.dataRealizacao, itemId: String(item._id), codigoTuss: item.codigoTuss,
      codigoCobertura: plano?.codigoCobertura ?? null,
      autorizacaoId: plano?.codigoTuss === item.codigoTuss && plano.autorizacaoId ? String(plano.autorizacaoId) : null,
      dispensaPlanejada: Boolean(plano?.codigoTuss === item.codigoTuss && plano.solicitanteId && !plano.autorizacaoId)
    }));
  });
  return { itens, proximoCursor: pagina.proximoCursor };
}

module.exports = { consultarExecucao, identificarOrigensAtivas, revalidarAssinatura, listarExecucoesPendentes };
