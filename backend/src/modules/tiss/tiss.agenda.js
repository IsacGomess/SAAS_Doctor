const Convenio = require('../convenios/convenio.model.js');
const { z } = require('zod');
const { id, codigo } = require('./tiss.http.js');
const { CAPACIDADES_TISS, CoberturaPacienteTiss, OperadoraTiss, codigoTuss22 } = require('./tiss.models.js');
const { ErroTiss, obterCapacidades } = require('./tiss.service.js');
const { consultarAutorizacao, listarAutorizacoes, exigirSolicitante } = require('./tiss.autorizacao.service.js');
const { resolverCoberturaVigente, consultarTarifa, consultarTermosTuss, autorizacaoExigida, tarifaValida } = require('./tiss.config.service.js');

const planoConvenio = z.strictObject({
  codigoCobertura: codigo,
  codigoTuss: z.string().regex(codigoTuss22),
  autorizacaoId: id.optional(),
  solicitanteId: id.optional()
}).refine(plano => Boolean(plano.autorizacaoId) !== Boolean(plano.solicitanteId));
function autorizacaoCompativel(autorizacao, pacienteId, contrato, { codigoCobertura, codigoTuss }) {
  return !autorizacao.dispensada && autorizacao.pacienteId === String(pacienteId) && autorizacao.codigoCobertura === codigoCobertura &&
    autorizacao.codigoContrato === contrato.codigo && autorizacao.operadoraId === String(contrato.operadoraId) &&
    autorizacao.vigenteNaData && autorizacao.procedimentos.some(item => item.codigoTuss === codigoTuss && item.disponiveis > 0);
}

async function validarPlanoConvenio({ clinicaId, usuarioId }, pacienteId, data, plano) {
  if (!clinicaId || process.env.TISS_ENABLED !== 'true') {
    throw new ErroTiss(403, 'TISS_PLANEJAMENTO_INDISPONIVEL', 'Planejamento de convênio indisponível.');
  }
  const capacidades = await obterCapacidades(clinicaId, usuarioId);
  if (!capacidades.includes(CAPACIDADES_TISS.leitura) || !capacidades.includes(CAPACIDADES_TISS.autorizacoes)) {
    throw new ErroTiss(403, 'TISS_ACESSO_NEGADO', 'A seleção de convênio requer permissão de autorizações.');
  }
  const { cobertura, contrato } = await resolverCoberturaVigente(clinicaId, pacienteId, plano.codigoCobertura, data);
  const tarifa = await consultarTarifa(clinicaId, contrato.codigo, data, plano.codigoTuss, { incluirTermo: true });
  if (!plano.autorizacaoId && tarifa.exigeAutorizacao) {
    throw new ErroTiss(422, 'TISS_AUTORIZACAO_NECESSARIA', 'Selecione uma autorização válida para o procedimento.');
  }
  if (plano.autorizacaoId) {
    const autorizacao = await consultarAutorizacao(clinicaId, plano.autorizacaoId, { data });
    if (!autorizacaoCompativel(autorizacao, pacienteId, contrato, plano)) {
      throw new ErroTiss(422, 'TISS_AUTORIZACAO_INCOMPATIVEL', 'A autorização deve corresponder ao paciente, cobertura, procedimento, vigência e saldo.');
    }
  } else {
    await exigirSolicitante(clinicaId, plano.solicitanteId);
  }
  const convenio = cobertura.convenioId && await Convenio.findOne({ clinicaId, _id: cobertura.convenioId })
    .select('nome').read('primary').lean();
  const operadora = !convenio?.nome && await OperadoraTiss.findOne({ _id: contrato.operadoraId })
    .select('nome').read('primary').lean();
  return { operadoraId: contrato.operadoraId, nome: convenio?.nome ?? operadora?.nome, procedimentoNome: tarifa.termo };
}

async function consultarPlanejamento(clinicaId, pacienteId, data) {
  const codigos = await CoberturaPacienteTiss.distinct('codigo', { clinicaId, pacienteId, codigo: { $type: 'string' } }).read('primary');
  const coberturas = [];
  const pendencias = [];
  for (const codigoCobertura of codigos.sort()) {
    try {
      const { cobertura, contrato } = await resolverCoberturaVigente(clinicaId, pacienteId, codigoCobertura, data, undefined, '+carteira');
      const operadora = await OperadoraTiss.findOne({ _id: contrato.operadoraId, ativa: true }).select('nome').read('primary').lean();
      if (!operadora) continue;
      const tarifas = contrato.tarifas ?? [];
      const termos = tarifas.length && contrato.catalogoTussVersao
        ? await consultarTermosTuss(contrato.catalogoTussVersao, data, tarifas.map(item => item.codigoTuss)) : [];
      const nomes = new Map(termos.map(item => [item.codigo, item.termo]));
      const procedimentos = tarifas.filter(tarifa => nomes.has(tarifa.codigoTuss) && tarifaValida(tarifa, contrato.regras))
        .map(tarifa => ({
          codigoTuss: tarifa.codigoTuss, termo: nomes.get(tarifa.codigoTuss), exigeAutorizacao: autorizacaoExigida(contrato.regras, tarifa)
        }));
      const convenio = cobertura.convenioId && await Convenio.findOne({ clinicaId, _id: cobertura.convenioId })
        .select('nome').read('primary').lean();
      if (procedimentos.length) coberturas.push({
        codigo: codigoCobertura, codigoContrato: contrato.codigo, operadora: operadora.nome,
        nomeContrato: contrato.nome ?? null, procedimentos,
        ...(convenio?.nome && { convenioNome: convenio.nome }),
        ...(cobertura.plano && { plano: cobertura.plano }),
        ...(cobertura.carteira?.length > 4 && { finalCarteira: cobertura.carteira.slice(-4) })
      });
      else pendencias.push('Configure uma tarifa com procedimento TUSS vigente na data do atendimento.');
    } catch (erro) {
      if (!(erro instanceof ErroTiss) || erro.status !== 404) throw erro;
      if (erro.code !== 'TISS_COBERTURA_NAO_VIGENTE') pendencias.push(erro.message);
    }
  }
  const autorizacoes = [];
  let cursor;
  while (coberturas.length) {
    const pagina = await listarAutorizacoes(clinicaId, { pacienteId, data, limite: 50, cursor });
    for (const autorizacao of pagina.itens) {
      if (!autorizacao.vigenteNaData) continue;
      autorizacoes.push({
        id: autorizacao.id, numeroGuia: autorizacao.numeroGuia, codigoCobertura: autorizacao.codigoCobertura,
        procedimentos: autorizacao.procedimentos.filter(item => item.disponiveis > 0)
          .map(({ codigoTuss: codigo, disponiveis }) => ({ codigoTuss: codigo, disponiveis }))
      });
    }
    if (!pagina.proximoCursor) break;
    cursor = pagina.proximoCursor;
  }
  return { coberturas, autorizacoes, ...(pendencias.length && { pendencias: [...new Set(pendencias)] }) };
}

module.exports = { planoConvenio, validarPlanoConvenio, consultarPlanejamento };
