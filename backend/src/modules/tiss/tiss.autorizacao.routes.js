const express = require('express');
const { z } = require('zod');
const { validateOrigin, doubleCsrfProtection } = require('../../middlewares/csrf.js');
const { codigoTuss22 } = require('./tiss.models.js');
const { MAX_SESSOES_AUTORIZADAS, procedimentosValidos } = require('./tiss.autorizacao.model.js');
const { id, codigo, requestId, dia, pagina, validar, leitura, escrita } = require('./tiss.http.js');
const { listarAutorizacoes, listarFilaFaturamento, consultarAutorizacao, criarAutorizacao, revisarAutorizacao, registrarSessao,
  registrarSessaoAssistencial } = require('./tiss.autorizacao.service.js');
const contextoFila = require('./tiss.fila.contexto.js');

const { dadosExternos, referenciaContratado, texto, pesquisarCbos, listarExternos, criarExterno, completarExterno } =
  require('./tiss.solicitantes.js');

const textoValido = value => value.isWellFormed() && !/[\x00-\x1f\x7f]/.test(value);
const identificador = max => z.string().trim().min(1).max(max).refine(textoValido);
const tuss = z.string().regex(codigoTuss22);
const vigencia = z.strictObject({ inicio: dia, fim: dia.nullable().default(null) })
  .refine(value => !value.fim || value.fim >= value.inicio);
const solicitacaoOriginal = z.strictObject({
  guiaPrincipal: texto(20).optional(),
  validadeSenha: dia.optional(),
  tipoIdent: z.string().regex(/^0[1-9]$/).optional(),
  dataSolicitacao: dia.optional(),
  indicacaoClinica: z.string().trim().min(1).max(500).refine(value => !/[^\t\r\n\x20-\x7e\xa0-\xff]/.test(value)).optional(),
  atendimentoRN: z.enum(['S', 'N']).optional(),
  indicacaoAcidente: z.enum(['0', '1', '2', '9']).optional()
});
const novaAutorizacao = z.strictObject({
  pacienteId: id,
  solicitanteId: id.optional(),
  solicitanteExternoId: id.optional(),
  cboSolicitante: dadosExternos.shape.cbo,
  motivoCboDesconhecido: texto(240).optional(),
  tentativaObterCboConfirmada: z.literal(true).optional(),
  contratadoSolicitante: referenciaContratado.optional(),
  solicitacaoOriginal: solicitacaoOriginal.optional(),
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
}).refine(dados => Boolean(dados.solicitanteId) !== Boolean(dados.solicitanteExternoId) &&
  (dados.solicitanteExternoId || !dados.motivoCboDesconhecido));
const referencia = identificador(100);
const realizacao = z.strictObject({ codigoTuss: tuss, dataRealizacao: dia, referencia, requestId });
const realizacaoAssistencial = z.strictObject({ evolucaoId: id.optional(), execucaoId: id.optional(), itemId: id, requestId })
  .refine(entrada => Boolean(entrada.evolucaoId) !== Boolean(entrada.execucaoId));
const registro = z.strictObject({ referencia, requestId });
const filtroAutorizacoes = pagina.extend({ pacienteId: id.optional(), data: dia.optional() });
const filtroFila = pagina.extend({ pacienteId: id.optional(), visao: z.literal('faturamento'), contexto: z.literal('1').optional() });
const consulta = z.strictObject({ data: dia.optional() });
const revisaoAutorizacao = z.strictObject({
  expectedRevision: z.number().int().nonnegative(), requestId, vigencia,
  procedimentos: z.array(z.strictObject({ codigoTuss: tuss, quantidadeAutorizada: z.number().int().min(1).max(MAX_SESSOES_AUTORIZADAS) }))
    .min(1).max(MAX_SESSOES_AUTORIZADAS).refine(procedimentosValidos),
  ajusteSolicitante: dadosExternos.partial().optional(),
  contratadoSolicitante: referenciaContratado.optional(),
  solicitacaoOriginal: solicitacaoOriginal.optional(),
  motivoCboDesconhecido: texto(240).nullable(),
  tentativaObterCboConfirmada: z.literal(true).optional()
});

function criarRotasAutorizacao(exigirAutorizacoes, exigirEmissao) {
  const routes = express.Router();
  const proteger = [validateOrigin, doubleCsrfProtection];

  routes.get('/', (req, res, next) => {
    const exigir = req.query.visao === 'faturamento' ? exigirEmissao : exigirAutorizacoes;
    exigir(req, res, next);
  }, async (req, res) => {
    const { clinicaId } = req.tiss;
    if (req.query.visao !== 'faturamento') {
      return leitura(res, await listarAutorizacoes(clinicaId, validar(filtroAutorizacoes, req.query)));
    }
    const filtro = validar(filtroFila, req.query);
    const [dados, contexto] = await Promise.all([
      listarFilaFaturamento(clinicaId, filtro), filtro.contexto && !filtro.cursor ? contextoFila(clinicaId) : null
    ]);
    leitura(res, { ...dados, ...(contexto && { contexto }) });
  });
  routes.use(exigirAutorizacoes);
  routes.get('/solicitantes-externos', async (req, res) => {
    leitura(res, await listarExternos(req.tiss.clinicaId, validar(pagina.extend({ q: texto(70).optional() }), req.query)));
  });
  routes.get('/cbo', (req, res) => {
    const { q, data } = validar(z.strictObject({ q: texto(70), data: dia }), req.query);
    leitura(res, pesquisarCbos(q, data));
  });
  routes.post('/solicitantes-externos', proteger, async (req, res) => {
    escrita(res, await criarExterno(req.tiss, validar(z.strictObject({ requestId, dados: dadosExternos }), req.body)));
  });
  routes.patch('/solicitantes-externos/:id', proteger, async (req, res) => {
    const entrada = validar(z.strictObject({ revisao: z.number().int().nonnegative(), dados: dadosExternos.partial() }), req.body);
    leitura(res, await completarExterno(req.tiss, validar(id, req.params.id), entrada));
  });
  routes.post('/', proteger, async (req, res) => {
    escrita(res, await criarAutorizacao(req.tiss, validar(novaAutorizacao, req.body)));
  });
  routes.get('/:id', async (req, res) => {
    leitura(res, await consultarAutorizacao(req.tiss.clinicaId, validar(id, req.params.id), validar(consulta, req.query)));
  });
  routes.patch('/:id', proteger, async (req, res) => {
    leitura(res, await revisarAutorizacao(req.tiss, validar(id, req.params.id), validar(revisaoAutorizacao, req.body)));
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
