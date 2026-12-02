const express = require('express');
const { z } = require('zod');
const { validateOrigin, doubleCsrfProtection } = require('../../middlewares/csrf.js');
const { listarExecucoesConvenio } = require('../patients/execucao.service.js');
const { consultarExecucao, listarExecucoesPendentes } = require('./tiss.assistencial.service.js');
const { registrarSessaoDispensada } = require('./tiss.autorizacao.service.js');
const { id, dia, pagina, requestId, validar, leitura, escrita } = require('./tiss.http.js');

const filtros = pagina.extend({ pacienteId: id.optional(), data: dia.optional() });

function criarRotasAssistenciais() {
  const routes = express.Router();
  routes.get('/', async (req, res) => {
    leitura(res, await listarExecucoesConvenio(req.tiss.clinicaId, validar(filtros, req.query)));
  });
  routes.get('/pendentes', async (req, res) => {
    leitura(res, await listarExecucoesPendentes(req.tiss.clinicaId, validar(filtros, req.query)));
  });
  routes.post('/:evolucaoId/dispensa', validateOrigin, doubleCsrfProtection, async (req, res) => {
    const evolucaoId = validar(id, req.params.evolucaoId);
    const entrada = validar(z.strictObject({ itemId: id, requestId }), req.body);
    escrita(res, await registrarSessaoDispensada(req.tiss, { evolucaoId, ...entrada }));
  });
  routes.get('/:evolucaoId', async (req, res) => {
    leitura(res, await consultarExecucao(req.tiss.clinicaId, validar(id, req.params.evolucaoId)));
  });
  return routes;
}

module.exports = criarRotasAssistenciais;
