const { test } = require('node:test');
const assert = require('node:assert/strict');
const { confirmarLogin, medirViewportsChromium, controlePorPapel } = require('./fixtures/playwrightTiss.cjs');
const { verificarListasIsoladas } = require('./fixtures/isolamentoTiss.cjs');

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

test('o ícone no nome acessível não impede selecionar o link ou a aba pelo destino', () => {
  const elementos = [
    { papel: 'link', seletor: 'a[href="/dashboard/patients"]', nome: '\uf4d0 Pacientes' },
    { papel: 'link', seletor: 'a[href="/dashboard/faturamento-tiss"]', nome: '\uf50f Faturamento TISS' },
    { papel: 'tab', seletor: 'button[aria-controls="tiss-painel-lotes"]', nome: '\uf10d Lotes' }
  ];
  const pagina = {
    locator: seletor => elementos.filter(item => item.seletor === seletor),
    getByRole: (papel, opcoes) => ({
      and: candidatos => candidatos.find(item => item.papel === papel && (!opcoes || item.nome === opcoes.name))
    })
  };
  for (const elemento of elementos) {
    assert.equal(controlePorPapel(pagina, elemento.papel, elemento.seletor), elemento);
  }
});

test('a navegação de isolamento usa links reais e confirma HTTP antes de verificar as duas listas', async () => {
  const passos = [];
  await verificarListasIsoladas({
    clicar: async (rotulo, seletor, { papelAlvo, resposta }) => passos.push([
      rotulo, seletor, papelAlvo,
      ...(resposta ? [resposta.metodo, resposta.caminho.source, resposta.status] : [])
    ]),
    verificarRota: async caminho => passos.push(caminho),
    ver: async texto => passos.push(texto)
  });
  assert.deepEqual(passos, [
    ['Pacientes', 'a[href="/dashboard/patients"]', 'link', 'GET', /^\/api\/patients\/list$/.source, 200],
    '/dashboard/patients', 'Nenhum paciente encontrado',
    ['Faturamento TISS', 'a[href="/dashboard/faturamento-tiss"]', 'link'],
    '/dashboard/faturamento-tiss',
    ['Lotes', 'button[aria-controls="tiss-painel-lotes"]', 'tab', 'GET', /^\/api\/tiss\/lotes$/.source, 200],
    'Nenhum lote gerado'
  ]);
});

test('um HTTP 429 na consulta impede que a ausência visual seja aceita como isolamento', async () => {
  for (const falhaEm of ['Pacientes', 'Lotes']) {
    const vistos = [];
    const erro = new Error(`Resposta HTTP de ${falhaEm}: 429`);
    await assert.rejects(verificarListasIsoladas({
      clicar: async rotulo => { if (rotulo === falhaEm) throw erro; },
      verificarRota: async () => {},
      ver: async texto => vistos.push(texto)
    }), falha => falha === erro);
    assert.deepEqual(vistos, falhaEm === 'Pacientes' ? [] : ['Nenhum paciente encontrado']);
  }
});
