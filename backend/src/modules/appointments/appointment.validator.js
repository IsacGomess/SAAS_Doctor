// src/modules/appointments/appointment.validation.js
const { z } = require('zod');
const { planoConvenio } = require('../tiss/tiss.agenda.js');

const objectIdRegex = /^[0-9a-fA-F]{24}$/;
const dataHora = z.iso.datetime({ local: true, offset: true });
const horaSemSegundos = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);

// Schema para criar agendamento
const createAppointmentSchema = z.object({
    patientId: z.string().regex(objectIdRegex, "ID do paciente inválido."),
    profissionalId: z.string().regex(objectIdRegex).optional(),
    convenio: planoConvenio.optional(),
    appointmentDate: dataHora,
    notes: z.string().max(300, "Máximo de 300 caracteres.").optional().default(''),
    isRecurring: z.boolean().optional().default(false)
});

// Schema para buscar por data
const listAppointmentSchema = z.object({
    date: z.iso.date()
});

const disponibilidadeSchema = listAppointmentSchema.extend({
    profissionalId: createAppointmentSchema.shape.profissionalId
});

// Schema para atualizar status
const updateStatusSchema = z.object({
    id: z.string().regex(objectIdRegex, "ID do agendamento inválido."),
    status: z.enum(['agendado', 'confirmado', 'cancelado', 'atendido'], {
        errorMap: () => ({ message: "Status inválido." })
    }),
    estornarExecucaoId: z.string().regex(objectIdRegex).optional(),
    horarioRealizado: z.strictObject({ inicio: horaSemSegundos, fim: horaSemSegundos })
        .refine(horario => horario.fim > horario.inicio).optional()
}).refine(entrada => (!entrada.estornarExecucaoId || entrada.status === 'confirmado') &&
    (!entrada.horarioRealizado || entrada.status === 'atendido'));

const rescheduleAppointmentSchema = z.object({
    id: z.string().regex(objectIdRegex),
    body: createAppointmentSchema.pick({ appointmentDate: true }).strict()
});

module.exports = { createAppointmentSchema, listAppointmentSchema, updateStatusSchema, rescheduleAppointmentSchema, disponibilidadeSchema };
