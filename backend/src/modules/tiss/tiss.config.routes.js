const express = require('express');
const { z } = require('zod');
const { validateOrigin, doubleCsrfProtection } = require('../../middlewares/csrf.js');
const { dataCalendario, codigoTuss22, versaoTuss } = require('./tiss.models.js');
const { ErroTiss } = require('./tiss.service.js');
const {
  listarCadastro, criarCadastro, listarContratos, consultarContrato, salvarContrato, consultarTarifa,
  listarCoberturas, consultarCobertura, salvarCobertura, consultarTermo
} = require('./tiss.config.service.js');

const id = z.string().regex(/^[a-f0-9]{24}$/i).transform(v => v.toLowerCase());
const codigo = z.string().trim().min(1).max(64).refine(v => !/[\/\\\x00-\x1f\x7f]/.test(v) && v !== '.' && v !== '..');
const nome = z.string().trim().min(1).max(150);
const requestId = z.uuid().transform(v => v.toLowerCase());
const dia = z.string().refine(dataCalendario);
const versao = z.number().int().positive();
const vigencia = z.strictObject({ inicio: dia, fim: dia.nullable().default(null) })
  .refine(v => !v.fim || v.fim > v.inicio);
const tuss = z.string().regex(codigoTuss22);
const edicao = z.string().regex(versaoTuss);
const pagina = z.strictObject({
  cursor: id.optional(),
  limite: z.string().regex(/^(?:[1-9]|[1-4]\d|50)$/).transform(Number).default(25)
});
const recorte = z.strictObject({
  data: dia.optional(),
  versao: z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(versao).optional()
}).refine(v => !v.data || v.versao === undefined);

const documento = z.discriminatedUnion('tipo', [
  z.strictObject({ tipo: z.literal('cpf'), numero: z.string().regex(/^\d{11}$/) }),
  z.strictObject({ tipo: z.literal('cnpj'), numero: z.string().regex(/^[a-z0-9]{12}\d{2}$/i).transform(v => v.toUpperCase()) })
]);
const entidadeBody = z.strictObject({ codigo, nome, documento, requestId });
const unidadeBody = z.strictObject({ codigo, nome, cnes: z.string().regex(/^\d{7}$/).optional(), requestId });

const contratoCampos = {
  operadoraId: id,
  entidadeFaturadoraId: id,
  unidadeExecutanteId: id,
  codigoPrestador: z.string().trim().min(1).max(14),
  vigencia,
  comunicacao: z.string().regex(/^\d{2}\.\d{2}\.\d{2}$/),
  formatoRemessa: z.enum(['xml', 'zip']),
  limiteGuias: z.number().int().min(1).max(100),
  ativo: z.boolean().default(true),
  regras: z.strictObject({
    autorizacao: z.enum(['sempre', 'nunca', 'por_procedimento']),
    prazoEnvioDias: z.number().int().positive().optional(),
    limiteArquivoBytes: z.number().int().positive().optional(),
    agruparPorCompetencia: z.boolean(),
    separarSeriados: z.boolean()
  }),
  catalogoTussVersao: edicao.optional(),
  tarifas: z.array(z.strictObject({
    codigoTuss: tuss,
    valorCentavos: z.number().int().min(0).max(9_999_999_999),
    exigeAutorizacao: z.boolean().optional()
  })).transform(itens => [...itens].sort((a, b) => a.codigoTuss.localeCompare(b.codigoTuss))).default([]),
  requestId
};
const contratoNovo = z.strictObject({ codigo, ...contratoCampos });
const contratoRevisao = z.strictObject({ ...contratoCampos, expectedRevision: versao });

const coberturaCampos = {
  codigoContrato: codigo,
  carteira: z.string().trim().min(1).max(20),
  validadeCarteira: dia.nullable().optional(),
  ativo: z.boolean().default(true),
  vigencia,
  requestId
};
const coberturaNova = z.strictObject({ codigo, ...coberturaCampos });
const coberturaRevisao = z.strictObject({
  ...coberturaCampos, carteira: coberturaCampos.carteira.optional(), expectedRevision: versao
});

const consultaTermo = z.strictObject({ versao: edicao, data: dia });
const consultaTarifa = z.strictObject({ data: dia });

function validar(schema, value) {
  const resultado = schema.safeParse(value);
  if (!resultado.success) throw new ErroTiss(400, 'TISS_ENTRADA_INVALIDA', 'Confira os dados da solicitação.');
  return resultado.data;
}

function leitura(res, data) {
  res.json({ success: true, data });
}

function escrita(res, { criado, dados }) {
  res.status(criado ? 201 : 200).json({ success: true, data: dados });
}

function criarRotasConfiguracao(exigirConfiguracao) {
  const routes = express.Router();
  const proteger = [exigirConfiguracao, validateOrigin, doubleCsrfProtection];

  for (const [path, tipo, body] of [
    ['/entidades-faturadoras', 'entidade', entidadeBody],
    ['/unidades-executantes', 'unidade', unidadeBody]
  ]) {
    routes.get(path, exigirConfiguracao, async (req, res) => {
      leitura(res, await listarCadastro(tipo, req.tiss.clinicaId, validar(pagina, req.query)));
    });
    routes.post(path, proteger, async (req, res) => {
      escrita(res, await criarCadastro(tipo, req.tiss, validar(body, req.body)));
    });
  }

  routes.get('/contratos', exigirConfiguracao, async (req, res) => {
    leitura(res, await listarContratos(req.tiss.clinicaId, validar(pagina, req.query)));
  });
  routes.post('/contratos', proteger, async (req, res) => {
    escrita(res, await salvarContrato(req.tiss, validar(contratoNovo, req.body)));
  });
  routes.get('/contratos/:codigo', exigirConfiguracao, async (req, res) => {
    const chave = validar(codigo, req.params.codigo);
    leitura(res, await consultarContrato(req.tiss.clinicaId, chave, validar(recorte, req.query)));
  });
  routes.post('/contratos/:codigo/revisoes', proteger, async (req, res) => {
    const chave = validar(codigo, req.params.codigo);
    escrita(res, await salvarContrato(req.tiss, { codigo: chave, ...validar(contratoRevisao, req.body) }));
  });
  routes.get('/contratos/:codigo/tarifas/:codigoTuss', exigirConfiguracao, async (req, res) => {
    const chave = validar(codigo, req.params.codigo);
    const termo = validar(tuss, req.params.codigoTuss);
    const { data } = validar(consultaTarifa, req.query);
    leitura(res, await consultarTarifa(req.tiss.clinicaId, chave, data, termo));
  });

  const coberturas = '/pacientes/:pacienteId/coberturas';
  routes.get(coberturas, exigirConfiguracao, async (req, res) => {
    const pacienteId = validar(id, req.params.pacienteId);
    leitura(res, await listarCoberturas(req.tiss.clinicaId, pacienteId, validar(pagina, req.query)));
  });
  routes.post(coberturas, proteger, async (req, res) => {
    const pacienteId = validar(id, req.params.pacienteId);
    escrita(res, await salvarCobertura(req.tiss, { pacienteId, ...validar(coberturaNova, req.body) }));
  });
  routes.get(coberturas + '/:codigo', exigirConfiguracao, async (req, res) => {
    const pacienteId = validar(id, req.params.pacienteId);
    const chave = validar(codigo, req.params.codigo);
    leitura(res, await consultarCobertura(req.tiss.clinicaId, pacienteId, chave, validar(recorte, req.query)));
  });
  routes.post(coberturas + '/:codigo/revisoes', proteger, async (req, res) => {
    const pacienteId = validar(id, req.params.pacienteId);
    const chave = validar(codigo, req.params.codigo);
    escrita(res, await salvarCobertura(req.tiss, { pacienteId, codigo: chave, ...validar(coberturaRevisao, req.body) }));
  });

  routes.get('/tuss/22/:codigo', async (req, res) => {
    const { versao, data } = validar(consultaTermo, req.query);
    leitura(res, await consultarTermo(versao, data, validar(tuss, req.params.codigo)));
  });
  return routes;
}

module.exports = criarRotasConfiguracao;
