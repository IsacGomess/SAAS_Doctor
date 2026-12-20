const mongoose = require('mongoose');
const { credencialSolicitante } = require('./tiss.solicitantes.js');
const { codigoTuss22, dataCalendario, versaoTuss } = require('./tiss.models.js');

const { Schema } = mongoose;
const MAX_SESSOES_AUTORIZADAS = 1000;
const subdoc = { _id: false, strict: 'throw' };
const objetoId = ref => ({ type: Schema.Types.ObjectId, ref, required: true });
const dia = { type: String, required: true, validate: dataCalendario };
const codigo = { type: String, required: true, maxlength: 64 };
const inteiroPositivo = { type: Number, required: true, min: 1, validate: Number.isSafeInteger };

function procedimentosValidos(itens) {
  const codigos = new Set(itens.map(item => item.codigoTuss));
  const total = itens.reduce((soma, item) => soma + item.quantidadeAutorizada, 0);
  return itens.length > 0 && codigos.size === itens.length && total <= MAX_SESSOES_AUTORIZADAS;
}

const auditoria = new Schema({
  atorId: objetoId('User'),
  chave: { type: String, required: true },
  hash: { type: String, required: true, match: /^[0-9a-f]{64}$/ },
  origem: { type: String, enum: ['agenda'] },
  registradoEm: { type: Date, required: true }
}, subdoc);

const procedimento = new Schema({
  codigoTuss: { type: String, required: true, match: codigoTuss22 },
  quantidadeAutorizada: { ...inteiroPositivo, max: MAX_SESSOES_AUTORIZADAS }
}, subdoc);

const segredo = new Schema({
  versao: { type: Number, required: true, enum: [1] },
  nonce: { type: String, required: true, minlength: 16, maxlength: 16 },
  tag: { type: String, required: true, minlength: 24, maxlength: 24 },
  valor: { type: String, required: true, maxlength: 80 }
}, subdoc);

function realizacaoObrigatoria() {
  return this.tipo === 'realizacao';
}

const origemAssistencial = new Schema({
  evolucaoId: { ...objetoId('Evolution'), required() { return !this.execucaoId; } },
  execucaoId: { ...objetoId('ExecucaoAssistencial'), required: false },
  itemId: { type: Schema.Types.ObjectId, required: true },
  executanteId: objetoId('User'),
  agendamentoId: { type: Schema.Types.ObjectId, ref: 'Appointment' },
  assinadaEm: { type: Date, required() { return !this.execucaoId; } },
  confirmadaPor: { ...objetoId('User'), required() { return Boolean(this.execucaoId); } },
  confirmadaEm: { type: Date, required() { return Boolean(this.execucaoId); } },
  horaInicial: { type: String },
  horaFinal: { type: String }
}, subdoc);

const evento = new Schema({
  tipo: { type: String, required: true, enum: ['realizacao', 'comprovacao', 'faturamento', 'estorno'] },
  sessaoId: { type: Schema.Types.ObjectId, required: true },
  codigoTuss: { type: String, match: codigoTuss22, required: realizacaoObrigatoria },
  dataRealizacao: { ...dia, required: realizacaoObrigatoria },
  coberturaVersao: { ...inteiroPositivo, required: realizacaoObrigatoria },
  contratoVersao: { ...inteiroPositivo, required: realizacaoObrigatoria },
  catalogoTussVersao: { type: String, match: versaoTuss, required: realizacaoObrigatoria },
  origemAssistencial: { type: origemAssistencial },
  referencia: { type: String, required: true, maxlength: 100 },
  auditoria: { type: auditoria, required: true }
}, subdoc);

const vigencia = new Schema({
  inicio: dia,
  fim: { type: String, default: null, validate(value) { return value === null || (dataCalendario(value) && value >= this.inicio); } }
}, subdoc);

const contratadoSolicitante = new Schema({
  proprio: Boolean, codigo: String, codigoNaoInformado: Boolean, nome: String
}, subdoc);
const solicitacaoOriginal = new Schema({
  guiaPrincipal: { type: String, maxlength: 20 },
  validadeSenha: { ...dia, required: false },
  tipoIdent: { type: String, match: /^0[1-9]$/ },
  dataSolicitacao: { ...dia, required: false },
  indicacaoClinica: { type: String, maxlength: 500 },
  atendimentoRN: { type: String, enum: ['S', 'N'] },
  indicacaoAcidente: { type: String, enum: ['0', '1', '2', '9'] }
}, subdoc);

const schema = new Schema({
  clinicaId: objetoId('Clinica'),
  pacienteId: objetoId('Patient'),
  solicitanteId: { ...objetoId('User'), required() { return !this.solicitanteExternoId; } },
  solicitanteExternoId: { ...objetoId('SolicitanteExternoTiss'), required: false, immutable: true },
  solicitante: { type: credencialSolicitante, immutable: true },
  ajusteSolicitante: { type: credencialSolicitante },
  motivoCboDesconhecido: { type: String, maxlength: 240 },
  contratadoSolicitante: { type: contratadoSolicitante },
  solicitacaoOriginal: { type: solicitacaoOriginal },
  operadoraId: objetoId('OperadoraTiss'),
  codigoPrestador: { type: String, required: true, maxlength: 14 },
  codigoCobertura: codigo,
  coberturaVersao: inteiroPositivo,
  codigoContrato: codigo,
  contratoVersao: inteiroPositivo,
  catalogoTussVersao: { type: String, required: true, match: versaoTuss },
  numeroGuia: { type: String, required: true, maxlength: 20 },
  dispensada: { type: Boolean, immutable: true },
  senhaCifrada: { type: segredo, select: false },
  dataAutorizacao: { ...dia, required() { return !this.dispensada; } },
  vigencia: { type: vigencia, required: true },
  procedimentos: { type: [procedimento], required: true, validate: procedimentosValidos },
  auditoria: { type: auditoria, required: true, select: false },
  revisao: { type: Number, required: true, default: 0, min: 0, validate: Number.isSafeInteger },
  revisoesCadastro: { type: [new Schema({
    auditoria: { type: auditoria, required: true }, vigencia, procedimentos: [procedimento],
    ajusteSolicitante: { type: credencialSolicitante }, motivoCboDesconhecido: String,
    contratadoSolicitante: { type: contratadoSolicitante }, solicitacaoOriginal: { type: solicitacaoOriginal }
  }, subdoc)], select: false, default: undefined },
  eventos: { type: [evento], select: false },
  emissoes: { type: [new Schema({
    sessaoId: { type: Schema.Types.ObjectId, required: true },
    emissaoId: objetoId('EmissaoTiss'),
    numeroGuia: { type: String, required: true, maxlength: 20 }
  }, subdoc)], default: undefined, select: false },
  chavesUnicas: { type: [String], required: true, validate: itens => itens.length > 0, select: false }
}, { autoCreate: false, autoIndex: false, strict: 'throw' });

schema.index({ clinicaId: 1, operadoraId: 1, codigoPrestador: 1, numeroGuia: 1 }, { unique: true });
schema.index({ clinicaId: 1, chavesUnicas: 1 }, { unique: true });
schema.index({ clinicaId: 1, _id: 1 });
schema.index({ clinicaId: 1, pacienteId: 1, _id: 1 });

const AutorizacaoTiss = mongoose.model('AutorizacaoTiss', schema, 'tiss_autorizacoes');

module.exports = { AutorizacaoTiss, MAX_SESSOES_AUTORIZADAS, procedimentosValidos };
