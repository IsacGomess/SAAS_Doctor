const { Schema, model } = require('mongoose');

const subdoc = { _id: false, strict: 'throw' };
const id = ref => ({ type: Schema.Types.ObjectId, ref, required: true, immutable: true });
const hash = { type: String, required: true, match: /^[0-9a-f]{64}$/, immutable: true };
const numero = { type: String, required: true, match: /^\d{12}$/ };
const inteiro = { type: Number, required: true, validate: Number.isSafeInteger };

const resumoLote = new Schema({
  numero,
  comunicacao: { type: String, required: true },
  registroAns: { type: String, required: true, match: /^\d{6}$/ },
  codigoContrato: { type: String, required: true },
  contratoVersao: inteiro,
  formato: { type: String, required: true, enum: ['xml', 'zip'] },
  competencias: { type: [String], required: true },
  quantidadeGuias: inteiro,
  valorCentavos: inteiro,
  md5: { type: String, required: true, match: /^[0-9a-f]{32}$/ },
  sha256: hash,
  bytes: inteiro,
  arquivoSha256: hash,
  arquivoBytes: inteiro
}, subdoc);

const arquivo = new Schema({
  versao: { type: Number, required: true, enum: [1] },
  nonce: { type: String, required: true },
  tag: { type: String, required: true },
  dados: { type: Buffer, required: true }
}, subdoc);

const options = { autoCreate: false, autoIndex: false, strict: 'throw' };
const emissao = new Schema({
  clinicaId: id('Clinica'),
  autorId: id('User'),
  requestId: { type: String, required: true, immutable: true },
  comandoHash: { ...hash, select: false },
  fechadoEm: { type: Date, required: true, immutable: true },
  chaves: { type: [String], required: true, immutable: true, select: false },
  lotes: { type: [resumoLote], required: true, immutable: true },
  arquivoCifrado: { type: arquivo, required: true, immutable: true, select: false }
}, options);

emissao.index({ clinicaId: 1, autorId: 1, requestId: 1 }, { unique: true });
emissao.index({ clinicaId: 1, chaves: 1 }, { unique: true });
emissao.index({ clinicaId: 1, _id: 1 });

const contador = new Schema({
  _id: String,
  valor: inteiro
}, options);

const guarda = new Schema({ _id: String, revisao: Number }, options);

const EmissaoTiss = model('EmissaoTiss', emissao, 'tiss_emissoes');
const SequenciaEmissaoTiss = model('SequenciaEmissaoTiss', contador, 'tiss_sequencias_emissao');
const GuardaEmissaoTiss = model('GuardaEmissaoTiss', guarda, 'tiss_guardas_emissao');
module.exports = { EmissaoTiss, SequenciaEmissaoTiss, GuardaEmissaoTiss };
