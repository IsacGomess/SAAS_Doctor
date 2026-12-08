const { z } = require('zod');
const Appointment = require('../appointments/appointment.model.js');
const { diaDaAgenda, comecoDoDia } = require('../appointments/appointment.horarios.js');
const completarNomesDeAgenda = require('../tiss/tiss.agenda.nomes.js');
const { saldoPlanejado } = require('../tiss/tiss.autorizacao.service.js');
const { ExecucaoAssistencial } = require('./execucao.model.js');
const { buscarAgendamentoClinico, escopoAgendaClinica, profissionalPodeConfirmarExecucao } = require('./execucao.service.js');

const id = z.string().regex(/^[a-f0-9]{24}$/i);
const consulta = z.strictObject({ agendamento: id.optional() });
const campos = 'patientId appointmentDate status convenio';

async function contextoAtendimento(req, res) {
  res.set('Cache-Control', 'private, no-store');
  if (!profissionalPodeConfirmarExecucao(req.clinicaId, req.user)) {
    return res.status(403).json({ success: false, message: 'A consulta exige profissional da clínica.' });
  }
  const paciente = id.safeParse(req.params.patientId);
  const entrada = consulta.safeParse(req.query);
  if (!paciente.success || !entrada.success) {
    return res.status(400).json({ success: false, message: 'Confira os dados do atendimento.' });
  }
  const contexto = { clinicaId: req.clinicaId, pacienteId: paciente.data, executanteId: req.userId };
  const { agendamento } = entrada.data;
  const hoje = diaDaAgenda(new Date());
  const amanha = new Date(comecoDoDia(hoje).getTime() + 86_400_000);
  if (!agendamento) {
    const agendas = await Appointment.find({
      ...escopoAgendaClinica(contexto), appointmentDate: { $lt: amanha }
    }).select(campos).sort({ appointmentDate: -1 }).limit(20).read('primary').lean();
    await completarNomesDeAgenda(req.clinicaId, agendas).catch(() => {});
    return res.json({ success: true, data: agendas.map(resumoAgenda) });
  }
  const agenda = await buscarAgendamentoClinico(contexto, agendamento).select(campos).lean();
  if (!agenda) return res.status(404).json({ success: false, message: 'Atendimento indisponível para este profissional e paciente.' });
  await completarNomesDeAgenda(req.clinicaId, [agenda]).catch(() => {});
  const execucao = await ExecucaoAssistencial.findOne({
    clinicaId: contexto.clinicaId, pacienteId: contexto.pacienteId, agendamentoId: agenda._id
  }).select('_id confirmadaPor').read('primary').lean();
  const data = diaDaAgenda(agenda.appointmentDate);
  const saldo = agenda.convenio?.autorizacaoId
    ? await saldoPlanejado(contexto, agenda.convenio, data).catch(() => null) : null;
  if (saldo) {
    const agendamentos = await Appointment.find({
      clinicaId: contexto.clinicaId, patientId: contexto.pacienteId, status: { $ne: 'cancelado' },
      'convenio.autorizacaoId': agenda.convenio.autorizacaoId, 'convenio.codigoTuss': agenda.convenio.codigoTuss
    }).select('_id').read('primary').lean();
    const ids = agendamentos.map(item => item._id);
    const confirmados = await ExecucaoAssistencial.countDocuments({
      clinicaId: contexto.clinicaId, pacienteId: contexto.pacienteId, agendamentoId: { $in: ids }
    }).read('primary');
    saldo.agendadas = ids.length - confirmados;
  }
  return res.json({ success: true, data: { ...resumoAgenda(agenda), saldo,
    execucaoConfirmada: Boolean(execucao), evolucaoConfirmadaId: execucao && !execucao.confirmadaPor ? execucao._id : null } });
}

function resumoAgenda(agenda) {
  const plano = agenda.convenio;
  return {
    id: agenda._id, horario: agenda.appointmentDate, data: diaDaAgenda(agenda.appointmentDate), status: agenda.status,
    convenio: plano ? { nome: plano.nome, procedimentoNome: plano.procedimentoNome, codigoTuss: plano.codigoTuss,
      exigeAutorizacao: Boolean(plano.autorizacaoId) } : null
  };
}

module.exports = contextoAtendimento;
