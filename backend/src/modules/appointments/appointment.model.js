const mongoose = require('mongoose');

const convenioSchema = new mongoose.Schema({
    codigoCobertura: { type: String, required: true },
    codigoTuss: { type: String, required: true },
    operadoraId: { type: mongoose.Schema.Types.ObjectId, ref: 'OperadoraTiss' },
    nome: String,
    procedimentoNome: String,
    autorizacaoId: { type: mongoose.Schema.Types.ObjectId, ref: 'AutorizacaoTiss' },
    solicitanteId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    planejadoPor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', select: false }
}, { _id: false });

function ocultarAutorDoPlano(_documento, agenda) {
    if (agenda.convenio) delete agenda.convenio.planejadoPor;
    return agenda;
}

const appointmentSchema = new mongoose.Schema({
    patientId: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', required: true },
    profissionalId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    clinicaId: { type: mongoose.Schema.Types.ObjectId, ref: 'Clinica', default: null },
    appointmentDate: { type: Date, required: true }, // Guarda data e hora juntas
    durationMinutes: { type: Number, default: 30 },
    status: { 
        type: String, 
        enum: ['agendado', 'confirmado', 'cancelado', 'atendido'], 
        default: 'agendado' 
    },
    notes: { type: String, default: '' },
    convenio: { type: convenioSchema, default: undefined },
    execucaoAgendaId: { type: mongoose.Schema.Types.ObjectId, ref: 'ExecucaoAssistencial' },
    recurrenceSeriesId: { type: mongoose.Schema.Types.ObjectId, default: null },
    recurrencePattern: {
        type: String,
        enum: ['none', 'weekly'],
        default: 'none'
    }
}, {
    timestamps: true,
    toJSON: { transform: ocultarAutorDoPlano },
    toObject: { transform: ocultarAutorDoPlano }
});

appointmentSchema.index({ clinicaId: 1, status: 1, appointmentDate: 1 });
appointmentSchema.index({ clinicaId: 1, profissionalId: 1, appointmentDate: 1 });
appointmentSchema.index({ clinicaId: 1, patientId: 1, appointmentDate: 1 });
appointmentSchema.index({ recurrenceSeriesId: 1, appointmentDate: 1 });

const Appointment = mongoose.models.Appointment || mongoose.model('Appointment', appointmentSchema, 'appointments');

module.exports = Appointment;
