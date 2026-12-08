const Appointment = require('./appointment.model.js');
const Patient = require('../patients/patient.model.js');
const User = require('../users/user.model.js');
const { erroAgenda, diaDaAgenda } = require('./appointment.horarios.js');
const { gravarComGuarda } = require('../tiss/tiss.emissao.guarda.js');
const { encaminharExecucaoPlanejada } = require('../tiss/tiss.encaminhamento.js');
const { saldoPlanejado, estornarSessaoDaAgenda } = require('../tiss/tiss.autorizacao.service.js');
const { profissionalPodeConfirmarExecucao, procurarExecucao, registrarExecucaoDaAgenda,
  estornarRegistroDaAgenda, dadosExecucao } = require('../patients/execucao.service.js');

async function atualizarRealizacao(escopo, usuario, estornarExecucaoId, horarioRealizado) {
  if (!escopo.clinicaId) return null;
  const inicial = await Appointment.findOne(escopo).select('convenio').read('primary').lean();
  if (!inicial?.convenio && !estornarExecucaoId && !horarioRealizado) return null;
  if (!inicial?.convenio) throw erroAgenda(404, 'Agendamento por convênio não encontrado.');
  if (process.env.TISS_ENABLED !== 'true') throw erroAgenda(503, 'A confirmação de convênio está indisponível.');

  try {
    return await gravarComGuarda(escopo.clinicaId, async sessao => {
      const agenda = await Appointment.findOne(escopo).session(sessao).read('primary').lean();
      if (!agenda?.convenio) throw erroAgenda(404, 'Agendamento por convênio não encontrado.');
      const { clinicaId, patientId: pacienteId, profissionalId: executanteId, _id: agendamentoId } = agenda;
      const usuarioId = String(usuario?.id ?? '');
      if (!usuarioId || (usuario.role !== 'administrador' &&
        !(String(executanteId) === usuarioId && profissionalPodeConfirmarExecucao(clinicaId, usuario)))) {
        throw erroAgenda(403, 'A confirmação ou correção exige o profissional responsável ou a administração da clínica.');
      }
      if (agenda.status === 'cancelado') throw erroAgenda(409, 'Agendamento cancelado. Reative-o antes de confirmar.');

      const existente = await procurarExecucao({ clinicaId, agendamentoId }, sessao);
      const consultarSaldo = () => agenda.convenio.autorizacaoId
        ? saldoPlanejado({ clinicaId, pacienteId }, agenda.convenio, diaDaAgenda(agenda.appointmentDate), sessao) : null;
      const atualizacao = { $set: { status: 'atendido' } };
      let pendencias = [];
      if (estornarExecucaoId) {
        if (!existente && !agenda.execucaoAgendaId && await procurarExecucao({
          _id: estornarExecucaoId, clinicaId, 'estorno.agendamentoId': agendamentoId
        }, sessao)) {
          return { appointment: agenda, saldo: await consultarSaldo(), pendencias };
        }
        if (!existente?.confirmadaPor || String(existente._id) !== estornarExecucaoId ||
          String(agenda.execucaoAgendaId) !== estornarExecucaoId) {
          throw erroAgenda(409, 'A confirmação mudou ou já foi desfeita. Atualize a agenda.');
        }
        const contexto = { clinicaId, usuarioId, origemRegistro: 'agenda' };
        await estornarSessaoDaAgenda(contexto, dadosExecucao(existente), sessao);
        await estornarRegistroDaAgenda(clinicaId, agendamentoId, estornarExecucaoId, usuarioId, sessao);
        atualizacao.$set.status = existente.statusAgendaAnterior;
        atualizacao.$unset = { execucaoAgendaId: 1 };
      } else if (existente) {
        if (horarioRealizado && (existente.itens[0]?.horaInicial !== horarioRealizado.inicio + ':00' ||
          existente.itens[0]?.horaFinal !== horarioRealizado.fim + ':00')) {
          throw erroAgenda(409, 'Desfaça a confirmação anterior antes de corrigir os horários realizados.');
        }
      } else {
        const paciente = await Patient.exists({ _id: pacienteId, clinicaId }).session(sessao);
        const executante = await User.findOne({ _id: executanteId, clinicaId, isActive: true, role: { $ne: 'recepcionista' } })
          .select('name conselhoProfissional conselhoUf registroProf numeroRegistroProfissional cboTiss').session(sessao).lean();
        if (!paciente || !executante) throw erroAgenda(422, 'Paciente ou profissional indisponível nesta clínica.');
        const execucao = await registrarExecucaoDaAgenda(agenda, usuarioId, sessao, horarioRealizado, executante);
        pendencias = await encaminharExecucaoPlanejada({ clinicaId, executanteId }, execucao, sessao);
        atualizacao.$set.execucaoAgendaId = execucao.execucaoId;
      }
      const appointment = await Appointment.findOneAndUpdate(escopo, atualizacao, { returnDocument: 'after', session: sessao });
      const saldo = await consultarSaldo();
      return { appointment, saldo, pendencias };
    }, { exigeTransacao: true });
  } catch (erro) {
    if (erro.code === 11000) throw erroAgenda(409, 'O atendimento foi confirmado em outra operação. Atualize a agenda.');
    throw erro;
  }
}

module.exports = atualizarRealizacao;
