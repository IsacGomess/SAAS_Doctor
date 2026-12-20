const mongoose = require('mongoose');
const { modeloSchema } = require('../tiss/tiss.modelo-faturamento.js');

const clinicaSchema = new mongoose.Schema({
    name: { type: String, required: true },
    cnpj: { type: String },
    address: { type: String },
    phone: { type: String },
    email: { type: String },
    donoId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    tissModeloFaturamento: { type: modeloSchema, select: false },
}, { timestamps: true });

const Clinica = mongoose.model('Clinica', clinicaSchema, 'clinicas');
module.exports = Clinica;
