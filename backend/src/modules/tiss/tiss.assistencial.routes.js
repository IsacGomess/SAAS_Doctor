const express = require('express');
const { listarExecucoesConvenio } = require('../patients/execucao.service.js');
const { consultarExecucao } = require('./tiss.assistencial.service.js');
const { id, dia, pagina, validar, leitura } = require('./tiss.http.js');

const filtros = pagina.extend({ pacienteId: id.optional(), data: dia.optional() });

function criarRotasAssistenciais() {
  const routes = express.Router();
  routes.get('/', async (req, res) => {
    leitura(res, await listarExecucoesConvenio(req.tiss.clinicaId, validar(filtros, req.query)));
  });
  routes.get('/:evolucaoId', async (req, res) => {
    leitura(res, await consultarExecucao(req.tiss.clinicaId, validar(id, req.params.evolucaoId)));
  });
  return routes;
}

module.exports = criarRotasAssistenciais;
