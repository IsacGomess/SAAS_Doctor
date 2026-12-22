const AppointmentService = require('./appoint.service.js');
const atualizarRealizacao = require('./appointment.realizacao.js');
const User = require('../users/user.model.js');
// Importa os schemas do Passo 1
const {
    createAppointmentSchema, listAppointmentSchema, updateStatusSchema, rescheduleAppointmentSchema, disponibilidadeSchema
} = require('./appointment.validator.js');

exports.create = async (req, res) => {
    // 🛡️ VALIDAÇÃO DO ZOD DIRECTA NO CONTROLLER
    const validation = createAppointmentSchema.safeParse(req.body);
    if (!validation.success) {
        return res.status(400).json({ success: false, errors: validation.error.format() });
    }

    try {
        const userId = req.userId;
        const clinicaId = req.clinicaId;

        if (!userId) {
            return res.status(401).json({ success: false, message: "Usuário não autenticado." });
        }

        const result = await AppointmentService.createAppointment(validation.data, userId, clinicaId, req.user?.role);
        const appointments = result?.appointments || [];
        const recurrence = result?.recurrence || { enabled: false };
        
        return res.status(201).json({
            success: true,
            message: recurrence.enabled
                ? `Agendamentos recorrentes criados com sucesso (${appointments.length} ocorrências).`
                : "Agendamento realizado com sucesso!",
            appointment: appointments[0] || null,
            appointments,
            createdCount: appointments.length,
            recurrence
        });
    } catch (error) {
        const statusCode = error?.statusCode || error?.status || 500;
        return res.status(statusCode).json({ success: false, error: statusCode < 500 ? error.message : 'Não foi possível criar o agendamento.' });
    }
};

exports.listProfessionals = async (req, res) => {
    const equipe = req.clinicaId && ['administrador', 'recepcionista'].includes(req.user.role);
    const filtro = equipe
        ? { clinicaId: req.clinicaId, isActive: true, role: { $ne: 'recepcionista' } }
        : { _id: req.userId, isActive: true, role: { $ne: 'recepcionista' } };
    const profissionais = await User.find(filtro).select('name role cboTiss').sort({ name: 1 }).lean();
    res.set('Cache-Control', 'private, no-store');
    return res.json({ success: true, profissionais });
};

exports.disponibilidade = async (req, res, next) => {
    const validation = disponibilidadeSchema.safeParse(req.query);
    if (!validation.success) {
        return res.status(400).json({ success: false, errors: validation.error.format() });
    }
    try {
        const { date, profissionalId } = validation.data;
        const disponibilidade = await AppointmentService.getAvailability(
            date, profissionalId, req.userId, req.clinicaId, req.user.role
        );
        res.set('Cache-Control', 'private, no-store');
        return res.json({ success: true, ...disponibilidade });
    } catch (error) {
        if (!error.statusCode) return next(error);
        return res.status(error.statusCode).json({ success: false, error: error.message });
    }
};

exports.listByDate = async (req, res) => {
    // 🛡️ VALIDAÇÃO DO ZOD DIRECTA NA QUERY
    const validation = listAppointmentSchema.safeParse(req.query);
    if (!validation.success) {
        return res.status(400).json({ success: false, errors: validation.error.format() });
    }

    try {
        const userId = req.userId;
        const clinicaId = req.clinicaId;
        const { date } = req.query;

        const appointments = await AppointmentService.getAppointments(userId, clinicaId, date);
        
        return res.status(200).json({ success: true, appointments });
    } catch (error) {
        return res.status(500).json({ success: false, error: 'Não foi possível consultar a agenda.' });
    }
};

exports.reschedule = async (req, res, next) => {
    const validation = rescheduleAppointmentSchema.safeParse({ id: req.params.id, body: req.body });
    if (!validation.success) {
        return res.status(400).json({
            success: false,
            message: 'Dados de remarcação inválidos.',
            errors: validation.error.format()
        });
    }

    try {
        const { id, body: { appointmentDate } } = validation.data;
        const appointment = await AppointmentService.rescheduleAppointment(id, appointmentDate, req.userId, req.clinicaId);

        if (!appointment) {
            return res.status(404).json({ success: false, message: 'Agendamento não encontrado.' });
        }

        return res.status(200).json({ success: true, appointment });
    } catch (error) {
        if (!error.statusCode && !error.status) return next(error);

        return res.status(error.statusCode || error.status).json({ success: false, error: error.message });
    }
};

exports.updateStatus = async (req, res) => {
    // 🛡️ VALIDAÇÃO JUNTANDO PARAMS E BODY
    const validation = updateStatusSchema.safeParse({
        id: req.params.id, status: req.body.status, estornarExecucaoId: req.body.estornarExecucaoId, horarioRealizado: req.body.horarioRealizado
    });
    if (!validation.success) {
        return res.status(400).json({ success: false, errors: validation.error.format() });
    }

    try {
        const { id, status, estornarExecucaoId, horarioRealizado } = validation.data;
        if (status === 'atendido' || estornarExecucaoId) {
            const escopo = { _id: id, ...AppointmentService.buildAppointmentScopeFilter(req.userId, req.clinicaId) };
            const realizado = await atualizarRealizacao(escopo, { id: req.userId,
                role: req.user.role, registroProf: req.user.registroProf }, estornarExecucaoId, horarioRealizado);
            if (realizado) return res.json({ success: true, ...realizado });
        }
        const updated = await AppointmentService.updateStatus(id, status, req.userId, req.clinicaId);

        if (!updated) {
            return res.status(404).json({ success: false, message: "Agendamento não encontrado." });
        }

        return res.status(200).json({
            success: true,
            message: `Status atualizado para ${status}!`,
            appointment: updated
        });
    } catch (error) {
        const statusCode = error.statusCode || error.status || 500;
        return res.status(statusCode).json({
            success: false,
            error: statusCode < 500 ? error.message : 'Não foi possível atualizar o agendamento.'
        });
    }
};
