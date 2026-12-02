const express = require('express');
const mongoose = require('mongoose');
const { z } = require('zod');
const { authenticateToken } = require('../../middlewares/auth.js');
const requireActiveSubscription = require('../../middlewares/requireActiveSubscription.js');
const { validateOrigin, doubleCsrfProtection } = require('../../middlewares/csrf.js');
const { CAPACIDADES_TISS } = require('./tiss.models.js');
const criarRotasConfiguracao = require('./tiss.config.routes.js');
const criarRotasAutorizacao = require('./tiss.autorizacao.routes.js');
const criarRotasAssistenciais = require('./tiss.assistencial.routes.js');
const criarRotasEmissao = require('./tiss.emissao.routes.js');
const { id: objectId, dia, requestId, pagina, validar, leitura } = require('./tiss.http.js');
const { consultarPlanejamento } = require('./tiss.agenda.js');
const { ErroTiss, obterCapacidades, listarOperadoras, listarVinculos, consultarVinculo, criarVinculo } = require('./tiss.service.js');

const operadorasQuery = z.strictObject({
  q: z.string().trim().max(80).refine(valor => !/[\x00-\x1f\x7f]/.test(valor)).optional(),
  cursor: z.string().regex(/^\d{6}$/).optional(),
  limite: z.string().regex(/^(?:[1-9]|[1-4]\d|50)$/).transform(Number).optional()
});
const vinculoBody = z.strictObject({
  convenioId: objectId.optional(),
  operadoraId: objectId,
  requestId
});

function exigirClinica(req, res, next) {
  if (!mongoose.isObjectIdOrHexString(req.clinicaId) || !mongoose.isObjectIdOrHexString(req.userId)) {
    throw new ErroTiss(403, 'TISS_CLINICA_NECESSARIA', 'É necessário um vínculo ativo com uma clínica.');
  }

  req.tiss = { clinicaId: String(req.clinicaId).toLowerCase(), usuarioId: String(req.userId).toLowerCase() };
  next();
}

function acessoNegado() {
  return new ErroTiss(403, 'TISS_ACESSO_NEGADO', 'Você não tem permissão para esta operação de faturamento.');
}

async function exigirLeitura(req, res, next) {
  const { clinicaId, usuarioId } = req.tiss;
  const capacidades = await obterCapacidades(clinicaId, usuarioId);
  if (!capacidades.includes(CAPACIDADES_TISS.leitura)) throw acessoNegado();

  req.tiss.capacidades = capacidades;
  next();
}

function exigirCapacidade(capacidade) {
  return (req, res, next) => {
    if (!req.tiss.capacidades.includes(capacidade)) throw acessoNegado();
    next();
  };
}

const exigirConfiguracao = exigirCapacidade(CAPACIDADES_TISS.configuracao);
const exigirAutorizacoes = exigirCapacidade(CAPACIDADES_TISS.autorizacoes);
const exigirEmissao = exigirCapacidade(CAPACIDADES_TISS.emissao);
const exigirDownload = exigirCapacidade(CAPACIDADES_TISS.download);

function createTissRoutes({ enabled = () => process.env.TISS_ENABLED === 'true' } = {}) {
  const routes = express.Router();

  routes.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    if (!enabled()) throw new ErroTiss(404, 'TISS_DESABILITADO', 'Faturamento TISS indisponível.');

    next();
  });
  routes.use(authenticateToken, exigirClinica, requireActiveSubscription, exigirLeitura);

  routes.get('/contexto', (req, res) => {
    const { clinicaId, capacidades } = req.tiss;
    res.json({ success: true, data: { clinicaId, etapa: 'fundacao', capacidades } });
  });

  routes.get('/operadoras', async (req, res) => {
    const data = await listarOperadoras(validar(operadorasQuery, req.query));
    res.json({ success: true, data });
  });

  routes.get('/convenios/vinculos', exigirConfiguracao, async (req, res) => {
    leitura(res, await listarVinculos(req.tiss.clinicaId, validar(pagina, req.query)));
  });

  routes.get('/convenios/:convenioId/vinculo', async (req, res) => {
    const data = await consultarVinculo(req.tiss.clinicaId, validar(objectId, req.params.convenioId));
    res.json({ success: true, data });
  });

  routes.post('/convenios/vinculos', exigirConfiguracao, validateOrigin, doubleCsrfProtection, async (req, res) => {
    const { criado, dados } = await criarVinculo(req.tiss, validar(vinculoBody, req.body));
    if (criado) res.location('/api/tiss/convenios/' + dados.convenioId + '/vinculo');

    res.status(criado ? 201 : 200).json({ success: true, data: dados });
  });

  routes.use(criarRotasConfiguracao(exigirConfiguracao));
  routes.get('/pacientes/:pacienteId/planejamento', exigirAutorizacoes, async (req, res) => {
    const { data } = validar(z.strictObject({ data: dia }), req.query);
    leitura(res, await consultarPlanejamento(req.tiss.clinicaId, validar(objectId, req.params.pacienteId), data));
  });
  routes.use('/autorizacoes', criarRotasAutorizacao(exigirAutorizacoes, exigirEmissao));
  routes.use('/execucoes', exigirAutorizacoes, criarRotasAssistenciais());
  routes.use('/lotes', exigirEmissao, criarRotasEmissao(exigirDownload));

  routes.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.code === 'EBADCSRFTOKEN') {
      return res.status(403).json({ success: false, code: 'TISS_CSRF_INVALIDO', message: 'Requisição CSRF inválida.' });
    }
    if (error instanceof ErroTiss) {
      return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    }
    return res.status(500).json({ success: false, code: 'TISS_ERRO_INTERNO', message: 'Erro interno do servidor.' });
  });

  return routes;
}

module.exports = createTissRoutes;
