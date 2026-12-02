import assert from 'node:assert/strict';
import { test } from 'node:test';
import { camposDaFalha, mensagemValidacaoNativa } from '../src/features/tiss/useErrosFormulario.js';

test('erros nativos de seleção, data civil e formato têm instruções em português', () => {
  assert.equal(mensagemValidacaoNativa({ localName: 'select', validity: { valueMissing: true } }), 'Selecione uma opção.');
  assert.equal(mensagemValidacaoNativa({ validity: { rangeUnderflow: true }, min: '2026-12-02' }),
    'Informe um valor a partir de 02/12/2026.');
  assert.equal(mensagemValidacaoNativa({ validity: { rangeOverflow: true }, max: '17:30' }),
    'Informe um valor até 17:30.');
  assert.equal(mensagemValidacaoNativa({ validity: { patternMismatch: true }, dataset: { mensagemValidacao: 'Informe os seis dígitos do CBO.' } }),
    'Informe os seis dígitos do CBO.');
});

test('erros retornados para campos conhecidos recebem os identificadores da interface', () => {
  const falha = { response: { data: { errors: {
    notas: ['Máximo de 300 caracteres.'], body: { appointmentDate: { _errors: ['Confira a data e o horário.'] } },
    credencial: ['Mensagem fora deste formulário.']
  } } } };
  assert.deepEqual(camposDaFalha(falha, { notas: 'notes', 'body.appointmentDate': 'horario', ausente: 'vazio' }), {
    notes: 'Máximo de 300 caracteres.', horario: 'Confira a data e o horário.'
  });
  assert.deepEqual(camposDaFalha(null, { notas: 'notes' }), {});
});
