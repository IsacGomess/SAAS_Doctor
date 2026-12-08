const { test } = require('node:test');
const assert = require('node:assert/strict');
const Agenda = require('../src/modules/appointments/appointment.model.js');
const Patient = require('../src/modules/patients/patient.model.js');
const WaitingLine = require('../src/modules/waiting-line/waiting-line.model.js');
const Reports = require('../src/modules/reports/report.service.js');
const PatientService = require('../src/modules/patients/patient.service.js');
const { CoberturaPacienteTiss } = require('../src/modules/tiss/tiss.models.js');

test('resumo da agenda calcula o dia de Recife e limita a consulta à própria clínica', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-08T02:59:59Z') });
  const agregacoes = t.mock.method(Agenda, 'aggregate', async () => []);
  t.mock.method(WaitingLine, 'aggregate', async () => []);
  t.mock.method(Patient, 'countDocuments', async () => 0);
  const consulta = t.mock.method(Agenda, 'find', () => ({
    populate() { return this; }, sort() { return this; }, async lean() { return []; }
  }));
  const clinica = '000000000000000000000001';
  const resultado = await Reports.getDashboardSummary(clinica, '000000000000000000000002', 'clinic');
  assert.equal(resultado.dataAgenda, '2026-12-07');
  const filtro = consulta.mock.calls[0].arguments[0];
  assert.equal(String(filtro.clinicaId), clinica);
  assert.equal(filtro.appointmentDate.$gte.toISOString(), '2026-12-07T03:00:00.000Z');
  assert.equal(filtro.appointmentDate.$lt.toISOString(), '2026-12-08T03:00:00.000Z');
  assert.deepEqual(agregacoes.mock.calls[0].arguments[0][0].$match, filtro);
});

test('listagem de pacientes projeta somente coberturas vigentes da clínica sem revelar a carteirinha', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-08T02:59:59Z') });
  const anterior = process.env.TISS_ENABLED;
  process.env.TISS_ENABLED = 'true';
  t.after(() => { if (anterior === undefined) delete process.env.TISS_ENABLED; else process.env.TISS_ENABLED = anterior; });
  const clinica = '000000000000000000000001';
  const pacientes = [{ _id: 'clinico', clinicaId: clinica }, { _id: 'legado', clinicaId: null }];
  t.mock.method(Patient, 'countDocuments', async () => 2);
  t.mock.method(Patient, 'find', () => ({
    sort() { return this; }, skip() { return this; }, limit() { return this; }, async lean() { return pacientes; }
  }));
  const consulta = t.mock.method(CoberturaPacienteTiss, 'find', () => ({
    select() { return this; }, sort() { return this; }, read() { return this; }, async lean() {
      return [
        { pacienteId: 'clinico', codigo: 'A', convenioId: 'convenio', plano: 'Plano sintético', carteira: 'não projetar', vigencia: {} },
        { pacienteId: 'clinico', codigo: 'B', ativo: false, vigencia: {} },
        { pacienteId: 'clinico', codigo: 'B', plano: 'Revisão antiga', vigencia: {} },
        { pacienteId: 'clinico', codigo: 'C', validadeCarteira: '2026-12-06', vigencia: {} }
      ];
    }
  }));
  const resultado = await PatientService.getPatientsPage('profissional', clinica);
  assert.deepEqual(consulta.mock.calls[0].arguments[0], {
    clinicaId: clinica, pacienteId: { $in: ['clinico'] }, 'vigencia.inicio': { $lte: '2026-12-07' }
  });
  assert.deepEqual(resultado.patients[0].coberturasAtivas, [{ convenioId: 'convenio', plano: 'Plano sintético' }]);
  assert.equal(Object.hasOwn(resultado.patients[1], 'coberturasAtivas'), false);
});
