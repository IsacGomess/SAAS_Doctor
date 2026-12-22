const { cboProfissional } = require('../users/user.credenciais.js');
const express = require('express');
const { z } = require('zod');
const { validateOrigin, doubleCsrfProtection } = require('../../middlewares/csrf.js');
const { id, requestId, dia, pagina, validar, leitura, escrita } = require('./tiss.http.js');
const { MAX_SESSOES_EMISSAO } = require('./tiss.preparo.js');
const { grauParticipacao, codigoCredenciado } = require('./tiss.equipe.js');
const { preverEmissao, fecharEmissao, listarEmissoes, consultarEmissao, baixarLote } = require('./tiss.emissao.service.js');

const texto = max => z.string().trim().min(1).max(max);
const dados = z.strictObject({
  atendimentoRN: z.enum(['S', 'N']).optional(),
  solicitanteDoContrato: z.boolean().optional(),
  codigoPrestadorSolicitante: texto(14).optional(),
  nomeContratadoSolicitante: texto(70).optional(),
  cboSolicitante: cboProfissional.optional(),
  dataSolicitacao: dia.optional(),
  caraterAtendimento: z.enum(['1', '2']).optional(),
  indicacaoClinica: texto(500).optional(),
  indCobEspecial: z.enum(['01', '02', '03']).optional(),
  tipoAtendimento: z.enum(['01', '02', '03', '04', '08', '09', '10', '13', '23']).optional(),
  indicacaoAcidente: z.enum(['0', '1', '2', '9']).optional(),
  tipoConsulta: z.enum(['1', '2', '3', '4']).optional(),
  regimeAtendimento: z.enum(['01', '02', '03', '04', '05']).optional(),
  seriado: z.boolean().optional(),
  guiaPrincipal: texto(20).optional(),
  validadeSenha: dia.optional(),
  ausenciaCodValidacao: z.string().regex(/^0[1-7]$/).optional(),
  codValidacao: texto(10).optional(),
  omitirNumeroGuiaOperadora: z.boolean().optional()
});
const hora = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/);
const participante = z.strictObject({
  profissionalId: id,
  codigoPrestador: codigoCredenciado.optional(),
  cbo: cboProfissional.optional(),
  grauPart: z.string().regex(grauParticipacao).optional()
});
const dadosLinha = z.strictObject({
  sessaoId: id, horaInicial: hora.optional(), horaFinal: hora.optional(),
  viaAcesso: z.enum(['1', '2', '3']).optional(), tecnicaUtilizada: z.enum(['1', '2', '3']).optional(),
  equipe: z.array(participante).min(1).max(20)
    .refine(itens => new Set(itens.map(item => item.profissionalId)).size === itens.length).optional()
}).refine(item => (!item.horaInicial && !item.horaFinal) || (item.horaInicial && item.horaFinal >= item.horaInicial));
const entrada = z.strictObject({
  autorizacaoId: id,
  sessoesIds: z.array(id).min(1).max(MAX_SESSOES_EMISSAO)
    .refine(itens => new Set(itens).size === itens.length).transform(itens => [...itens].sort()).optional(),
  dados: dados.default({}),
  linhas: z.array(dadosLinha).max(MAX_SESSOES_EMISSAO)
    .refine(itens => new Set(itens.map(item => item.sessaoId)).size === itens.length)
    .transform(itens => [...itens].sort((a, b) => a.sessaoId.localeCompare(b.sessaoId))).optional()
});
const selecao = z.array(entrada).min(1).max(100)
  .refine(grupos => new Set(grupos.map(grupo => grupo.autorizacaoId)).size === grupos.length)
  .refine(grupos => grupos.reduce((total, grupo) => total + (grupo.sessoesIds?.length ?? 1), 0) <= MAX_SESSOES_EMISSAO)
  .transform(grupos => [...grupos].sort((a, b) => a.autorizacaoId.localeCompare(b.autorizacaoId)));
const previa = z.strictObject({ selecao });
const fechamento = z.strictObject({
  selecao, requestId, previewToken: z.string().regex(/^\d{13,16}\.[0-9a-f]{64}\.[0-9a-f]{64}$/)
});
const numero = z.string().regex(/^\d{12}$/);

function criarRotasEmissao(exigirDownload) {
  const rotas = express.Router();
  const proteger = [validateOrigin, doubleCsrfProtection];

  rotas.post('/previsao', proteger, async (req, res) => {
    const selecionada = validar(previa, req.body).selecao;
    leitura(res, await preverEmissao(req.tiss, selecionada));
  });
  rotas.post('/', proteger, async (req, res) => {
    escrita(res, await fecharEmissao(req.tiss, validar(fechamento, req.body)));
  });
  rotas.get('/', async (req, res) => {
    leitura(res, await listarEmissoes(req.tiss.clinicaId, validar(pagina, req.query)));
  });
  rotas.get('/:id', async (req, res) => {
    leitura(res, await consultarEmissao(req.tiss.clinicaId, validar(id, req.params.id)));
  });
  rotas.get('/:id/:numero/arquivo', exigirDownload, async (req, res) => {
    const arquivo = await baixarLote(req.tiss.clinicaId, validar(id, req.params.id), validar(numero, req.params.numero));
    res.set('Content-Disposition', 'attachment; filename="' + arquivo.nome + '"');
    res.set('Content-Type', arquivo.formato === 'zip' ? 'application/zip' : 'application/xml; charset=ISO-8859-1');
    res.send(arquivo.bytes);
  });
  return rotas;
}

module.exports = criarRotasEmissao;
