const express = require('express');
const { z } = require('zod');
const { validateOrigin, doubleCsrfProtection } = require('../../middlewares/csrf.js');
const { codigoTuss22, versaoTuss, CatalogoTussTiss } = require('./tiss.models.js');
const { modeloCampos } = require('./tiss.modelo-faturamento.js');
const { cpfExecutante, grauParticipacao, codigoCredenciado, modalidadesHonorarios } = require('./tiss.equipe.js');
const { id, codigo, requestId, dia, pagina, validar, leitura, escrita } = require('./tiss.http.js');
const {
  listarCadastro, criarCadastro, listarContratos, consultarContrato, salvarContrato, consultarTarifa,
  listarCoberturas, consultarCobertura, salvarCobertura, consultarTermo, listarContratosElegiveis,
  consultarModeloGlobal, salvarModeloFaturamento, listarProfissionaisCredenciamento,
  listarCredenciamentosConvenio, salvarCredenciamentosConvenio
} = require('./tiss.config.service.js');
const { pesquisarTermosTuss } = require('./tiss.busca-tuss.js');

const nome = z.string().trim().min(1).max(150);
const versao = z.number().int().positive();
const vigencia = z.strictObject({ inicio: dia, fim: dia.nullable().default(null) })
  .refine(v => !v.fim || v.fim > v.inicio);
const tuss = z.string().regex(codigoTuss22);
const credenciamento = z.strictObject({
  profissionalId: id, codigoPrestador: codigoCredenciado.optional(), codigoTuss: tuss.optional(),
  grauPart: z.string().regex(grauParticipacao).optional()
}).refine(item => (item.codigoPrestador || item.grauPart) && (!item.grauPart || item.codigoTuss));
const credenciamentosConvenio = z.array(z.strictObject({
  profissionalId: id, codigoPrestador: codigoCredenciado.optional(), cpf: cpfExecutante.optional()
}).refine(item => item.codigoPrestador || item.cpf)).max(200)
  .refine(itens => new Set(itens.map(item => item.profissionalId)).size === itens.length);
const edicao = z.string().regex(versaoTuss);
const camposRecorte = {
  data: dia.optional(),
  versao: z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(versao).optional()
};
const periodoUnico = v => !v.data || v.versao === undefined;
const recorte = z.strictObject(camposRecorte).refine(periodoUnico);
const recorteCobertura = z.strictObject({ ...camposRecorte, identificacao: z.literal('carteira').optional() }).refine(periodoUnico);

const documento = z.discriminatedUnion('tipo', [
  z.strictObject({ tipo: z.literal('cpf'), numero: z.string().regex(/^\d{11}$/) }),
  z.strictObject({ tipo: z.literal('cnpj'), numero: z.string().regex(/^[a-z0-9]{12}\d{2}$/i).transform(v => v.toUpperCase()) })
]);
const entidadeBody = z.strictObject({ codigo: codigo.optional(), nome, documento, requestId });
const unidadeBody = z.strictObject({ codigo: codigo.optional(), nome, cnes: z.string().regex(/^\d{7}$/).optional(), requestId });

const contratoCampos = {
  nome: nome.optional(),
  rascunho: z.boolean().optional(),
  operadoraId: id,
  entidadeFaturadoraId: id.optional(),
  unidadeExecutanteId: id.optional(),
  codigoPrestador: z.string().trim().min(1).max(14).optional(),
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
    separarSeriados: z.boolean(),
    exigirSeriadoCompleto: z.boolean().optional(),
    guiaUnicaPorAutorizacao: z.boolean().optional(),
    exigirComprovacao: z.boolean().optional(),
    permitirValorZero: z.boolean().optional(),
    exigirAssinaturaDigital: z.boolean().optional(),
    modeloFaturamento: modeloCampos.optional(),
    credenciamentosExecutantes: z.array(credenciamento).max(200)
      .refine(itens => new Set(itens.map(item => item.profissionalId + ':' + (item.codigoTuss ?? ''))).size === itens.length).optional()
  }),
  catalogoTussVersao: edicao.optional(),
  tarifas: z.array(z.strictObject({
    codigoTuss: tuss,
    valorCentavos: z.number().int().min(0).max(9_999_999_999),
    exigeAutorizacao: z.boolean().optional(),
    honorarios: z.enum(modalidadesHonorarios).nullable().optional(),
    grauPart: z.string().regex(grauParticipacao).nullable().optional(),
    exigeIndicacaoClinica: z.boolean().optional(),
    exigeDadosCirurgicos: z.boolean().optional()
  })).transform(itens => [...itens].sort((a, b) => a.codigoTuss.localeCompare(b.codigoTuss))).default([]),
  requestId
};
const prestadorCompleto = v => v.rascunho || Boolean(v.entidadeFaturadoraId && v.unidadeExecutanteId && v.codigoPrestador);
const contratoNovo = z.strictObject({ codigo: codigo.optional(), ...contratoCampos }).refine(prestadorCompleto);
const contratoRevisao = z.strictObject({ ...contratoCampos, expectedRevision: versao }).refine(prestadorCompleto);

const coberturaCampos = {
  convenioId: id.optional(),
  codigoContrato: codigo.optional(),
  plano: z.string().trim().min(1).max(100).nullable().optional(),
  carteira: z.string().trim().min(1).max(20),
  validadeCarteira: dia.nullable().optional(),
  ativo: z.boolean().default(true),
  vigencia,
  requestId
};
const coberturaNova = z.strictObject({ codigo: codigo.optional(), ...coberturaCampos })
  .refine(v => Boolean(v.convenioId || v.codigoContrato));
const coberturaRevisao = z.strictObject({
  ...coberturaCampos, carteira: coberturaCampos.carteira.optional(), expectedRevision: versao
});

const consultaTermo = z.strictObject({ versao: edicao, data: dia });
const consultaPesquisa = z.strictObject({
  q: z.string().trim().min(2).max(80).or(z.literal('')).default(''),
  data: dia, versao: edicao.optional(),
  limite: z.string().regex(/^(?:[1-9]|1[0-9]|2[0-5])$/).transform(Number).optional()
});
const consultaTarifa = z.strictObject({ data: dia });

function criarRotasConfiguracao(exigirConfiguracao) {
  const routes = express.Router();
  const proteger = [exigirConfiguracao, validateOrigin, doubleCsrfProtection];

  routes.get('/modelos-faturamento', exigirConfiguracao, async (req, res) => {
    leitura(res, await consultarModeloGlobal(req.tiss.clinicaId));
  });
  routes.patch('/modelos-faturamento', proteger, async (req, res) => {
    const entrada = validar(z.strictObject({ convenioId: id.optional(), valores: modeloCampos.omit({ solicitanteDoContrato: true }) }), req.body);
    leitura(res, await salvarModeloFaturamento(req.tiss.clinicaId, entrada));
  });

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
    leitura(res, await listarContratos(req.tiss.clinicaId, validar(pagina.extend({ operadoraId: id.optional() }), req.query)));
  });
  routes.post('/contratos', proteger, async (req, res) => {
    escrita(res, await salvarContrato(req.tiss, validar(contratoNovo, req.body)));
  });
  routes.get('/configuracao/profissionais-executantes', exigirConfiguracao, async (req, res) => {
    leitura(res, await listarProfissionaisCredenciamento(req.tiss.clinicaId));
  });
  routes.get('/convenios/:convenioId/credenciamentos', exigirConfiguracao, async (req, res) => {
    leitura(res, await listarCredenciamentosConvenio(req.tiss.clinicaId, validar(id, req.params.convenioId)));
  });
  routes.put('/convenios/:convenioId/credenciamentos', proteger, async (req, res) => {
    const convenioId = validar(id, req.params.convenioId);
    const { credenciamentos } = validar(z.strictObject({ credenciamentos: credenciamentosConvenio }), req.body);
    leitura(res, await salvarCredenciamentosConvenio(req.tiss.clinicaId, convenioId, credenciamentos));
  });
  routes.get('/convenios/:convenioId/contratos', exigirConfiguracao, async (req, res) => {
    const convenioId = validar(id, req.params.convenioId);
    const { data } = validar(z.strictObject({ data: dia }), req.query);
    leitura(res, await listarContratosElegiveis(req.tiss.clinicaId, { convenioId, data }));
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
    leitura(res, await consultarCobertura(req.tiss.clinicaId, pacienteId, chave, validar(recorteCobertura, req.query)));
  });
  routes.post(coberturas + '/:codigo/revisoes', proteger, async (req, res) => {
    const pacienteId = validar(id, req.params.pacienteId);
    const chave = validar(codigo, req.params.codigo);
    escrita(res, await salvarCobertura(req.tiss, { pacienteId, codigo: chave, ...validar(coberturaRevisao, req.body) }));
  });

  routes.get('/tuss/22', async (_req, res) => {
    const edicoes = await CatalogoTussTiss.find({ tabela: '22' }).select('versao -_id').sort({ versao: -1 }).limit(50).read('primary').lean();
    leitura(res, edicoes.map(item => item.versao));
  });
  routes.get('/tuss/22/pesquisa', async (req, res) => {
    leitura(res, await pesquisarTermosTuss(validar(consultaPesquisa, req.query)));
  });
  routes.get('/tuss/22/:codigo', async (req, res) => {
    const { versao, data } = validar(consultaTermo, req.query);
    leitura(res, await consultarTermo(versao, data, validar(tuss, req.params.codigo)));
  });
  return routes;
}

module.exports = criarRotasConfiguracao;
