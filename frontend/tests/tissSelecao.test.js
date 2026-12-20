import { test } from 'node:test';
import assert from 'node:assert/strict';
import { descreverPendencia, revalidarCredenciais, dadosDaConferencia, lerDadosDaSolicitacao, criarSelecao, filtrarFila, filtrosVazios, removerSessoes, selecionarSessoes } from '../src/features/tiss/selecaoTiss.js';

test('cadastro e revisão preservam dados individuais da autorização sem derivar campos ausentes', () => {
  const campos = new FormData();
  campos.set('guia', 'OPERADORA');
  campos.set('fim', '2026-11-30');
  assert.deepEqual(lerDadosDaSolicitacao(campos), {});
  campos.set('guiaPrincipal', ' 00123 ');
  campos.set('validadeSenha', '2026-11-25');
  campos.set('tipoIdent', '03');
  assert.deepEqual(lerDadosDaSolicitacao(campos).solicitacaoOriginal,
    { guiaPrincipal: '00123', validadeSenha: '2026-11-25', tipoIdent: '03' });
});

test('conferência acompanha a prévia sem gravar os padrões como alterações individuais', () => {
  const locais = { seriado: false, regimeAtendimento: '', tipoAtendimento: '23' };
  const modelo = { campos: { seriado: { valor: true }, regimeAtendimento: { valor: '01' },
    tipoAtendimento: { valor: '03' }, caraterAtendimento: { valor: '1' } } };
  assert.deepEqual(dadosDaConferencia([], locais, {}), { seriado: false, tipoAtendimento: '23' });
  assert.deepEqual(dadosDaConferencia([modelo], locais, { atendimentoRN: 'N' }),
    { seriado: false, regimeAtendimento: '01', tipoAtendimento: '23', caraterAtendimento: '1', atendimentoRN: 'N' });
  assert.equal(locais.regimeAtendimento, '');
  const outro = { campos: { ...modelo.campos, regimeAtendimento: { valor: '02' } } };
  assert.equal(dadosDaConferencia([modelo, outro], {}, {}).regimeAtendimento, undefined);
  assert.equal(dadosDaConferencia([outro], {}, {}).regimeAtendimento, '02');
});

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

test('corrigir profissional revalida as guias afetadas sem perder marcações ou dados individuais', () => {
  const guias = ['a', 'b', 'c', 'd'].map(id => ({ id, sessoes: [{ id, executanteId: id === 'a' ? 'p' : 'outro' }] }));
  guias[1].solicitanteId = 'p';
  const selecao = new Map([['b', new Set(['b'])], ['c', new Set(['c'])]]);
  const conferidas = new Map([['d', [{ profissionalId: 'p' }]]]);
  const { revisar } = revalidarCredenciais(guias, guias[0], selecao, conferidas, 'p');
  assert.deepEqual([...revisar.keys()], ['a', 'b', 'd']);
  assert.deepEqual([...selecao.keys()], ['b', 'c']);
  const valores = { b: { dados: { seriado: false }, linhas: { b: { horaInicial: '10:00:00' } } } };
  const entrada = criarSelecao(revisar, valores)[1];
  assert.equal(entrada.dados.seriado, false);
  assert.equal(entrada.linhas[0].horaInicial, '10:00:00');
});

test('limite da remessa identifica revisão, tamanho, teto e local de correção', () => {
  const item = { codigoContrato: 'SIM', contratoVersao: 2, arquivoBytes: 12500, limiteBytes: 100, formato: 'xml' };
  const mensagem = () => descreverPendencia('TISS_GUIA_EXCEDE_LIMITE_ARQUIVO', 'limiteArquivoBytes', item);
  assert.match(mensagem(), /SIM .*revisão 2.*XML de 12\.500 bytes.*100 bytes.*Emissão e regras adicionais/);
  item.limiteDoSistema = true;
  assert.match(mensagem(), /teto do sistema/);
  assert.doesNotMatch(mensagem(), /em branco/);
});
