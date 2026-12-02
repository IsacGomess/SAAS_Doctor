const { createHash } = require('node:crypto');
const Appointment = require('../appointments/appointment.model.js');
const { diaDaAgenda } = require('../appointments/appointment.horarios.js');
const User = require('../users/user.model.js');
const { CAPACIDADES_TISS } = require('./tiss.models.js');
const { obterCapacidades } = require('./tiss.service.js');
const { registrarSessaoAssistencial, registrarSessaoDispensada } = require('./tiss.autorizacao.service.js');

function solicitacaoDaOrigem(evolucaoId, itemId) {
  const hash = createHash('sha256').update(evolucaoId + ':' + itemId).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

async function encaminharExecucaoPlanejada({ clinicaId, executanteId }, execucao) {
  if (process.env.TISS_ENABLED !== 'true' || execucao.modalidade !== 'convenio' || !execucao.agendamentoId) return;
  const agenda = await Appointment.findOne({
    _id: execucao.agendamentoId, clinicaId, patientId: execucao.pacienteId,
    profissionalId: executanteId, status: { $ne: 'cancelado' }
  }).select('appointmentDate convenio.codigoTuss convenio.autorizacaoId convenio.solicitanteId +convenio.planejadoPor').read('primary').lean();
  const plano = agenda?.convenio;
  if (!plano?.planejadoPor || !agenda.appointmentDate || diaDaAgenda(agenda.appointmentDate) !== execucao.dataRealizacao) return;

  const [planejador, capacidades] = await Promise.all([
    User.exists({ _id: plano.planejadoPor, clinicaId, isActive: true }).read('primary'),
    obterCapacidades(clinicaId, plano.planejadoPor)
  ]);
  if (!planejador || !capacidades.includes(CAPACIDADES_TISS.leitura) || !capacidades.includes(CAPACIDADES_TISS.autorizacoes)) return;

  const contexto = { clinicaId, usuarioId: String(plano.planejadoPor), origemRegistro: 'agenda' };
  for (const item of execucao.itens) {
    if (item.codigoTuss !== plano.codigoTuss) continue;
    const entrada = {
      evolucaoId: execucao.evolucaoId, itemId: item.id, requestId: solicitacaoDaOrigem(execucao.evolucaoId, item.id)
    };
    try {
      if (plano.autorizacaoId) await registrarSessaoAssistencial(contexto, String(plano.autorizacaoId), entrada);
      else if (plano.solicitanteId) await registrarSessaoDispensada(contexto, entrada);
    } catch (erro) {
      // A confirmação já está persistida. A fila TISS permite retentar a origem com a mesma proteção contra duplicidade.
      if (!erro.status || erro.status >= 500) console.error('[TISS] Falha ao transferir item planejado.');
    }
  }
}

module.exports = { encaminharExecucaoPlanejada };
