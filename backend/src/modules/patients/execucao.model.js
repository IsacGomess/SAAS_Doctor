const { Schema, model } = require('mongoose');

const id = ref => ({ type: Schema.Types.ObjectId, ref, required: true });
const codigoProcedimento = /^\d{8}$/;
const horario = /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/;
const limiteItens = 100;

const itemSchema = new Schema({
  codigoTuss: { type: String, required: true, match: codigoProcedimento },
  horaInicial: { type: String, match: horario },
  horaFinal: { type: String, match: horario }
}, { strict: 'throw' });

const schema = new Schema({
  _id: { type: Schema.Types.ObjectId, auto: true },
  clinicaId: id('Clinica'),
  pacienteId: id('Patient'),
  executanteId: id('User'),
  agendamentoId: { type: Schema.Types.ObjectId, ref: 'Appointment' },
  modalidade: { type: String, required: true, enum: ['particular', 'convenio'] },
  dataRealizacao: { type: String, required: true },
  assinadaEm: { type: Date, required() { return !this.confirmadaPor; } },
  confirmadaPor: { type: Schema.Types.ObjectId, ref: 'User', immutable: true },
  credencialExecutante: { type: new Schema({
    name: String, conselhoProfissional: String, conselhoUf: String, numeroRegistroProfissional: String, cboTiss: String
  }, { _id: false, strict: 'throw' }), immutable: true },
  statusAgendaAnterior: { type: String, enum: ['agendado', 'confirmado', 'atendido'], immutable: true },
  confirmadaEm: { type: Date, required: true, default: Date.now },
  estorno: { type: new Schema({
    agendamentoId: id('Appointment'), usuarioId: id('User'), em: { type: Date, required: true }
  }, { _id: false, strict: 'throw' }) },
  itens: { type: [itemSchema], required: true, validate: itens => itens.length > 0 && itens.length <= limiteItens }
}, { autoCreate: false, autoIndex: false, strict: 'throw' });

schema.index({ clinicaId: 1, modalidade: 1, _id: 1 });
schema.index({ clinicaId: 1, agendamentoId: 1 }, {
  unique: true, partialFilterExpression: { agendamentoId: { $type: 'objectId' } }
});

const ExecucaoAssistencial = model('ExecucaoAssistencial', schema, 'execucoes_assistenciais');
module.exports = { ExecucaoAssistencial, codigoProcedimento, horario, limiteItens };
