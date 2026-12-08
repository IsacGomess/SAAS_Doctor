const Convenio = require('../convenios/convenio.model.js');
const { diaDaAgenda } = require('../appointments/appointment.horarios.js');
const { CoberturaPacienteTiss, OperadoraTiss, ContratoTissVersao } = require('./tiss.models.js');
const { AutorizacaoTiss } = require('./tiss.autorizacao.model.js');
const { consultarTermosTuss } = require('./tiss.config.service.js');

// Projeção para agendamentos anteriores ao registro dos nomes. A ausência de uma
// referência comercial não impede a leitura da agenda ou do prontuário.
async function completarNomesDeAgenda(clinicaId, agendas) {
  const antigas = agendas.filter(({ convenio }) => convenio && (!convenio.nome || !convenio.procedimentoNome || !convenio.operadoraId));
  if (!clinicaId || !antigas.length) return;
  const [autorizacoes, coberturas] = await Promise.all([
    AutorizacaoTiss.find({ clinicaId, _id: { $in: antigas.map(item => item.convenio.autorizacaoId).filter(Boolean) } })
      .select('operadoraId catalogoTussVersao').read('primary').lean(),
    CoberturaPacienteTiss.find({ clinicaId, $or: antigas.map(item => ({
      pacienteId: item.patientId?._id ?? item.patientId, codigo: item.convenio.codigoCobertura
    })) }).select('pacienteId codigo convenioId codigoContrato vigencia').sort({ versao: -1 }).read('primary').lean()
  ]);
  const contratos = await ContratoTissVersao.find({
    clinicaId, codigo: { $in: coberturas.map(item => item.codigoContrato).filter(Boolean) }, rascunho: { $ne: true }
  }).select('codigo operadoraId catalogoTussVersao vigencia').sort({ versao: -1 }).read('primary').lean();
  const [convenios, operadoras] = await Promise.all([
    Convenio.find({ clinicaId, _id: { $in: coberturas.map(item => item.convenioId).filter(Boolean) } })
      .select('nome').read('primary').lean(),
    OperadoraTiss.find({ _id: { $in: [...autorizacoes, ...contratos].map(item => item.operadoraId) } })
      .select('nome').read('primary').lean()
  ]);
  const porId = docs => new Map(docs.map(doc => [String(doc._id), doc]));
  const nomesConvenio = porId(convenios);
  const nomesOperadora = porId(operadoras);
  const porAutorizacao = porId(autorizacoes);
  const grupos = new Map();
  for (const item of antigas) {
    const { convenio } = item;
    const data = diaDaAgenda(item.appointmentDate);
    const naVigencia = doc => doc.vigencia?.inicio <= data && (!doc.vigencia.fim || doc.vigencia.fim > data);
    const cobertura = coberturas.find(doc => doc.codigo === convenio.codigoCobertura &&
      String(doc.pacienteId) === String(item.patientId?._id ?? item.patientId) && naVigencia(doc));
    const referencia = porAutorizacao.get(String(convenio.autorizacaoId)) ??
      contratos.find(doc => doc.codigo === cobertura?.codigoContrato && naVigencia(doc));
    convenio.operadoraId ||= referencia?.operadoraId;
    convenio.nome ||= nomesConvenio.get(String(cobertura?.convenioId))?.nome ??
      nomesOperadora.get(String(referencia?.operadoraId))?.nome;
    const versao = referencia?.catalogoTussVersao;
    if (!convenio.procedimentoNome && versao) {
      const chave = versao + ':' + data;
      if (!grupos.has(chave)) grupos.set(chave, { versao, data, planos: [] });
      grupos.get(chave).planos.push(convenio);
    }
  }
  await Promise.all([...grupos.values()].map(async ({ versao, data, planos }) => {
    const termos = await consultarTermosTuss(versao, data, planos.map(plano => plano.codigoTuss));
    const nomes = new Map(termos.map(termo => [termo.codigo, termo.termo]));
    for (const plano of planos) plano.procedimentoNome = nomes.get(plano.codigoTuss);
  }));
}

module.exports = completarNomesDeAgenda;
