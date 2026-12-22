const Appointment = require('./appointment.model.js');
const mongoose = require('mongoose');
const Patient = require('../patients/patient.model.js');
const PatientService = require('../patients/patient.service.js');
const { ExecucaoAssistencial } = require('../patients/execucao.model.js');
const User = require('../users/user.model.js');
const { validarPlanoConvenio } = require('../tiss/tiss.agenda.js');
const completarNomesDeAgenda = require('../tiss/tiss.agenda.nomes.js');
const escreverNaAgenda = require('./appointment.guarda.js');
const {
    fusoHorario, duracaoMinutos, erroAgenda, interpretarDataAgendamento, diaDaAgenda,
    comecoDoDia, intervalo, estaNaJornada, calcularHorariosDisponiveis, cruzaIntervalo
} = require('./appointment.horarios.js');

class AppointmentService {
    buildRecurringDates(startDate, daysWindow = 30) {
        const diaMs = 86_400_000;
        return Array.from({ length: Math.floor(daysWindow / 7) + 1 }, (_, i) =>
            new Date(startDate.getTime() + i * 7 * diaMs));
    }

    buildAppointmentScopeFilter(userId, clinicaId) {
        if (clinicaId) {
            return { clinicaId };
        }

        return {
            clinicaId: null,
            profissionalId: userId
        };
    }

    normalizeUniqueDates(dates) {
        const uniqueMap = new Map();
        dates.forEach((date) => {
            uniqueMap.set(new Date(date).toISOString(), new Date(date));
        });

        return Array.from(uniqueMap.values()).sort((a, b) => a.getTime() - b.getTime());
    }

    async validateScheduleConflicts({ dates, patientId, profissionalId, clinicaId, duration, excludeAppointmentId, sessao }) {
        const conflito = await Appointment.findOne({
            ...this.buildAppointmentScopeFilter(profissionalId, clinicaId),
            ...(excludeAppointmentId && { _id: { $ne: excludeAppointmentId } }),
            status: { $ne: 'cancelado' },
            $and: [
                { $or: [{ profissionalId }, { patientId }] },
                { $or: dates.map(data => cruzaIntervalo(intervalo(data, duration))) }
            ]
        }).select('profissionalId').read('primary').session(sessao ?? null).lean();
        if (!conflito) return;
        const mesmoProfissional = String(conflito.profissionalId) === String(profissionalId);
        throw erroAgenda(409, mesmoProfissional
            ? 'O profissional já tem atendimento nesse intervalo.'
            : 'O paciente já tem atendimento nesse intervalo.');
    }

    async getProfessionalSchedule(profissionalId, clinicaId, sessao) {
        return User.findOne({ _id: profissionalId, clinicaId: clinicaId || null, isActive: true, role: { $ne: 'recepcionista' } })
            .select('horariosTrabalho').read('primary').session(sessao ?? null).lean();
    }

    async getAvailability(date, profissionalId, userId, clinicaId, role) {
        const alvo = profissionalId || userId;
        if (String(alvo) !== String(userId) && (!clinicaId || !['administrador', 'recepcionista'].includes(role))) {
            throw erroAgenda(403, 'A recepção e a administração podem consultar outros profissionais da clínica.');
        }
        const profissional = await this.getProfessionalSchedule(alvo, clinicaId);
        if (!profissional) throw erroAgenda(404, 'Profissional indisponível nesta clínica.');
        const configurado = Array.isArray(profissional.horariosTrabalho);
        if (!configurado || profissional.horariosTrabalho.length === 0) {
            return { profissionalId: alvo, date, fusoHorario, configurado, duracaoMinutos, horarios: [] };
        }
        const inicio = comecoDoDia(date);
        const agendamentos = await Appointment.find({
            clinicaId: clinicaId || null,
            profissionalId: alvo,
            status: { $ne: 'cancelado' },
            ...cruzaIntervalo(intervalo(inicio, 1440))
        }).select('appointmentDate durationMinutes').read('primary').lean();
        return {
            profissionalId: alvo, date, fusoHorario, configurado, duracaoMinutos,
            horarios: calcularHorariosDisponiveis(profissional.horariosTrabalho, date, agendamentos)
        };
    }

    async validateProfessionalSchedule(profissionalId, clinicaId, dates, duration, sessao) {
        const profissional = await this.getProfessionalSchedule(profissionalId, clinicaId, sessao);
        if (!profissional) throw erroAgenda(404, 'Profissional indisponível nesta clínica.');
        if (!estaNaJornada(profissional.horariosTrabalho, dates, duration)) {
            throw erroAgenda(422, 'O intervalo fica fora do horário de trabalho do profissional.');
        }
    }

    // Cria um agendamento garantindo o vínculo com clínica ou profissional privado
    async createAppointment(appointmentData, userId, clinicaId, role) {
        const initialDate = interpretarDataAgendamento(appointmentData.appointmentDate);
        const profissionalId = appointmentData.profissionalId || userId;
        const paraOutro = String(profissionalId) !== String(userId);
        const paciente = appointmentData.convenio || paraOutro
            ? await Patient.exists({ _id: appointmentData.patientId, ...(clinicaId ? { clinicaId } : { clinicaId: null, profissionalId: userId }) })
            : await PatientService.findAccessiblePatient(appointmentData.patientId, userId, clinicaId);
        if (!paciente) throw Object.assign(new Error('Paciente indisponível nesta agenda.'), { statusCode: 404 });
        if (paraOutro) {
            if (!clinicaId || !['administrador', 'recepcionista'].includes(role)) {
                throw Object.assign(new Error('Somente a recepção e a administração podem selecionar outro profissional.'), { statusCode: 403 });
            }
            if (!await User.exists({ _id: profissionalId, clinicaId, isActive: true, role: { $ne: 'recepcionista' } })) {
                throw Object.assign(new Error('Profissional indisponível nesta clínica.'), { statusCode: 404 });
            }
        }
        const isRecurring = Boolean(appointmentData.isRecurring);
        const recurrenceWindowDays = 30;
        const generatedDates = isRecurring
            ? this.buildRecurringDates(initialDate, recurrenceWindowDays)
            : [initialDate];

        const uniqueDates = this.normalizeUniqueDates(generatedDates);
        const resumos = new Map();
        if (appointmentData.convenio) {
            for (const data of uniqueDates) {
                const resumo = await validarPlanoConvenio({ clinicaId, usuarioId: userId }, appointmentData.patientId, diaDaAgenda(data), appointmentData.convenio);
                resumos.set(data.getTime(), resumo);
            }
        }

        const recurrenceSeriesId = isRecurring ? new mongoose.Types.ObjectId() : null;
        const finalData = uniqueDates.map((appointmentDate) => ({
            patientId: appointmentData.patientId,
            profissionalId,
            clinicaId: clinicaId || null,
            appointmentDate,
            notes: appointmentData.notes,
            ...(appointmentData.convenio ? {
                convenio: { ...appointmentData.convenio, ...resumos.get(appointmentDate.getTime()), planejadoPor: userId }
            } : {}),
            status: 'agendado',
            recurrenceSeriesId,
            recurrencePattern: isRecurring ? 'weekly' : 'none'
        }));

        const createdAppointments = await escreverNaAgenda(userId, clinicaId, async sessao => {
            await this.validateProfessionalSchedule(profissionalId, clinicaId, uniqueDates, duracaoMinutos, sessao);
            await this.validateScheduleConflicts({
                dates: uniqueDates,
                patientId: appointmentData.patientId,
                profissionalId,
                clinicaId,
                sessao
            });
            return Appointment.insertMany(finalData, { ordered: true, session: sessao });
        });

        return {
            appointments: createdAppointments,
            recurrence: {
                enabled: isRecurring,
                seriesId: recurrenceSeriesId,
                windowDays: recurrenceWindowDays
            }
        };
    }

    async rescheduleAppointment(appointmentId, appointmentDate, userId, clinicaId) {
        const newDate = interpretarDataAgendamento(appointmentDate);

        return escreverNaAgenda(userId, clinicaId, async sessao => {
            const filter = { ...this.buildAppointmentScopeFilter(userId, clinicaId), _id: appointmentId };
            const appointment = await Appointment.findOne(filter)
                .select('patientId profissionalId appointmentDate durationMinutes status convenio execucaoAgendaId')
                .session(sessao ?? null).lean();

            if (!appointment) return null;
            if (appointment.execucaoAgendaId) throw erroAgenda(409, 'Corrija a confirmação antes de remarcar este atendimento.');
            if (appointment.convenio) {
                await validarPlanoConvenio({ clinicaId, usuarioId: userId }, appointment.patientId, diaDaAgenda(newDate), appointment.convenio);
            }
            const duration = appointment.durationMinutes > 0 ? appointment.durationMinutes : duracaoMinutos;
            await this.validateProfessionalSchedule(appointment.profissionalId, clinicaId, [newDate], duration, sessao);

            await this.validateScheduleConflicts({
                dates: [newDate],
                patientId: appointment.patientId,
                profissionalId: appointment.profissionalId,
                clinicaId,
                duration,
                excludeAppointmentId: appointmentId,
                sessao
            });

            const updated = await Appointment.findOneAndUpdate(
                { ...filter, appointmentDate: appointment.appointmentDate, status: appointment.status },
                { $set: {
                    appointmentDate: newDate,
                    ...(appointment.convenio && { 'convenio.planejadoPor': userId })
                } },
                { returnDocument: 'after', runValidators: true, session: sessao }
            );

            if (!updated) {
                const error = new Error('O agendamento foi alterado. Atualize a agenda e tente novamente.');
                error.statusCode = 409;
                throw error;
            }

            return updated;
        });
    }

    // Busca agendamentos do dia ou período filtrando por clínica ou profissional
    async getAppointments(userId, clinicaId, dateStr) {
        const { inicio, fim } = intervalo(comecoDoDia(dateStr), 1440);
        const filter = { ...this.buildAppointmentScopeFilter(userId, clinicaId), appointmentDate: { $gte: inicio, $lt: fim } };

        const pacientesDaAgenda = clinicaId
            ? { $or: [{ clinicaId }, { clinicaId: null, profissionalId: userId }] }
            : { clinicaId: null, profissionalId: userId };
        const appointments = await Appointment.find(filter)
            .populate({ path: 'patientId', match: pacientesDaAgenda, select: 'name cpf phone' })
            .populate({ path: 'profissionalId', match: { clinicaId: clinicaId || null }, select: 'name' })
            .sort({ appointmentDate: 1 });
        const agendas = appointments.map(documento => {
            const agenda = documento.toObject();
            return {
                ...agenda, profissionalId: documento.populated('profissionalId') ?? agenda.profissionalId,
                profissionalNome: agenda.profissionalId?.name ?? null
            };
        });
        await completarNomesDeAgenda(clinicaId, agendas).catch(() => {});
        if (clinicaId && agendas.length) {
            const realizadas = await ExecucaoAssistencial.distinct('agendamentoId', {
                clinicaId, agendamentoId: { $in: agendas.map(item => item._id) }
            }).read('primary');
            const confirmadas = new Set(realizadas.map(String));
            for (const agenda of agendas) agenda.execucaoConfirmada = confirmadas.has(String(agenda._id));
        }
        return agendas;
    }

    async updateStatus(appointmentId, status, userId, clinicaId) {
        const filtro = { _id: appointmentId, ...this.buildAppointmentScopeFilter(userId, clinicaId) };
        if (clinicaId && status !== 'atendido') filtro.execucaoAgendaId = { $exists: false };
        if (status === 'cancelado') {
            return Appointment.findOneAndUpdate(filtro, { $set: { status } }, { returnDocument: 'after' });
        }
        const cancelado = { $eq: ['$status', 'cancelado'] };
        // Mudanças entre estados ativos não ocupam um intervalo novo. Um cancelado só volta após checagem.
        const atual = await Appointment.findOneAndUpdate(filtro, [{ $set: {
            status: { $cond: [cancelado, '$status', status] },
            updatedAt: { $cond: [cancelado, '$updatedAt', '$$NOW'] }
        } }], { returnDocument: 'after', updatePipeline: true, timestamps: false });
        if (!atual || atual.status === status) return atual;

        return escreverNaAgenda(userId, clinicaId, async sessao => {
            const registro = await Appointment.findOne(filtro).session(sessao ?? null).lean();
            if (!registro) return null;
            if (registro.status !== 'cancelado') throw erroAgenda(409, 'O agendamento foi alterado. Atualize a agenda e tente novamente.');
            const { appointmentDate, profissionalId, patientId, convenio, durationMinutes } = registro;
            const duration = durationMinutes > 0 ? durationMinutes : duracaoMinutos;
            if (convenio) {
                await validarPlanoConvenio({ clinicaId, usuarioId: userId }, patientId, diaDaAgenda(appointmentDate), convenio);
            }
            await this.validateProfessionalSchedule(profissionalId, clinicaId, [appointmentDate], duration, sessao);
            await this.validateScheduleConflicts({ dates: [appointmentDate], patientId, profissionalId, clinicaId,
                duration, excludeAppointmentId: appointmentId, sessao });
            return Appointment.findOneAndUpdate({ ...filtro, status: 'cancelado' }, { $set: {
                status,
                ...(convenio && { 'convenio.planejadoPor': userId })
            } }, { returnDocument: 'after', runValidators: true, session: sessao });
        });
    }
}

module.exports = new AppointmentService();
