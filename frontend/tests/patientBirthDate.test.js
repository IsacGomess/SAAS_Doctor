import test from 'node:test';
import assert from 'node:assert/strict';
import { formatBirthDate, getPatientAge, maskBirthDateInput, parseBirthDateInput } from '../src/utils/patientBirthDate.js';

test('a data de nascimento é exibida em DD/MM/AAAA e enviada como data de calendário', () => {
  const input = maskBirthDateInput('25112000');
  assert.equal(input, '25/11/2000');
  assert.equal(parseBirthDateInput(input), '2000-11-25');
  assert.equal(formatBirthDate('2000-11-25'), input);
  assert.equal(parseBirthDateInput('25/11'), null);
});

test('a idade só aumenta quando chega o aniversário em Recife', () => {
  const patient = { dataNascimento: '2000-11-25', idade: 19 };
  assert.equal(getPatientAge(patient, new Date('2026-11-25T02:59:59Z')), 25);
  assert.equal(getPatientAge(patient, new Date('2026-11-25T03:00:00Z')), 26);
  assert.equal(getPatientAge(patient, new Date('2026-11-26T12:00:00Z')), 26);
});

test('29 de fevereiro completa o ano em 1º de março nos anos comuns', () => {
  const patient = { dataNascimento: '2000-02-29' };
  assert.equal(getPatientAge(patient, new Date('2025-02-28T12:00:00Z')), 24);
  assert.equal(getPatientAge(patient, new Date('2025-03-01T12:00:00Z')), 25);
});

test('a idade antiga é exibida e a data de nascimento ausente fica vazia', () => {
  const patient = { idade: 42 };
  assert.equal(getPatientAge(patient), 42);
  assert.equal(getPatientAge({ idade: 0 }), 0);
  assert.equal(formatBirthDate(patient.dataNascimento), '');
});
