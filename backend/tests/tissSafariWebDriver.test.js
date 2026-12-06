const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');
const { lerRespostaWebDriver, repetirLeituraDoDocumento, scriptNaPagina, inspecionarClique, preencherCampo } =
  require('./fixtures/safariWebDriver.cjs');

test('o WebDriver informa o código W3C mesmo se a mensagem do clique estiver vazia', async () => {
  const resposta = new Response(JSON.stringify({ value: { error: 'element click intercepted', message: '' } }), { status: 400 });
  await assert.rejects(lerRespostaWebDriver(resposta, 'POST', '/session/abc/element/xyz/click'), {
    name: 'ErroWebDriver', codigo: 'element click intercepted', statusHttp: 400,
    message: /POST \/session\/:sessao\/element\/:elemento\/click \[HTTP 400 · element click intercepted\]/
  });
  const semJson = new Response('resposta do driver', { status: 500 });
  await assert.rejects(lerRespostaWebDriver(semJson, 'GET', '/status'), { statusHttp: 500, codigo: 'falha HTTP' });
  assert.equal(await lerRespostaWebDriver(new Response(null, { status: 204 }), 'DELETE', '/session/abc'), null);
});

const respostaSemFrame = () => lerRespostaWebDriver(
  new Response(JSON.stringify({ value: { error: 'no such frame', message: '' } }), { status: 404 }),
  'POST', '/session/abc/execute/sync');

test('a leitura do documento se recupera após perder o frame durante a navegação', async () => {
  let leituras = 0;
  const pausas = [];
  const resultado = await repetirLeituraDoDocumento(async () => ++leituras === 1 ? respostaSemFrame() : 'documento pronto',
    async ms => { pausas.push(ms); });
  assert.equal(resultado, 'documento pronto');
  assert.equal(leituras, 2);
  assert.deepEqual(pausas, [100]);
});

test('a leitura do documento propaga no such frame se o contexto continuar indisponível', async () => {
  const pausas = [];
  await assert.rejects(repetirLeituraDoDocumento(respostaSemFrame, async ms => { pausas.push(ms); }),
    { name: 'ErroWebDriver', statusHttp: 404, codigo: 'no such frame' });
  assert.deepEqual(pausas, [100, 200]);
});

test('a recuperação do frame preserva outros erros e comandos', async () => {
  const esperar = () => assert.fail('O erro deveria encerrar na primeira tentativa.');
  for (const [codigo, rota] of [
    ['invalid session id', '/execute/sync'], ['no such window', '/execute/sync'], ['no such frame', '/element/abc/click']
  ]) {
    const ler = () => lerRespostaWebDriver(new Response(JSON.stringify({ value: { error: codigo } }), { status: 404 }),
      'POST', '/session/abc' + rota);
    await assert.rejects(repetirLeituraDoDocumento(ler, esperar), { codigo });
  }
  const falha = new Error('Falha no transporte');
  await assert.rejects(repetirLeituraDoDocumento(async () => { throw falha; }, esperar), erro => erro === falha);
});

function inspecionarBotao({ ocupado = false, coberto = false, titulo } = {}) {
  let topo = 1200;
  let rolagem;
  const formulario = {};
  const botao = {
    innerText: titulo ? 'Evolução sintética' : 'Adicionar tarifa', tagName: titulo ? 'DIV' : 'BUTTON', form: formulario,
    getAttribute: nome => nome === 'title' ? titulo : (nome === 'type' && !titulo ? 'button' : null),
    getClientRects: () => [{ left: 100, right: 230, top: topo, bottom: topo + 40, width: 130, height: 40 }],
    matches: () => ocupado,
    contains: alvo => alvo === botao,
    scrollIntoView(opcoes) {
      rolagem = opcoes.behavior;
      if (rolagem === 'instant') topo = 430;
    }
  };
  const cobertura = { tagName: 'DIV', id: 'sobreposicao', getAttribute: () => 'dashboard-topbar' };
  const escopo = titulo ? `[title="${titulo}"]` : 'form.tiss-editar-contrato';
  const area = titulo ? botao : { querySelectorAll: () => [botao] };
  const document = {
    forms: [formulario], documentElement: { clientWidth: 1440, clientHeight: 900 },
    querySelector: seletor => seletor === escopo ? area : null,
    elementFromPoint: () => coberto ? cobertura : botao
  };
  const resultado = runInNewContext('(' + inspecionarClique.toString() + ')(rotulo, escopo)', {
    document, getComputedStyle: () => ({ visibility: 'visible' }),
    rotulo: titulo ?? 'Adicionar tarifa', escopo
  });
  return { ...resultado, botao, rolagem };
}

test('o botão de tarifa precisa rolar para dentro da janela antes de devolver a referência', () => {
  const resultado = inspecionarBotao();
  assert.equal(resultado.rolagem, 'instant');
  assert.equal(resultado.estado.situacao, 'pronto');
  assert.equal(resultado.estado.ponto.y, 450);
  assert.equal(resultado.elemento, resultado.botao);
});

test('um botão encoberto ou desabilitado fica no diagnóstico sem receber clique', () => {
  const encoberto = inspecionarBotao({ coberto: true });
  assert.equal(encoberto.estado.situacao, 'encoberto');
  assert.equal(encoberto.estado.bloqueador.id, 'sobreposicao');
  assert.equal(encoberto.elemento, undefined);
  const desabilitado = inspecionarBotao({ ocupado: true });
  assert.equal(desabilitado.estado.situacao, 'desabilitado');
  assert.equal(desabilitado.rolagem, undefined);
  assert.equal(desabilitado.elemento, undefined);
});

test('localiza a linha de evolução pelo título no escopo explícito para o clique nativo', () => {
  const resultado = inspecionarBotao({ titulo: 'Clique para visualizar os dados desta evolução' });
  assert.equal(resultado.estado.tag, 'DIV');
  assert.equal(resultado.estado.situacao, 'pronto');
  assert.equal(resultado.elemento, resultado.botao);
});

test('seleciona o procedimento oferecido num rótulo numerado com dois nós de texto', () => {
  class Seletor {
    options = [{ value: '', textContent: 'Selecione' }, { value: '10101012', textContent: 'Procedimento disponível' }];
    eventos = [];
    selecionado = '';
    get value() { return this.selecionado; }
    set value(valor) { this.selecionado = valor; }
    matches() { return false; }
    dispatchEvent(evento) { this.eventos.push(evento.type); }
  }
  const seletor = new Seletor();
  const inicioDoRotulo = { nodeType: 3, textContent: 'Procedimento ' };
  const rotulo = {
    firstChild: inicioDoRotulo,
    childNodes: [inicioDoRotulo, { nodeType: 3, textContent: '1' }, { nodeType: 1, textContent: 'Selecione Procedimento disponível' }],
    control: seletor,
    getClientRects: () => [{}]
  };
  const dialogo = { querySelectorAll: seletor => seletor === 'label' ? [rotulo] : [] };
  const script = '(function () {\n' + scriptNaPagina(preencherCampo) + '\n})("Procedimento 1", valor, false)';
  const selecionar = valor => runInNewContext(script, {
    document: { querySelector: () => dialogo }, Node: { TEXT_NODE: 3 }, HTMLSelectElement: Seletor, Event, valor
  });

  assert.equal(selecionar('00000000'), false);
  assert.equal(seletor.eventos.length, 0);
  assert.equal(selecionar('10101012').valor, '10101012');
  assert.equal(seletor.value, '10101012');
  assert.deepEqual(seletor.eventos, ['input', 'change']);
});

test('o preenchimento de credenciais do membro aguarda seu painel, sem usar o formulário pessoal', () => {
  const escopo = 'dialog.tiss-drawer:modal';
  const pessoal = { querySelectorAll: () => assert.fail('O formulário pessoal fica fora do escopo.') };
  const script = '(function () {\n' + scriptNaPagina(preencherCampo) + '\n})("CBO", "223605", false, escopo)';
  const document = { querySelector: seletor => seletor === escopo ? null : pessoal, ...pessoal };

  assert.equal(runInNewContext(script, { document, escopo }), false);
});
