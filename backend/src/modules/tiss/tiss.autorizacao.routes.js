const express = require('express');
const { z } = require('zod');
const { validateOrigin, doubleCsrfProtection } = require('../../middlewares/csrf.js');
const { codigoTuss22 } = require('./tiss.models.js');
const { MAX_SESSOES_AUTORIZADAS, procedimentosValidos } = require('./tiss.autorizacao.model.js');
const { id, codigo, requestId, dia, pagina, validar, leitura, escrita } = require('./tiss.http.js');
const { listarAutorizacoes, listarFilaFaturamento, consultarAutorizacao, criarAutorizacao, registrarSessao,
  registrarSessaoAssistencial } = require('./tiss.autorizacao.service.js');

const textoValido = value => value.isWellFormed() && !/[\x00-\x1f\x7f]/.test(value);
const identificador = max => z.string().trim().min(1).max(max).refine(textoValido);
const tuss = z.string().regex(codigoTuss22);
const vigencia = z.strictObject({ inicio: dia, fim: dia.nullable().default(null) })
  .refine(value => !value.fim || value.fim >= value.inicio);
const novaAutorizacao = z.strictObject({
  pacienteId: id,
  solicitanteId: id,
  codigoCobertura: codigo,
  codigoContrato: codigo,
  numeroGuia: identificador(20),
  senha: z.string().min(1).max(20).refine(value => textoValido(value) && value.trim().length > 0).optional(),
  dataAutorizacao: dia,
  vigencia,
  procedimentos: z.array(z.strictObject({ codigoTuss: tuss, quantidadeAutorizada: z.number().int().min(1).max(MAX_SESSOES_AUTORIZADAS) }))
    .min(1).max(MAX_SESSOES_AUTORIZADAS).refine(procedimentosValidos)
    .transform(itens => [...itens].sort((a, b) => a.codigoTuss.localeCompare(b.codigoTuss))),
  requestId
});
const referencia = identificador(100);
const realizacao = z.strictObject({ codigoTuss: tuss, dataRealizacao: dia, referencia, requestId });
const realizacaoAssistencial = z.strictObject({ evolucaoId: id, itemId: id, requestId });
const registro = z.strictObject({ referencia, requestId });
const filtroAutorizacoes = pagina.extend({ pacienteId: id.optional(), data: dia.optional() });
const filtroFila = pagina.extend({ pacienteId: id.optional(), visao: z.literal('faturamento') });
const consulta = z.strictObject({ data: dia.optional() });

function criarRotasAutorizacao(exigirAutorizacoes, exigirEmissao) {
  const routes = express.Router();
  const proteger = [validateOrigin, doubleCsrfProtection];

  routes.get('/', (req, res, next) => {
    const exigir = req.query.visao === 'faturamento' ? exigirEmissao : exigirAutorizacoes;
    exigir(req, res, next);
  }, async (req, res) => {
    const { clinicaId } = req.tiss;
    const dados = req.query.visao === 'faturamento'
      ? await listarFilaFaturamento(clinicaId, validar(filtroFila, req.query))
      : await listarAutorizacoes(clinicaId, validar(filtroAutorizacoes, req.query));
    leitura(res, dados);
  });
  routes.use(exigirAutorizacoes);
  routes.post('/', proteger, async (req, res) => {
    escrita(res, await criarAutorizacao(req.tiss, validar(novaAutorizacao, req.body)));
  });
  routes.get('/:id', async (req, res) => {
    leitura(res, await consultarAutorizacao(req.tiss.clinicaId, validar(id, req.params.id), validar(consulta, req.query)));
  });
  routes.post('/:id/sessoes', proteger, async (req, res) => {
    escrita(res, await registrarSessao(req.tiss, validar(id, req.params.id), 'realizacao', validar(realizacao, req.body)));
  });
  routes.post('/:id/sessoes/assistencial', proteger, async (req, res) => {
    escrita(res, await registrarSessaoAssistencial(req.tiss, validar(id, req.params.id), validar(realizacaoAssistencial, req.body)));
  });
  for (const tipo of ['comprovacao', 'faturamento']) {
    routes.post('/:id/sessoes/:sessaoId/' + tipo, proteger, async (req, res) => {
      const entrada = { sessaoId: validar(id, req.params.sessaoId), ...validar(registro, req.body) };
      escrita(res, await registrarSessao(req.tiss, validar(id, req.params.id), tipo, entrada));
    });
  }
  return routes;
}

module.exports = criarRotasAutorizacao;
