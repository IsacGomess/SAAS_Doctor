import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarSelecao, filtrarFila, filtrosVazios, removerSessoes, selecionarSessoes } from '../src/features/tiss/selecaoTiss.js';

function grupo(id, sessoes) {
  return { id, solicitanteId: 'solicitante', operadoraId: 'plano', pacienteNome: 'Luísa Sintética', numeroGuia: '001',
    sessoes: sessoes.map(sessao => ({
      id: sessao, dataRealizacao: '2026-09-01', pendencias: [], origem: 'manual'
    })) };
}

test('filtros combinam paciente, guia, convênio, profissional e competência por sessão', () => {
  const guia = grupo('a', ['x', 'y']);
  guia.sessoes[1] = { ...guia.sessoes[1], executanteId: 'executante', dataRealizacao: '2026-10-03', origem: 'assistencial' };
  const filtros = { ...filtrosVazios, paciente: 'luisa', operadora: 'plano', profissional: 'executante', competencia: '2026-10' };
  assert.deepEqual(filtrarFila([guia], filtros, new Map())[0].sessoes.map(sessao => sessao.id), ['y']);
  assert.equal(filtrarFila([guia], { ...filtros, paciente: '001', profissional: 'solicitante' }, new Map()).length, 0);
  assert.equal(filtrarFila([guia], { ...filtros, situacao: 'pendentes' }, new Map()).length, 0);
  assert.equal(filtrarFila([guia], { ...filtros, situacao: 'pendentes' },
    new Map([['a', [{ code: 'TISS_CAMPO_NECESSARIO', sessaoId: 'y' }]]])).length, 1);
});

test('seleção coletiva limita 50 autorizações e 300 sessões e não inclui sessões impedidas', () => {
  const grupos = Array.from({ length: 52 }, (_, indice) => grupo(String(indice), ['sessao-' + indice]));
  const selecao = selecionarSessoes(new Map(), grupos, item => item.id !== '2');
  assert.equal(selecao.selecao.size, 50);
  assert.equal(selecao.limite, true);
  assert.equal(selecao.selecao.has('2'), false);
  assert.equal(selecao.selecao.has('51'), false);
  const unico = grupo('lotado', Array.from({ length: 301 }, (_, indice) => String(indice)));
  assert.equal(selecionarSessoes(new Map(), [unico]).selecao.get('lotado').size, 300);
});

test('payload envia somente as sessões escolhidas e seus complementos', () => {
  const guia = grupo('a', ['x', 'y']);
  const { selecao } = selecionarSessoes(new Map(), [guia]);
  const restante = removerSessoes(selecao, { ...guia, sessoes: guia.sessoes.slice(0, 1) });
  assert.deepEqual(criarSelecao(restante, { a: { dados: { atendimentoRN: 'N' }, linhas: {
    x: { tecnicaUtilizada: '1' }, y: { tecnicaUtilizada: '2' }
  } } }), [{ autorizacaoId: 'a', sessoesIds: ['y'], dados: { atendimentoRN: 'N' },
    linhas: [{ sessaoId: 'y', tecnicaUtilizada: '2' }] }]);
});
