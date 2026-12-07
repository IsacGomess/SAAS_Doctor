const { createHash } = require('node:crypto');
const { Schema, model } = require('mongoose');
const { z } = require('zod');
const { conselhos, ufs } = require('../users/user.credenciais.js');
const { ErroTiss, verificarIndicesUnicos } = require('./tiss.service.js');
const { versao, termos } = require('./tiss.cbo.json');

const subdoc = { _id: false, strict: 'throw' };
const conselhosExternos = { ...conselhos, OUTROS: '10' };
const ufsExternas = { ...ufs, EX: '98' };
const campos = { nome: String, conselho: String, nomeConselhoOutro: String, registro: String, uf: String, cbo: String };
const credencialSolicitante = new Schema(campos, subdoc);
const schema = new Schema({
  clinicaId: { type: Schema.Types.ObjectId, required: true, immutable: true },
  dados: { type: credencialSolicitante, required: true },
  chaveConselho: String,
  criadoPor: { type: Schema.Types.ObjectId, required: true, immutable: true },
  requestId: { type: String, required: true, immutable: true },
  hash: { type: String, required: true, immutable: true, select: false },
  revisao: { type: Number, default: 0 },
  atualizadoPor: Schema.Types.ObjectId
}, { timestamps: true, autoCreate: false, autoIndex: false, strict: 'throw' });
schema.index({ clinicaId: 1, criadoPor: 1, requestId: 1 }, { unique: true });
schema.index({ clinicaId: 1, chaveConselho: 1 }, { unique: true, partialFilterExpression: { chaveConselho: { $type: 'string' } } });
schema.index({ clinicaId: 1, _id: 1 });
const SolicitanteExternoTiss = model('SolicitanteExternoTiss', schema, 'tiss_solicitantes_externos');

const texto = max => z.string().trim().min(1).max(max).refine(value => !/[^\x20-\x7e\xa0-\xff]/.test(value));
const dadosExternos = z.strictObject({
  nome: texto(70),
  conselho: z.enum(Object.keys(conselhosExternos)).optional(),
  nomeConselhoOutro: texto(70).optional(),
  registro: texto(15).optional(),
  uf: z.enum(Object.keys(ufsExternas)).optional(),
  cbo: z.string().regex(/^\d{6}$/).refine(cbo => cbo !== '999999' && Object.hasOwn(termos, cbo)).optional()
});
const referenciaContratado = z.strictObject({
  proprio: z.boolean().optional(),
  codigo: texto(14).refine(valor => valor !== '99999999999999').optional(),
  nome: texto(70).optional(),
  codigoNaoInformado: z.boolean().optional()
}).refine(v => !(v.proprio && (v.codigo || v.nome || v.codigoNaoInformado)) && !(v.codigo && v.codigoNaoInformado));

const normalizar = texto => texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
function cboVigente(codigo, data) {
  const termo = termos[codigo];
  return termo && data >= termo[1] && (!termo[2] || data <= termo[2]);
}

function pesquisarCbos(q, data) {
  const texto = normalizar(q);
  return {
    versao,
    itens: Object.entries(termos).filter(([codigo, [nome]]) =>
      codigo !== '999999' && cboVigente(codigo, data) &&
      (codigo.startsWith(texto) || normalizar(nome).includes(texto)))
      .slice(0, 30).map(([codigo, [nome]]) => ({ codigo, nome }))
  };
}

function chaveConselho({ conselho, nomeConselhoOutro, uf, registro }) {
  if (conselho && uf && registro && (conselho !== 'OUTROS' || nomeConselhoOutro)) {
    return JSON.stringify([conselho === 'OUTROS' ? normalizar(nomeConselhoOutro) : conselho, uf, registro.toUpperCase()]);
  }
}

function resumo(doc) {
  const { nome, conselho, nomeConselhoOutro, registro, uf, cbo } = doc.dados;
  return { id: String(doc._id), nome, conselho, nomeConselhoOutro, registro, uf, cbo, revisao: doc.revisao };
}

async function buscarSolicitanteExterno(clinicaId, id) {
  const doc = await SolicitanteExternoTiss.findOne({ clinicaId, _id: id }).read('primary').lean();
  if (!doc) throw new ErroTiss(404, 'TISS_SOLICITANTE_NAO_ENCONTRADO', 'Solicitante externo indisponível nesta clínica.');
  return doc;
}

async function listarExternos(clinicaId, { cursor, limite, q }) {
  const filtro = { clinicaId, ...(cursor && { _id: { $gt: cursor } }) };
  if (q) {
    const literal = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filtro.$or = ['dados.nome', 'dados.registro'].map(campo => ({ [campo]: new RegExp(literal, 'i') }));
  }
  const docs = await SolicitanteExternoTiss.find(filtro).sort({ _id: 1 }).limit(limite + 1).read('primary').lean();
  const itens = docs.slice(0, limite).map(resumo);
  return { itens, proximoCursor: docs.length > limite ? itens.at(-1).id : null };
}

async function criarExterno({ clinicaId, usuarioId }, { requestId, dados }) {
  await verificarIndicesUnicos(SolicitanteExternoTiss);
  const chave = chaveConselho(dados);
  const filtroPedido = { clinicaId, criadoPor: usuarioId, requestId };
  const hash = createHash('sha256').update(JSON.stringify(dados)).digest('hex');
  async function existente() {
    const pedido = await SolicitanteExternoTiss.findOne(filtroPedido).select('+hash').read('primary').lean();
    if (pedido && pedido.hash !== hash) {
      throw new ErroTiss(409, 'TISS_SOLICITACAO_DIVERGENTE', 'A solicitação já foi usada com outros dados.');
    }
    return pedido ?? (chave && await SolicitanteExternoTiss.findOne({ clinicaId, chaveConselho: chave }).read('primary').lean());
  }
  const anterior = await existente();
  if (anterior) return { criado: false, dados: resumo(anterior) };
  try {
    const doc = await SolicitanteExternoTiss.create({ ...filtroPedido, dados, chaveConselho: chave, hash });
    return { criado: true, dados: resumo(doc) };
  } catch (erro) {
    if (erro.code !== 11000) throw erro;
    const concorrente = await existente();
    if (!concorrente) throw erro;
    return { criado: false, dados: resumo(concorrente) };
  }
}

async function completarExterno({ clinicaId, usuarioId }, id, { revisao, dados }) {
  await verificarIndicesUnicos(SolicitanteExternoTiss);
  const atual = await buscarSolicitanteExterno(clinicaId, id);
  const novos = { ...atual.dados, ...dados };
  if (revisao !== atual.revisao || Object.keys(dados).some(campo => atual.dados[campo] && atual.dados[campo] !== dados[campo])) {
    throw new ErroTiss(409, 'TISS_SOLICITANTE_REVISAO', 'Reabra o cadastro para completar os campos ainda em branco.');
  }
  try {
    const doc = await SolicitanteExternoTiss.findOneAndUpdate({ clinicaId, _id: id, revisao }, {
      $set: { dados: novos, chaveConselho: chaveConselho(novos), atualizadoPor: usuarioId }, $inc: { revisao: 1 }
    }, { returnDocument: 'after', runValidators: true }).lean();
    if (doc) return resumo(doc);
  } catch (erro) {
    if (erro.code !== 11000) throw erro;
    throw new ErroTiss(409, 'TISS_SOLICITANTE_DUPLICADO', 'Já existe um cadastro para este conselho, UF e registro.');
  }
  throw new ErroTiss(409, 'TISS_SOLICITANTE_REVISAO', 'Reabra o cadastro para consultar a versão atual.');
}

module.exports = { SolicitanteExternoTiss, credencialSolicitante, dadosExternos, referenciaContratado, texto,
  conselhosExternos, ufsExternas, pesquisarCbos, cboVigente, buscarSolicitanteExterno, listarExternos, criarExterno, completarExterno };
