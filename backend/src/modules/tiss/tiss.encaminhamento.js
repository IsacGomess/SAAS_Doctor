const { createHash } = require('node:crypto');
const Appointment = require('../appointments/appointment.model.js');
const { diaDaAgenda } = require('../appointments/appointment.horarios.js');
const User = require('../users/user.model.js');
const { CAPACIDADES_TISS } = require('./tiss.models.js');
const { AutorizacaoTiss } = require('./tiss.autorizacao.model.js');
const { obterCapacidades, ErroTiss } = require('./tiss.service.js');
const { idDaOrigem } = require('../patients/execucao.service.js');
const { registrarSessaoAssistencial, registrarSessaoDispensada } = require('./tiss.autorizacao.service.js');

function solicitacaoDaOrigem(evolucaoId, itemId) {
  const hash = createHash('sha256').update(evolucaoId + ':' + itemId).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

async function encaminharExecucaoPlanejada({ clinicaId, executanteId }, execucao, sessaoMongo) {
  if (process.env.TISS_ENABLED !== 'true' || execucao.modalidade !== 'convenio' || !execucao.agendamentoId) return;
  const consulta = Appointment.findOne({
    _id: execucao.agendamentoId, clinicaId, patientId: execucao.pacienteId,
    profissionalId: executanteId, status: { $ne: 'cancelado' }
  }).select('appointmentDate convenio.codigoTuss convenio.autorizacaoId convenio.solicitanteId +convenio.planejadoPor').read('primary');
  if (sessaoMongo) consulta.session(sessaoMongo);
  const agenda = await consulta.lean();
  const plano = agenda?.convenio;
  if (!plano || !agenda.appointmentDate || diaDaAgenda(agenda.appointmentDate) !== execucao.dataRealizacao) {
    return ['Confira o vínculo do atendimento com o plano de convênio.'];
  }

  // Na operação da agenda o ator já foi autorizado na transação. No fluxo legado,
  // o plano continua exigindo a concessão vigente de quem o cadastrou.
  if (!execucao.execucaoId) {
    if (!plano.planejadoPor) return ['Confira o vínculo do atendimento com o plano de convênio.'];
    const [planejador, capacidades] = await Promise.all([
      User.exists({ _id: plano.planejadoPor, clinicaId, isActive: true }).read('primary'),
      obterCapacidades(clinicaId, plano.planejadoPor)
    ]);
    if (!planejador || !capacidades.includes(CAPACIDADES_TISS.leitura) || !capacidades.includes(CAPACIDADES_TISS.autorizacoes)) {
      return ['A equipe de faturamento deve revisar o vínculo porque a concessão do planejador não está vigente.'];
    }
  }

  const contexto = { clinicaId, usuarioId: execucao.confirmadaPor ?? String(plano.planejadoPor), origemRegistro: 'agenda' };
  const origemId = idDaOrigem(execucao);
  const pendencias = new Set();
  for (const item of execucao.itens) {
    if (item.codigoTuss !== plano.codigoTuss) {
      pendencias.add('Há procedimento realizado diferente do previsto na agenda. A equipe de faturamento deve conferir a autorização.');
      continue;
    }
    const entrada = {
      [execucao.execucaoId ? 'execucaoId' : 'evolucaoId']: origemId, itemId: item.id, requestId: solicitacaoDaOrigem(origemId, item.id)
    };
    try {
      if (plano.autorizacaoId) await registrarSessaoAssistencial(contexto, String(plano.autorizacaoId), entrada, sessaoMongo);
      else if (plano.solicitanteId) await registrarSessaoDispensada(contexto, entrada, sessaoMongo);
      else pendencias.add('A equipe de faturamento deve conferir a autorização do procedimento.');
    } catch (erro) {
      if (sessaoMongo) {
        if (!(erro instanceof ErroTiss) || erro.status >= 500 || erro.status === 409 && erro.code !== 'TISS_SESSOES_ESGOTADAS') throw erro;
        pendencias.add(erro.message);
        continue;
      }
      if (erro.code === 'TISS_REFERENCIA_DUPLICADA' && await AutorizacaoTiss.exists({
        clinicaId, chavesUnicas: `execucao:assistencial:${origemId}:${item.id}`
      }).read('primary')) continue;
      if (erro.status && erro.status < 500) pendencias.add(erro.message);
      else {
        console.error('[TISS] Falha ao transferir item planejado.');
        pendencias.add('O envio está pendente. A equipe de faturamento pode tentar novamente na fila.');
      }
    }
  }
  return [...pendencias];
}

module.exports = { encaminharExecucaoPlanejada };
