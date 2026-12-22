const mongoose = require('mongoose');
const signingRecordSchema = require('./signingRecord.schema.js');

const evolutionSchema = new mongoose.Schema({
    patientId: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', required: true },
    belongsTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    agendamentoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Appointment', immutable: true },
    clinicaId: { type: mongoose.Schema.Types.ObjectId, ref: 'Clinica', immutable: true, select: false },
    tissEmissaoGuard: { type: mongoose.Schema.Types.ObjectId, select: false },
    diagnosis:{
    Cid:{type:mongoose.Schema.Types.String ,ref: 'medical_records' },
    description:{ type:mongoose.Schema.Types.String,ref: 'medical_records' }
    },
    evolutionText:{ type: String },
    conduct:{ type: String },
    patientRecommendations:{ type: String },
    canceled: { type: Boolean, default: false },
    canceledAt: { type: Date, default: null },
    canceledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    signingRecord: { type: signingRecordSchema, default: () => ({}) },
}, { timestamps: true });

const Evolution = mongoose.models.Evolution || mongoose.model('Evolution', evolutionSchema, 'evolutions');

module.exports = Evolution;
