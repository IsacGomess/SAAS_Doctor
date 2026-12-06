const { test } = require('node:test');
const assert = require('node:assert/strict');
const { confirmarLogin, medirViewportsChromium } = require('./fixtures/playwrightTiss.cjs');

const origem = 'http://127.0.0.1:43210';

test('login no Chromium valida o POST antes de aguardar o Dashboard da origem descartável', async () => {
  let clicou = false;
  const pagina = {
    async waitForURL(aceitar) {
      assert.ok(clicou);
      assert.ok(aceitar(new URL('/dashboard', origem)));
      assert.ok(!aceitar(new URL('/login', origem)));
      assert.ok(!aceitar(new URL('https://outra-origem.invalid/dashboard')));
    }
  };
  await confirmarLogin(pagina, origem, async (rotulo, escopo, { resposta }) => {
    assert.equal(rotulo, 'ENTRAR');
    assert.equal(escopo, 'form');
    assert.equal(resposta.metodo, 'POST');
    assert.match('/api/users/login', resposta.caminho);
    assert.equal(resposta.status, 200);
    clicou = true;
  }, 'form');
});

test('login no Chromium propaga o HTTP 429 sem aguardar a URL nem repetir a submissão', async () => {
  let cliques = 0;
  const erro = new Error('Resposta HTTP de ENTRAR: 429');
  await assert.rejects(confirmarLogin({
    waitForURL: () => assert.fail('A navegação só deve ser aguardada após HTTP 200.')
  }, origem, async () => {
    cliques++;
    throw erro;
  }, 'form'), falha => falha === erro);
  assert.equal(cliques, 1);
});

test('Chromium mede as duas abas nos três tamanhos na mesma página', async () => {
  let tamanho;
  let aba = 'configuracoes';
  let trocas = 0;
  const medidas = { configuracoes: [], fila: [] };
  const capturas = [];
  const medir = painel => async (largura, altura) => {
    assert.equal(aba, painel);
    assert.deepEqual(tamanho, [largura, altura]);
    medidas[painel].push(tamanho);
  };
  await medirViewportsChromium({
    navegador: { viewport: async (largura, altura) => { tamanho = [largura, altura]; } },
    clicar: async (rotulo, escopo) => {
      assert.equal(rotulo, 'A faturar');
      assert.equal(escopo, '.tiss-abas');
      aba = 'fila';
      trocas++;
    },
    captura: async nome => { capturas.push(nome); },
    medirFila: medir('fila'),
    medirConfiguracoes: medir('configuracoes')
  });
  const tamanhos = [[1440, 900], [768, 1024], [390, 844]];
  assert.deepEqual(medidas, { configuracoes: tamanhos, fila: tamanhos });
  assert.equal(trocas, 1);
  assert.equal(new Set(capturas).size, 6);
  assert.deepEqual(tamanho, [1440, 900]);
});
