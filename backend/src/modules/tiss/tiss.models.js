const mongoose = require('mongoose');

const { Schema } = mongoose;

const CAPACIDADES_TISS = Object.freeze({
  leitura: 'tiss.read',
  configuracao: 'tiss.config.manage'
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

const convenioOperadoraSchema = new Schema({
  clinicaId: objectId('Clinica', { immutable: true }),
  convenioId: objectId('Convenio', { immutable: true }),
  operadoraId: objectId('OperadoraTiss', { immutable: true }),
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

const entidadeFaturadoraSchema = new Schema({
  clinicaId: objectId('Clinica'),
  codigo: codigoInterno(),
  nome: nome(),
  documento: { type: documentoSchema, required: true, select: false }
}, options);

entidadeFaturadoraSchema.index({ clinicaId: 1, codigo: 1 }, { unique: true });

const unidadeExecutanteSchema = new Schema({
  clinicaId: objectId('Clinica'),
  codigo: codigoInterno(),
  nome: nome(),
  cnes: { type: String, match: /^\d{7}$/ }
}, options);

unidadeExecutanteSchema.index({ clinicaId: 1, codigo: 1 }, { unique: true });

const contratoVersaoSchema = new Schema({
  clinicaId: objectId('Clinica'),
  codigo: codigoInterno(),
  versao: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  operadoraId: objectId('OperadoraTiss'),
  entidadeFaturadoraId: objectId('EntidadeFaturadoraTiss'),
  unidadeExecutanteId: objectId('UnidadeExecutanteTiss'),
  codigoPrestador: { type: String, required: true, trim: true, maxlength: 14 },
  vigencia: { type: vigenciaSchema, required: true },
  comunicacao: { type: String, required: true, match: /^\d{2}\.\d{2}\.\d{2}$/ },
  formatoRemessa: { type: String, required: true, enum: ['xml', 'zip'] },
  limiteGuias: { type: Number, required: true, min: 1, max: 100, validate: Number.isSafeInteger }
}, options);

contratoVersaoSchema.index({ clinicaId: 1, codigo: 1, versao: 1 }, { unique: true });
contratoVersaoSchema.index({ clinicaId: 1, codigo: 1, 'vigencia.inicio': 1 });

const coberturaSchema = new Schema({
  clinicaId: objectId('Clinica'),
  pacienteId: objectId('Patient'),
  codigoContrato: codigoInterno(),
  carteira: { type: String, required: true, trim: true, maxlength: 20, select: false },
  validadeCarteira: { type: String, validate: dataCalendario },
  vigencia: { type: vigenciaSchema, required: true }
}, options);

coberturaSchema.index({ clinicaId: 1, pacienteId: 1, 'vigencia.inicio': 1 });

module.exports = {
  CAPACIDADES_TISS,
  OperadoraTiss: mongoose.model('OperadoraTiss', operadoraSchema, 'tiss_operadoras'),
  ConcessaoTiss: mongoose.model('ConcessaoTiss', concessaoSchema, 'tiss_concessoes'),
  ConvenioOperadora: mongoose.model('ConvenioOperadora', convenioOperadoraSchema, 'tiss_convenios_operadoras'),
  EntidadeFaturadoraTiss: mongoose.model('EntidadeFaturadoraTiss', entidadeFaturadoraSchema, 'tiss_entidades_faturadoras'),
  UnidadeExecutanteTiss: mongoose.model('UnidadeExecutanteTiss', unidadeExecutanteSchema, 'tiss_unidades_executantes'),
  ContratoTissVersao: mongoose.model('ContratoTissVersao', contratoVersaoSchema, 'tiss_contratos_versoes'),
  CoberturaPacienteTiss: mongoose.model('CoberturaPacienteTiss', coberturaSchema, 'tiss_coberturas')
};
