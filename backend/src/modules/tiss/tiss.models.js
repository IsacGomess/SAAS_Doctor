const mongoose = require('mongoose');
const { modeloSchema } = require('./tiss.modelo-faturamento.js');
const { cpfExecutante, grauParticipacao, modalidadesHonorarios } = require('./tiss.equipe.js');

const { Schema } = mongoose;

const CAPACIDADES_TISS = Object.freeze({
  leitura: 'tiss.read',
  configuracao: 'tiss.config.manage',
  autorizacoes: 'tiss.auth.manage',
  emissao: 'tiss.billing.manage',
  download: 'tiss.billing.export'
});
const CAPACIDADES_VALIDAS = Object.values(CAPACIDADES_TISS);

const options = { autoCreate: false, autoIndex: false, strict: 'throw' };
const objectId = (ref, extra = {}) => ({ type: Schema.Types.ObjectId, ref, required: true, ...extra });
const codigoInterno = () => ({ type: String, required: true, trim: true, maxlength: 64 });
const nome = () => ({ type: String, required: true, trim: true, maxlength: 150 });

function dataCalendario(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;

  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const vigenciaSchema = new Schema({
  inicio: { type: String, required: true, validate: dataCalendario },
  fim: {
    type: String,
    default: null,
    validate(value) {
      return value === null || (dataCalendario(value) && value > this.inicio);
    }
  }
}, { _id: false, strict: 'throw' });

const operadoraSchema = new Schema({
  registroAns: { type: String, required: true, match: /^\d{6}$/ },
  nome: nome(),
  nomeBusca: { type: String, maxlength: 400, select: false },
  origem: { type: String, enum: ['ANS_CADOP'] },
  ativa: { type: Boolean, required: true }
}, options);

operadoraSchema.index({ registroAns: 1 }, { unique: true });
operadoraSchema.index({ ativa: 1, registroAns: 1 });

const concessaoSchema = new Schema({
  clinicaId: objectId('Clinica'),
  usuarioId: objectId('User'),
  capacidades: {
    type: [{ type: String, enum: CAPACIDADES_VALIDAS }],
    required: true,
    validate: values => values.length > 0 && new Set(values).size === values.length
  },
  revogadoEm: { type: Date, default: null }
}, options);

concessaoSchema.index({ clinicaId: 1, usuarioId: 1 }, { unique: true });

const credenciamentoExecutante = new Schema({
  profissionalId: objectId('User'),
  cpf: { type: String, validate: valor => cpfExecutante.safeParse(valor).success },
  codigoPrestador: { type: String, maxlength: 14 },
  codigoTuss: { type: String, match: /^\d{8}$/ },
  grauPart: { type: String, match: grauParticipacao }
}, { _id: false, strict: 'throw' });

const convenioOperadoraSchema = new Schema({
  clinicaId: objectId('Clinica', { immutable: true }),
  convenioId: objectId('Convenio', { immutable: true }),
  operadoraId: objectId('OperadoraTiss', { immutable: true }),
  modeloFaturamento: { type: modeloSchema },
  credenciamentosExecutantes: { type: [credenciamentoExecutante], default: undefined },
  criadoPor: objectId('User', { immutable: true }),
  requestId: { type: String, required: true, lowercase: true, minlength: 36, maxlength: 36, immutable: true }
}, { ...options, timestamps: { createdAt: true, updatedAt: false } });

convenioOperadoraSchema.index({ clinicaId: 1, convenioId: 1 }, { unique: true });
convenioOperadoraSchema.index({ clinicaId: 1, criadoPor: 1, requestId: 1 }, { unique: true });

const documentoSchema = new Schema({
  tipo: { type: String, required: true, enum: ['cpf', 'cnpj'] },
  numero: {
    type: String,
    required: true,
    uppercase: true,
    validate(value) {
      return this.tipo === 'cpf' ? /^\d{11}$/.test(value) : /^[A-Z0-9]{12}\d{2}$/.test(value);
    }
  }
}, { _id: false, strict: 'throw' });

const auditoriaConfiguracaoSchema = new Schema({
  atorId: objectId('User'),
  operacao: { type: String, required: true },
  requestId: { type: String, required: true, minlength: 36, maxlength: 36 },
  hash: { type: String, required: true, match: /^[0-9a-f]{64}$/ }
}, { _id: false, strict: 'throw' });

const auditoria = { type: auditoriaConfiguracaoSchema, immutable: true, select: false };
const configuracaoOptions = { ...options, timestamps: { createdAt: true, updatedAt: false } };

function indexarSolicitacao(schema) {
  schema.index({ clinicaId: 1, 'auditoria.atorId': 1, 'auditoria.operacao': 1, 'auditoria.requestId': 1 }, {
    unique: true,
    partialFilterExpression: { 'auditoria.requestId': { $type: 'string' } }
  });
}

const regrasContratoSchema = new Schema({
  autorizacao: { type: String, required: true, enum: ['sempre', 'nunca', 'por_procedimento'] },
  prazoEnvioDias: { type: Number, min: 1, validate: Number.isSafeInteger },
  limiteArquivoBytes: { type: Number, min: 1, validate: Number.isSafeInteger },
  agruparPorCompetencia: { type: Boolean, required: true },
  separarSeriados: { type: Boolean, required: true },
  exigirSeriadoCompleto: Boolean,
  guiaUnicaPorAutorizacao: Boolean,
  exigirComprovacao: Boolean,
  permitirValorZero: Boolean,
  exigirAssinaturaDigital: Boolean,
  modeloFaturamento: { type: modeloSchema },
  credenciamentosExecutantes: { type: [credenciamentoExecutante], default: undefined }
}, { _id: false, strict: 'throw' });

const codigoTuss22 = /^\d{8}$/;
const versaoTuss = /^\d{4}(?:0[1-9]|1[0-2])$/;
const tarifaSchema = new Schema({
  honorarios: { type: String, enum: modalidadesHonorarios },
  grauPart: { type: String, match: grauParticipacao },
  exigeIndicacaoClinica: Boolean,
  exigeDadosCirurgicos: Boolean,
  codigoTuss: { type: String, required: true, match: codigoTuss22 },
  valorCentavos: { type: Number, required: true, min: 0, max: 9_999_999_999, validate: Number.isSafeInteger },
  exigeAutorizacao: { type: Boolean }
}, { _id: false, strict: 'throw' });

const entidadeFaturadoraSchema = new Schema({
  clinicaId: objectId('Clinica'),
  codigo: codigoInterno(),
  nome: nome(),
  documento: { type: documentoSchema, required: true, select: false },
  auditoria
}, configuracaoOptions);

entidadeFaturadoraSchema.index({ clinicaId: 1, codigo: 1 }, { unique: true });
indexarSolicitacao(entidadeFaturadoraSchema);

const unidadeExecutanteSchema = new Schema({
  clinicaId: objectId('Clinica'),
  codigo: codigoInterno(),
  nome: nome(),
  cnes: { type: String, match: /^\d{7}$/ },
  auditoria
}, configuracaoOptions);

unidadeExecutanteSchema.index({ clinicaId: 1, codigo: 1 }, { unique: true });
indexarSolicitacao(unidadeExecutanteSchema);

const contratoVersaoSchema = new Schema({
  clinicaId: objectId('Clinica'),
  codigo: codigoInterno(),
  nome: { ...nome(), required: false },
  versao: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  rascunho: { type: Boolean, default: false },
  operadoraId: objectId('OperadoraTiss'),
  entidadeFaturadoraId: objectId('EntidadeFaturadoraTiss', { required() { return !this.rascunho; } }),
  unidadeExecutanteId: objectId('UnidadeExecutanteTiss', { required() { return !this.rascunho; } }),
  codigoPrestador: { type: String, required() { return !this.rascunho; }, trim: true, maxlength: 14 },
  vigencia: { type: vigenciaSchema, required: true },
  comunicacao: { type: String, required: true, match: /^\d{2}\.\d{2}\.\d{2}$/ },
  formatoRemessa: { type: String, required: true, enum: ['xml', 'zip'] },
  limiteGuias: { type: Number, required: true, min: 1, max: 100, validate: Number.isSafeInteger },
  ativo: { type: Boolean, default: true },
  regras: { type: regrasContratoSchema },
  catalogoTussVersao: { type: String, match: versaoTuss },
  tarifas: { type: [tarifaSchema], default: undefined },
  auditoria
}, configuracaoOptions);

contratoVersaoSchema.index({ clinicaId: 1, codigo: 1, versao: 1 }, { unique: true });
contratoVersaoSchema.index({ clinicaId: 1, codigo: 1, 'vigencia.inicio': 1 });
indexarSolicitacao(contratoVersaoSchema);

const coberturaSchema = new Schema({
  clinicaId: objectId('Clinica'),
  pacienteId: objectId('Patient'),
  convenioId: objectId('Convenio', { required() { return !this.codigoContrato; } }),
  codigoContrato: { ...codigoInterno(), required() { return !this.convenioId; } },
  codigo: { ...codigoInterno(), required() { return this.versao != null; } },
  versao: { type: Number, required() { return this.codigo != null; }, min: 1, validate: Number.isSafeInteger },
  ativo: { type: Boolean, default: true },
  plano: { type: String, trim: true, maxlength: 100 },
  carteira: { type: String, required: true, trim: true, maxlength: 20, select: false },
  validadeCarteira: { type: String, validate: value => value === null || dataCalendario(value) },
  vigencia: { type: vigenciaSchema, required: true },
  auditoria
}, configuracaoOptions);

coberturaSchema.index({ clinicaId: 1, pacienteId: 1, 'vigencia.inicio': 1 });
coberturaSchema.index({ clinicaId: 1, pacienteId: 1, codigo: 1, versao: 1 }, {
  unique: true,
  partialFilterExpression: { codigo: { $type: 'string' } }
});
indexarSolicitacao(coberturaSchema);

const catalogoTussSchema = new Schema({
  versao: { type: String, required: true, match: versaoTuss },
  tabela: { type: String, required: true, enum: ['22'] },
  fonte: { type: String, required: true, maxlength: 300 },
  sha256: { type: String, required: true, match: /^[0-9a-f]{64}$/ },
  totalTermos: { type: Number, required: true, min: 1, validate: Number.isSafeInteger }
}, configuracaoOptions);
catalogoTussSchema.index({ versao: 1, tabela: 1 }, { unique: true });

const termoTussSchema = new Schema({
  versao: { type: String, required: true, match: versaoTuss },
  tabela: { type: String, required: true, enum: ['22'] },
  codigo: { type: String, required: true, match: codigoTuss22 },
  termo: { type: String, required: true, maxlength: 500 },
  inicioVigencia: { type: String, required: true, validate: dataCalendario },
  fimVigencia: {
    type: String,
    default: null,
    validate(value) {
      return value === null || (dataCalendario(value) && value >= this.inicioVigencia);
    }
  },
  fimImplantacao: { type: String, default: null, validate: value => value === null || dataCalendario(value) }
}, options);
termoTussSchema.index({ versao: 1, tabela: 1, codigo: 1 }, { unique: true });

module.exports = {
  CAPACIDADES_TISS,
  dataCalendario,
  codigoTuss22,
  versaoTuss,
  OperadoraTiss: mongoose.model('OperadoraTiss', operadoraSchema, 'tiss_operadoras'),
  ConcessaoTiss: mongoose.model('ConcessaoTiss', concessaoSchema, 'tiss_concessoes'),
  ConvenioOperadora: mongoose.model('ConvenioOperadora', convenioOperadoraSchema, 'tiss_convenios_operadoras'),
  EntidadeFaturadoraTiss: mongoose.model('EntidadeFaturadoraTiss', entidadeFaturadoraSchema, 'tiss_entidades_faturadoras'),
  UnidadeExecutanteTiss: mongoose.model('UnidadeExecutanteTiss', unidadeExecutanteSchema, 'tiss_unidades_executantes'),
  ContratoTissVersao: mongoose.model('ContratoTissVersao', contratoVersaoSchema, 'tiss_contratos_versoes'),
  CoberturaPacienteTiss: mongoose.model('CoberturaPacienteTiss', coberturaSchema, 'tiss_coberturas'),
  CatalogoTussTiss: mongoose.model('CatalogoTussTiss', catalogoTussSchema, 'tiss_catalogos_tuss'),
  TermoTussTiss: mongoose.model('TermoTussTiss', termoTussSchema, 'tiss_termos_tuss')
};
