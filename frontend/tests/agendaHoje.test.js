import test from 'node:test';
import assert from 'node:assert/strict';
import { acoesAgendaHoje, formatarDataAgenda, formatarHoraAgenda } from '../src/features/dashboard/components/agendaHoje.js';

test('agenda do Dashboard mostra a data civil e a hora de Recife', () => {
  assert.equal(formatarDataAgenda('2026-12-07'), '07/12/2026');
  assert.equal(formatarHoraAgenda('2026-12-08T02:45:00Z'), '23:45');
});

test('ações da agenda do Dashboard se limitam a confirmar e cancelar', () => {
  assert.deepEqual(acoesAgendaHoje.map(({ status }) => status), ['confirmado', 'cancelado']);
});
