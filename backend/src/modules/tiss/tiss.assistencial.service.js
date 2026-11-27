const Patient = require('../patients/patient.model.js');
const User = require('../users/user.model.js');
const Clinica = require('../clinics/clinic.model.js');
const { ErroExecucao, identificarOrigensAtivas, obterExecucaoConvenio, exigirAssinaturaAtiva } = require('../patients/execucao.service.js');
const { ErroTiss } = require('./tiss.service.js');

function propagarErro(error) {
  if (!(error instanceof ErroExecucao)) throw error;
  throw new ErroTiss(error.status, 'TISS_' + error.code, error.message);
}

async function consultarExecucao(clinicaId, evolucaoId) {
  const execucao = await obterExecucaoConvenio(clinicaId, evolucaoId).catch(propagarErro);
  const [paciente, executante, clinica] = await Promise.all([
    Patient.findOne({ _id: execucao.pacienteId, clinicaId }).select('name').read('primary').lean(),
    User.findOne({ _id: execucao.executanteId, clinicaId })
      .select('name conselhoProfissional numeroRegistroProfissional conselhoUf').read('primary').lean(),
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
      numeroConselho: executante.numeroRegistroProfissional ?? null, uf: executante.conselhoUf ?? null
    },
    clinica: { id: String(clinica._id), nome: clinica.name }
  };
}

function revalidarAssinatura(clinicaId, execucao) {
  return exigirAssinaturaAtiva(clinicaId, execucao).catch(propagarErro);
}

module.exports = { consultarExecucao, identificarOrigensAtivas, revalidarAssinatura };
