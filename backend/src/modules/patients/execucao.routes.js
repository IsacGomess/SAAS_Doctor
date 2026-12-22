const { z } = require('zod');
const { codigoProcedimento, horario, limiteItens } = require('./execucao.model.js');
const { ErroExecucao, confirmarExecucao, consultarExecucaoClinica, profissionalPodeConfirmarExecucao } = require('./execucao.service.js');
const { encaminharExecucaoPlanejada } = require('../tiss/tiss.encaminhamento.js');

const id = z.string().regex(/^[a-f0-9]{24}$/i).transform(value => value.toLowerCase());
const parametros = z.object({ patientId: id, evolucaoId: id });
const hora = z.string().regex(horario);
const corpo = z.strictObject({
  modalidade: z.enum(['particular', 'convenio']),
  dataRealizacao: z.iso.date().refine(data => !data.startsWith('0000-')),
  agendamentoId: id.optional(),
  itens: z.array(z.strictObject({
    codigoTuss: z.string().regex(codigoProcedimento), horaInicial: hora.optional(), horaFinal: hora.optional()
  }).refine(item => (!item.horaInicial && !item.horaFinal) || (item.horaInicial && item.horaFinal >= item.horaInicial)))
    .min(1).max(limiteItens)
});

async function atenderExecucao(req, res) {
  res.set('Cache-Control', 'private, no-store');
  if (!profissionalPodeConfirmarExecucao(req.clinicaId, req.user)) {
    return res.status(403).json({ success: false, code: 'EXECUCAO_ACESSO_NEGADO', message: 'A confirmação exige profissional da clínica.' });
  }
  const params = parametros.safeParse(req.params);
  const entrada = req.method === 'GET' ? null : corpo.safeParse(req.body);
  if (!params.success || (entrada && !entrada.success)) {
    return res.status(400).json({ success: false, code: 'EXECUCAO_ENTRADA_INVALIDA', message: 'Confira os dados de execução.' });
  }

  const { patientId: pacienteId, evolucaoId } = params.data;
  const contexto = { clinicaId: String(req.clinicaId), executanteId: String(req.userId) };
  try {
    if (!entrada) {
      const dados = await consultarExecucaoClinica(contexto, { pacienteId, evolucaoId });
      return res.json({ success: true, data: dados });
    }
    const { criado, dados } = await confirmarExecucao(contexto, { pacienteId, evolucaoId }, entrada.data);
    if (dados.modalidade === 'convenio' && !dados.execucaoId && process.env.TISS_ENABLED === 'true') {
      const pendencias = dados.agendamentoId ? await encaminharExecucaoPlanejada(contexto, dados).catch(() => {
        console.error('[TISS] Falha ao consultar o planejamento da execução.');
        return ['O envio está pendente. A equipe de faturamento pode tentar novamente na fila.'];
      }) : ['A equipe de faturamento deve vincular a execução à autorização aplicável.'];
      dados.encaminhamento = { pendencias };
    }
    return res.status(criado ? 201 : 200).json({ success: true, data: dados });
  } catch (error) {
    if (error instanceof ErroExecucao) {
      return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    }
    return res.status(500).json({ success: false, code: 'EXECUCAO_INDISPONIVEL', message: 'Confirmação da execução indisponível.' });
  }
}

module.exports = atenderExecucao;
