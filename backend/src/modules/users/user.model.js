const { cboProfissional } = require('./user.credenciais.js');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');
const { horariosTrabalhoSchema } = require('./user.horarios.js');

const faixaTrabalhoSchema = new mongoose.Schema({
    diaSemana: { type: Number, required: true },
    inicio: { type: String, required: true },
    fim: { type: String, required: true }
}, { _id: false });

const userSchema = new mongoose.Schema({
    name:{ type: String, required: true },
    email:{ type: String, required: true,unique:true},
    password:{type: String, required: true },
    registroProf:{ type: String},
    profissao: { type: String, default: null },
    conselhoProfissional: { type: String, default: null },
    conselhoUf: { type: String, default: null },
    numeroRegistroProfissional: { type: String, default: null },
    cboTiss: { type: String, trim: true, validate: valor => valor == null || cboProfissional.safeParse(valor).success, default: null },
    horariosTrabalho: {
        type: [faixaTrabalhoSchema],
        default: undefined,
        validate: {
            validator: faixas => horariosTrabalhoSchema.safeParse(
                faixas?.map(({ diaSemana, inicio, fim }) => ({ diaSemana, inicio, fim })) ?? null
            ).success,
            message: 'Horários de trabalho inválidos.'
        }
    },
    valorParticularPadrao: { type: Number, min: 0, default: null },
    specialty:[{name:String,surgeon:String}],
    phone:{ type: String },
    observations:{ type: String },
    role: { type: String, enum: ['administrador', 'medico', 'enfermeiro', 'recepcionista', 'fisioterapeuta', 'nutricionista', 'esteticista', 'dentista', 'nutrologo'], default: 'recepcionista' },
    isActive: { type: Boolean, default: true },
    clinicaId: { type: mongoose.Schema.Types.ObjectId, ref: 'Clinica', default: null },
    resetPasswordToken: {
    type: String,
    default: null
    },
    tokenVersion: {
    type: Number,
    default: 0
    },
    resetPasswordExpires: {
        type: Date,
        default: null
    }
    
}, { timestamps: true });

// Middleware para hash da senha antes de salvar o usuário
userSchema.pre('save', async function() {
    // Se a senha não foi modificada, apenas segue em frente
    if (!this.isModified('password')) {
        return;
    }
    try {
       
        const salt = await bcrypt.genSalt(10);
        this.password = await bcrypt.hash(this.password, salt);
    
    } catch (err) {
        next(err);
    }
});

const User = mongoose.model('User', userSchema, 'users');


module.exports = User;
