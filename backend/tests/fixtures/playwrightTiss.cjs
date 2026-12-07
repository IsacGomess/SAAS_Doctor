const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { scriptNaPagina } = require('./safariWebDriver.cjs');

// Pontos legados em que a interface exibe o rótulo sem associá-lo ao campo.
const placeholders = {
  'Nome Completo': 'Ex: João Silva',
  CPF: '000.000.000-00',
  'Telefone / WhatsApp': '(81) 99999-9999',
  'E-mail Profissional': 'seu@email.com'
};
const controles = 'input, select, textarea';
const exato = { exact: true };

function controlePorPapel(pagina, papel, seletor) {
  // Um papel e um destino estável identificam o controle mesmo quando o ícone compõe seu nome acessível.
  return pagina.getByRole(papel).and(pagina.locator(seletor));
}

async function confirmarLogin(pagina, origem, clicar, formulario) {
  await clicar('ENTRAR', formulario, {
    resposta: { metodo: 'POST', caminho: /^\/api\/users\/login$/, status: 200 }
  });
  await pagina.waitForURL(url => url.origin === origem && url.pathname === '/dashboard');
}

async function medirViewportsChromium({ navegador, clicar, captura, medirFila, medirConfiguracoes }) {
  const tamanhos = [[1440, 900], [768, 1024], [390, 844]];
  // A aba Configurações já está montada após a verificação da revisão.
  for (const [largura, altura] of tamanhos) {
    await navegador.viewport(largura, altura);
    await medirConfiguracoes(largura, altura);
    await captura(`configuracoes-${largura}x${altura}`);
  }
  await clicar('A faturar', '.tiss-abas');
  for (const [largura, altura] of tamanhos) {
    await navegador.viewport(largura, altura);
    await medirFila(largura, altura);
    await captura(`tiss-${largura}x${altura}`);
  }
  await navegador.viewport(1440, 900);
}

async function iniciarChromium(t, origem, senha) {
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const contexto = await browser.newContext({
    viewport: { width: 1440, height: 900 }, acceptDownloads: true, serviceWorkers: 'block'
  });
  contexto.setDefaultTimeout(15_000);
  await contexto.route('**/*', rota => new URL(rota.request().url()).origin === origem
    ? rota.continue() : rota.abort('blockedbyclient'));
  await contexto.tracing.start({ screenshots: true, snapshots: true });
  const pagina = await contexto.newPage();
  let ultimaAcao;

  function js(funcao, ...args) {
    return pagina.evaluate(`(function () { ${scriptNaPagina(funcao)} })(...${JSON.stringify(args)})`);
  }

  async function abrir(url) {
    const destino = new URL(url, origem);
    assert.equal(destino.origin, origem, 'Navegação fora da origem descartável');
    ultimaAcao = { tipo: 'navegar', pagina: destino.pathname };
    await pagina.goto(destino.href, { waitUntil: 'domcontentloaded' });
  }

  async function areaAtiva(escopo) {
    if (escopo) return pagina.locator(escopo);
    const modal = pagina.locator('dialog:modal');
    return await modal.count() ? modal : pagina;
  }

  async function clicar(texto, escopo, { resposta, papelAlvo } = {}) {
    ultimaAcao = { tipo: 'clique', texto, escopo };
    const alvo = papelAlvo ? controlePorPapel(pagina, papelAlvo, escopo) : await localizarAcao(texto, escopo);
    if (!resposta) return alvo.click();
    const [http] = await Promise.all([
      pagina.waitForResponse(item => new URL(item.url()).origin === origem &&
        item.request().method() === resposta.metodo && resposta.caminho.test(new URL(item.url()).pathname)),
      alvo.click()
    ]);
    assert.equal(http.status(), resposta.status, `Resposta HTTP de ${texto}`);
  }

  async function localizarAcao(texto, escopo) {
    const area = await areaAtiva(escopo);
    const papel = role => area.getByRole(role, { name: texto, ...exato });
    // Alguns controles da interface não têm papel nativo ou usam nomes visual e acessível diferentes.
    const controle = papel('button').or(papel('link')).or(papel('tab')).or(papel('checkbox')).or(papel('option'))
      .or(area.getByText(texto, exato).and(area.locator('summary, button, a')))
      .or(escopo ? pagina.locator(escopo).and(pagina.getByTitle(texto, exato)) : area.getByTitle(texto, exato))
      .filter({ visible: true });
    // Um escopo explícito pode ser o próprio botão, por exemplo a linha da agenda.
    return escopo ? controle.or(pagina.getByRole('button', { name: texto, ...exato })
      .and(pagina.locator(escopo)).filter({ visible: true })) : controle;
  }

  async function mudar(rotulo, valor, porTexto = false, escopo = null) {
    ultimaAcao = { tipo: 'preencher', rotulo, escopo };
    const area = await areaAtiva(escopo);
    const associado = area.getByLabel(rotulo, exato);
    // Em um label que envolve um select, getByLabel também considera o texto das opções.
    const label = area.locator(`label:text-is(${JSON.stringify(rotulo)})`);
    const aninhado = label.locator(controles);
    // Mantém o vínculo visual do rótulo legado com o controle no mesmo contêiner.
    const vizinho = label.and(area.locator('label:not([for]):not(:has(input, select, textarea))'))
      .locator('xpath=following-sibling::*[1]');
    const peloVizinho = vizinho.and(area.locator(controles)).or(vizinho.locator(controles));
    const peloRotulo = associado.or(aninhado).or(peloVizinho);
    const campo = (placeholders[rotulo] ? peloRotulo.or(area.getByPlaceholder(placeholders[rotulo], exato)) :
      peloRotulo.or(area.getByPlaceholder(rotulo, exato))).filter({ visible: true });
    const tipo = await campo.evaluate(el => el.tagName);
    if (tipo !== 'SELECT') {
      await campo.fill(valor);
      return campo.inputValue();
    }
    const escolhido = porTexto ? await campo.locator('option').filter({ hasText: valor }).first().evaluate(opcao => opcao.value) : valor;
    const [selecionado] = await campo.selectOption({ value: escolhido });
    return selecionado;
  }

  async function ver(texto, formulario = null) {
    ultimaAcao = { tipo: 'aguardar texto', texto };
    const sucesso = pagina.getByText(texto).filter({ visible: true }).first();
    if (!formulario) return sucesso.waitFor();
    const form = pagina.locator(formulario);
    const alerta = form.locator('.tiss-acao-final [role="alert"], .tiss-form-acoes [role="alert"]').first();
    await Promise.race([
      form.waitFor({ state: 'hidden' }).then(() => sucesso.waitFor()),
      alerta.waitFor().then(async () => { throw new Error(`Falha aguardando "${texto}" · ${await alerta.innerText()}`); })
    ]);
  }

  async function entrar(email) {
    await contexto.clearCookies();
    if (pagina.url().startsWith(origem + '/')) await js(() => localStorage.clear());
    await abrir('/login');
    const formulario = 'form:has(input[type="email"])';
    await mudar('E-mail Profissional', email, false, formulario);
    await mudar('Sua senha secreta', senha, false, formulario);
    await confirmarLogin(pagina, origem, clicar, formulario);
  }

  async function desenhar() {
    const canvas = pagina.locator('.clinical-signature-canvas').filter({ visible: true });
    await canvas.click({ trial: true, position: { x: 30, y: 35 } });
    const area = await canvas.boundingBox();
    assert.ok(area && area.width >= 90 && area.height >= 65, 'Canvas de assinatura indisponível.');
    const x = area.x + 30;
    const y = area.y + 35;
    await pagina.mouse.move(x, y);
    await pagina.mouse.down();
    try {
      await pagina.mouse.move(x + 22, y + 24, { steps: 5 });
      await pagina.mouse.move(x + 45, y, { steps: 5 });
    } finally {
      await pagina.mouse.up();
    }
  }

  async function baixarXml(rotulo) {
    const [download] = await Promise.all([pagina.waitForEvent('download'), clicar(rotulo)]);
    assert.match(download.suggestedFilename(), /\.xml$/i);
    const caminho = await download.path();
    return readFile(caminho);
  }

  return {
    js, lerPagina: js, abrir, ver, clicar, mudar, entrar, desenhar, baixarXml,
    executarRequisicoes: js,
    viewport: (width, height) => pagina.setViewportSize({ width, height }),
    captura: () => pagina.screenshot({ timeout: 5_000 }),
    trace: path => contexto.tracing.stop({ path }),
    diagnostico: () => ({ ultimaAcao })
  };
}

module.exports = { iniciarChromium, confirmarLogin, medirViewportsChromium, controlePorPapel };
