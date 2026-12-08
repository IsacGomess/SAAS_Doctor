const Appointment = require('../appointments/appointment.model.js');
const User = require('../users/user.model.js');
const { ExecucaoAssistencial } = require('../patients/execucao.model.js');
const { ConvenioOperadora, OperadoraTiss } = require('./tiss.models.js');

async function contextoFila(clinicaId) {
  const [idsOperadoras, profissionais, atendimentos, execucoes] = await Promise.all([
    ConvenioOperadora.distinct('operadoraId', { clinicaId }).read('primary'),
    User.find({ clinicaId, isActive: true, role: { $ne: 'recepcionista' } }).select('name').read('primary').lean(),
    Appointment.exists({ clinicaId, 'convenio.codigoTuss': { $exists: true }, status: { $ne: 'cancelado' } }).read('primary'),
    ExecucaoAssistencial.exists({ clinicaId, modalidade: 'convenio' }).read('primary')
  ]);
  const operadoras = idsOperadoras.length ? await OperadoraTiss.find({ _id: { $in: idsOperadoras } })
    .select('nome').read('primary').lean() : [];
  return {
    operadoras: operadoras.map(({ _id, nome }) => [String(_id), nome]),
    profissionais: profissionais.map(({ _id, name }) => [String(_id), name]),
    temAgendamentosConvenio: Boolean(atendimentos),
    temExecucoesConvenio: Boolean(execucoes)
  };
}

module.exports = contextoFila;
