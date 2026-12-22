const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Appointment = require('../src/modules/appointments/appointment.model.js');
const agenda = require('../src/modules/appointments/appoint.service.js');
const { createAppointmentSchema, disponibilidadeSchema } = require('../src/modules/appointments/appointment.validator.js');
const {
    interpretarDataAgendamento, diaDaAgenda, calcularHorariosDisponiveis, estaNaJornada
} = require('../src/modules/appointments/appointment.horarios.js');
const User = require('../src/modules/users/user.model.js');
const Patient = require('../src/modules/patients/patient.model.js');
const { horariosTrabalhoSchema } = require('../src/modules/users/user.horarios.js');
const { updateMeSchema, updateMembroSchema } = require('../src/modules/users/user.validator.js');
const { numeroRegistroParaTiss, atualizarRegistro } = require('../src/modules/users/user.credenciais.js');
const { instanciarMongo } = require('./fixtures/mongoDescartavel.cjs');

const segunda = '2026-11-30';
const faixaSegunda = { diaSemana: 1, inicio: '09:00', fim: '13:00' };
const naSegunda = hora => interpretarDataAgendamento(segunda + 'T' + hora);
const novoId = () => new mongoose.Types.ObjectId();

test('jornada semanal distingue cadastro legado e dia fechado e rejeita faixas inválidas', () => {
    const terca = { diaSemana: 2, inicio: '08:00', fim: '10:00' };
    assert.deepEqual(horariosTrabalhoSchema.parse([terca, faixaSegunda]), [faixaSegunda, terca]);
    assert.equal(horariosTrabalhoSchema.parse(null), null);
    assert.equal(new User().horariosTrabalho, undefined);
    assert.deepEqual(horariosTrabalhoSchema.parse([]), []);
    for (const faixa of [{ diaSemana: 7 }, { inicio: '9:00' }, { fim: '08:59' }, { fim: '13:60' }]) {
        assert.equal(horariosTrabalhoSchema.safeParse([{ ...faixaSegunda, ...faixa }]).success, false);
    }
    assert.equal(horariosTrabalhoSchema.safeParse([
        faixaSegunda, { ...faixaSegunda, inicio: '12:59', fim: '15:00' }
    ]).success, false);
    assert.equal(estaNaJornada(undefined, [naSegunda('06:00')]), true);
    assert.equal(estaNaJornada([], [naSegunda('09:00')]), false);
    assert.equal(estaNaJornada([faixaSegunda], [naSegunda('12:30')]), true);
    assert.equal(estaNaJornada([faixaSegunda], [naSegunda('12:45')]), false);
});

test('disponibilidade usa o dia de Recife, a duração efetiva e limites contíguos', () => {
    assert.equal(diaDaAgenda(new Date('2026-12-01T02:59:59Z')), segunda);
    assert.equal(naSegunda('09:00').toISOString(), '2026-11-30T12:00:00.000Z');
    assert.equal(interpretarDataAgendamento('2026-11-30T09:00+00:00').toISOString(), '2026-11-30T09:00:00.000Z');
    const horarios = calcularHorariosDisponiveis([faixaSegunda], segunda, [
        { appointmentDate: naSegunda('09:15') },
        { appointmentDate: naSegunda('10:30'), durationMinutes: 60 }
    ]);
    assert.deepEqual(horarios.map(item => item.hora), ['10:00', '11:30', '12:00', '12:30']);
    assert.equal(horarios[0].appointmentDate, '2026-11-30T13:00:00.000Z');
    assert.equal(disponibilidadeSchema.safeParse({ date: '2026-11-31' }).success, false);
    assert.equal(createAppointmentSchema.safeParse({
        patientId: String(novoId()), appointmentDate: segunda + 'T09:00'
    }).success, true);
});

test('credenciais seguem o registro unificado e permitem leitura de um cadastro legado', () => {
    const perfil = updateMeSchema.parse({
        conselhoProfissional: ' crefito ', conselhoUf: ' pe ', numeroRegistroProfissional: '000123-F', cboTiss: '223605'
    });
    assert.equal(perfil.conselhoProfissional, 'CREFITO');
    assert.equal(perfil.conselhoUf, 'PE');
    assert.equal(updateMembroSchema.parse({ cboTiss: ' 223605 ' }).cboTiss, '223605');
    assert.equal(perfil.cboTiss, '223605');
    for (const cboTiss of ['000000', '999999', 'Fisioterapeuta', 223605]) {
        assert.equal(updateMeSchema.safeParse({ cboTiss }).success, false);
        assert.equal(updateMembroSchema.safeParse({ cboTiss }).success, false);
    }
    assert.deepEqual(atualizarRegistro(perfil), { registroProf: '000123-F', numeroRegistroProfissional: '000123-F' });
    assert.deepEqual(atualizarRegistro({ registroProf: '12345' }), {
        registroProf: '12345', numeroRegistroProfissional: '12345'
    });
    assert.equal(numeroRegistroParaTiss({ registroProf: '00456-F' }), '00456-F');
    assert.equal(numeroRegistroParaTiss({ registroProf: 'registro legado com descrição longa' }), null);
    assert.equal(numeroRegistroParaTiss({ numeroRegistroProfissional: '99999', registroProf: '12345' }), '99999');
    for (const entrada of [{ conselhoProfissional: 'ZZZ' }, { conselhoUf: 'XX' }, { cboTiss: '2236-05' }]) {
        assert.equal(updateMeSchema.safeParse(entrada).success, false);
    }
});

test('autor do plano vem do servidor e a agenda não o serializa', () => {
    const planejadoPor = novoId();
    const convenio = { codigoCobertura: 'COB-SINT', codigoTuss: '50000144', solicitanteId: novoId(), planejadoPor };
    const documento = new Appointment({ convenio });
    assert.equal(String(documento.convenio.planejadoPor), String(planejadoPor));
    assert.equal(documento.toObject().convenio.planejadoPor, undefined);
    assert.equal(JSON.parse(JSON.stringify(documento)).convenio.planejadoPor, undefined);
    assert.equal(createAppointmentSchema.safeParse({
        patientId: String(novoId()), appointmentDate: segunda + 'T09:00',
        convenio: { ...convenio, solicitanteId: String(convenio.solicitanteId), planejadoPor: String(planejadoPor) }
    }).success, false);
});

test('agenda com MongoDB descartável em replica set', {
    skip: process.env.TISS_AGENDA_MONGO !== '1' ? 'Opte com TISS_AGENDA_MONGO=1 para iniciar um mongod próprio.' : false,
    timeout: 60_000
}, async t => {
    await instanciarMongo(t, { replicaSet: true });
    assert.equal((await mongoose.connection.db.admin().command({ hello: 1 })).setName, 'med1TissFixture');
    const clinica = novoId();
    const outraClinica = novoId();
    const [admin, ana, bruno, terceiro, particular] = await User.insertMany([
        ['administrador', clinica], ['fisioterapeuta', clinica, [faixaSegunda]],
        ['fisioterapeuta', clinica, [faixaSegunda]], ['fisioterapeuta', outraClinica], ['fisioterapeuta', null]
    ].map(([role, clinicaId, horariosTrabalho], i) => ({
        name: 'Profissional sintético ' + i, email: 'agenda-' + i + '@fixture.invalid',
        password: 'conta-de-fixture-sem-login', role, clinicaId, horariosTrabalho
    })));
    const pacientes = await Patient.insertMany(Array.from({ length: 6 }, (_, i) => ({
        name: 'Paciente sintético ' + i, cpf: String(i).padStart(11, '0'),
        clinicaId: i === 5 ? null : clinica, profissionalId: i === 5 ? particular._id : undefined
    })));
    const criar = (paciente, profissional, hora, campos = {}) => agenda.createAppointment({
        patientId: paciente._id, profissionalId: profissional._id, appointmentDate: segunda + 'T' + hora, ...campos
    }, admin._id, clinica, admin.role);
    const horarios = (profissional, ator = admin) => agenda.getAvailability(segunda, profissional._id, ator._id, ator.clinicaId, ator.role);
    await Appointment.createIndexes();

    await t.test('isola a consulta e a gravação por clínica e papel', async () => {
        assert.equal((await horarios(ana)).horarios[0].hora, '09:00');
        assert.deepEqual(await horarios(particular, particular), {
            profissionalId: particular._id, date: segunda, fusoHorario: 'America/Recife',
            configurado: false, duracaoMinutos: 30, horarios: []
        });
        await assert.rejects(horarios(bruno, ana), { statusCode: 403 });
        await assert.rejects(horarios(terceiro), { statusCode: 404 });
        await assert.rejects(criar(pacientes[0], terceiro, '09:00'), { statusCode: 404 });
        await assert.rejects(criar(pacientes[5], ana, '09:00'), { statusCode: 404 });
        await assert.rejects(criar(pacientes[0], ana, '08:45'), { statusCode: 422 });
    });

    await t.test('preserva o particular e agendamentos antigos sem duração customizada', async () => {
        const existente = await Appointment.collection.insertOne({
            patientId: pacientes[5]._id, profissionalId: particular._id, appointmentDate: naSegunda('06:00'), status: 'agendado'
        });
        const criarParticular = hora => agenda.createAppointment({
            patientId: pacientes[5]._id, appointmentDate: segunda + 'T' + hora
        }, particular._id, null, particular.role);
        await assert.rejects(criarParticular('06:29'), { statusCode: 409 });
        assert.equal((await criarParticular('06:30')).appointments.length, 1);
        const dia = await agenda.getAppointments(particular._id, null, segunda);
        assert.equal(String(dia[0]._id), String(existente.insertedId));
        assert.equal(dia.length, 2);
        assert.equal(dia[1].convenio, undefined);
    });

    await t.test('horários coexistem entre profissionais e cancelamento libera o paciente e a faixa', async () => {
        const primeiro = (await criar(pacientes[0], ana, '09:00')).appointments[0];
        const simultaneo = (await criar(pacientes[1], bruno, '09:00')).appointments[0];
        await assert.rejects(criar(pacientes[2], ana, '09:15'), { statusCode: 409, message: /profissional/ });
        await assert.rejects(criar(pacientes[0], bruno, '09:15'), { statusCode: 409 });
        await assert.rejects(agenda.rescheduleAppointment(primeiro._id, segunda + 'T12:45', admin._id, clinica), { statusCode: 422 });
        assert.equal((await agenda.updateStatus(primeiro._id, 'cancelado', admin._id, clinica)).status, 'cancelado');
        assert.equal((await horarios(ana)).horarios[0].hora, '09:00');
        const substituto = (await criar(pacientes[0], ana, '09:00')).appointments[0];
        await assert.rejects(agenda.updateStatus(primeiro._id, 'confirmado', admin._id, clinica), { statusCode: 409 });
        assert.equal((await Appointment.findById(primeiro._id)).status, 'cancelado');
        assert.equal((await agenda.updateStatus(substituto._id, 'confirmado', admin._id, clinica)).status, 'confirmado');
        assert.equal(await agenda.updateStatus(simultaneo._id, 'cancelado', terceiro._id, outraClinica), null);
        assert.equal((await Appointment.findById(simultaneo._id)).status, 'agendado');
    });

    await t.test('replica set aceita somente uma reserva concorrente do mesmo intervalo ou paciente', async () => {
        async function testarConcorrencia(primeira, segundaReserva) {
            const resultados = await Promise.allSettled([primeira(), segundaReserva()]);
            assert.equal(resultados.filter(item => item.status === 'fulfilled').length, 1);
            assert.equal(resultados.find(item => item.status === 'rejected').reason.statusCode, 409);
        }
        await testarConcorrencia(() => criar(pacientes[2], ana, '10:00'), () => criar(pacientes[3], ana, '10:15'));
        await testarConcorrencia(() => criar(pacientes[4], ana, '11:00'), () => criar(pacientes[4], bruno, '11:10'));
    });

    await t.test('conflito de uma ocorrência bloqueia a série inteira', async () => {
        const futuro = { appointmentDate: '2026-12-07T12:00' };
        await criar(pacientes[0], ana, '12:00', futuro);
        await assert.rejects(criar(pacientes[1], ana, '12:00', { isRecurring: true }), { statusCode: 409 });
        const recorrente = await criar(pacientes[1], bruno, '12:00', { isRecurring: true });
        assert.equal(recorrente.appointments.length, 5);
        assert.equal(await Appointment.countDocuments({ profissionalId: ana._id, recurrencePattern: 'weekly' }), 0);
        assert.ok(recorrente.appointments.every(item => (item.appointmentDate.getUTCHours() === 15)));
    });
});
