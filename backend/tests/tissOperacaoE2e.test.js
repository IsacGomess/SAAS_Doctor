const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { mkdtemp, rm, writeFile, mkdir } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { setTimeout: pause } = require('node:timers/promises');
const mongoose = require('mongoose');
const { instanciarMongo, portaLocal } = require('./fixtures/mongoDescartavel.cjs');
const { lerConsumoLimite } = require('./fixtures/limiteTiss.cjs');
const { abrirFaturamentoPeloMenu, verificarListasIsoladas } = require('./fixtures/isolamentoTiss.cjs');
const {
  chaveElemento, rotaWebDriver, lerRespostaWebDriver, repetirLeituraDoDocumento,
  scriptNaPagina, inspecionarClique, preencherCampo, inspecionarPagina
} = require('./fixtures/safariWebDriver.cjs');

const backend = resolve(__dirname, '..');
const frontend = resolve(backend, '../frontend');
const senha = 'Somente-E2E-Ficticia-149!';
const contas = {
  admin: 'admin@med1-e2e.invalid',
  profissional: 'profissional@med1-e2e.invalid',
  outraClinica: 'outra-clinica@med1-e2e.invalid'
};
const profissional = 'Fisioterapeuta E2E';
const paciente = 'Paciente Fictício de Integração';
const particular = 'Paciente Particular E2E';
const operadora = 'GEAP';
const operadoraPendente = 'AMIL';
const nomeContrato = 'Fisioterapia ambulatorial';
const hoje = () => new Intl.DateTimeFormat('en-CA', {
  year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'America/Recife'
}).format(new Date());
const diaAnterior = dia => new Date(Date.parse(`${dia}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

async function aguardar(acao, etapa, prazo = 15_000) {
  const fim = Date.now() + prazo;
  do {
    const resultado = await acao();
    if (resultado) return resultado;
    await pause(100);
  } while (Date.now() < fim);
  throw new Error(`Tempo excedido em ${etapa}.`);
}

function iniciar(t, comando, args, opcoes, antesDeEncerrar) {
  const processo = spawn(comando, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opcoes });
  const fim = new Promise(resolve => processo.once('close', resolve));
  let erro;
  let saida = '';
  for (const stream of [processo.stdout, processo.stderr]) stream.on('data', dados => {
    saida = (saida + dados).slice(-2500);
  });
  processo.once('error', falha => { erro = falha; });
  t.after(async () => {
    try {
      await antesDeEncerrar?.();
    } finally {
      if (processo.exitCode === null && processo.signalCode === null) processo.kill();
      const limite = setTimeout(() => processo.kill('SIGKILL'), 2000).unref();
      await fim;
      clearTimeout(limite);
    }
  });
  return () => {
    if (erro) throw erro;
    if (processo.exitCode !== null) throw new Error(`${comando} saiu antes da validação. ${saida}`);
  };
}

async function prepararDados(t, pasta, dia) {
  const xsd = join(pasta, 'xsd');
  execFileSync('python3', [join(backend, 'scripts/preparar-xsd-tiss.py'), process.env.TISS_TEST_XSD_ZIP, xsd]);
  const { catalogo, termos } = JSON.parse(execFileSync('python3', [
    join(backend, 'scripts/preparar-tuss22.py'), process.env.TISS_TEST_TUSS_ZIP
  ], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }));
  const termo = termos.find(item => item.codigo === '50000144' && item.inicioVigencia <= dia && !item.fimVigencia);
  assert.ok(termo);

  const base = path => require(join(backend, 'src/modules', path));
  const User = base('users/user.model.js');
  const Clinica = base('clinics/clinic.model.js');
  const Subscription = base('billing/subscription.model.js');
  const modelos = base('tiss/tiss.models.js');
  const { CAPACIDADES_TISS, ConcessaoTiss, CatalogoTussTiss, TermoTussTiss } = modelos;
  const { atualizarOperadorasAns } = base('tiss/tiss.catalogo-ans.js');
  const { ExecucaoAssistencial } = base('patients/execucao.model.js');
  const { AutorizacaoTiss } = base('tiss/tiss.autorizacao.model.js');
  const emissao = base('tiss/tiss.emissao.model.js');
  const { SolicitanteExternoTiss } = base('tiss/tiss.solicitantes.js');
  const todos = Object.values({ ...modelos, ...emissao, AutorizacaoTiss, ExecucaoAssistencial, SolicitanteExternoTiss })
    .filter(item => typeof item?.createIndexes === 'function');
  for (const model of todos) {
    await model.createCollection();
    await model.createIndexes();
  }
  for (const [email, name, cnpj] of [
    [contas.admin, 'Clínica Fictícia E2E', '00000000000000'],
    [contas.outraClinica, 'Clínica Isolada E2E', '00000000000001']
  ]) {
    const clinicaId = new mongoose.Types.ObjectId();
    const admin = await User.create({ name: 'Admin E2E', email, password: senha, role: 'administrador', clinicaId });
    await Clinica.create({ _id: clinicaId, name, cnpj, donoId: admin._id });
    await Subscription.create({ ownerType: 'clinic', ownerId: clinicaId, plan: 'clinic', status: 'active' });
    await ConcessaoTiss.create({ clinicaId, usuarioId: admin._id, capacidades: Object.values(CAPACIDADES_TISS) });
  }
  assert.equal(await atualizarOperadorasAns(mongoose.connection.db, { csv: process.env.TISS_TEST_ANS_CSV }), true);
  await TermoTussTiss.insertMany(termos, { limit: 100 });
  await CatalogoTussTiss.create(catalogo);
  t.diagnostic('Fixture publicou catálogos, assinatura e contas sintéticas na instância descartável.');
  return { xsd, codigoTuss: termo.codigo, termoTuss: termo.termo, versaoTuss: catalogo.versao };
}

async function requisicoesNaPagina(perguntas) {
  try {
    const csrf = perguntas.some(item => item.dados !== undefined)
      ? (await (await fetch('/api/users/csrf-token')).json()).csrfToken : null;
    const respostas = await Promise.all(perguntas.map(async ({ caminho, metodo = 'GET', dados }) => {
      const resposta = await fetch(caminho, {
        method: metodo,
        ...(dados !== undefined && { headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify(dados) })
      });
      const corpo = resposta.headers.get('content-type')?.includes('application/json') ? await resposta.json() : null;
      return { status: resposta.status, corpo };
    }));
    return { respostas };
  } catch (erro) {
    return { falha: erro.message };
  }
}

function consultasAutenticadas(origem, navegador) {
  async function requisicoes(perguntas) {
    for (const { caminho } of perguntas) {
      const url = new URL(caminho, origem);
      assert.ok(url.origin === origem && url.pathname.startsWith('/api/'), 'Requisição fora da API descartável');
    }
    const { respostas, falha } = await navegador.executarRequisicoes(requisicoesNaPagina, perguntas);
    assert.ifError(falha ? new Error(falha) : undefined);
    return respostas;
  }
  async function requisitar(caminho, metodo, dados) {
    const [resposta] = await requisicoes([{ caminho, metodo, dados }]);
    return resposta;
  }
  return { requisitar, requisicoes };
}

async function safari(checar, porta, origem, respostasListagens) {
  async function enviar(metodo, caminho, dados) {
    const resposta = await fetch(`http://127.0.0.1:${porta}${caminho}`, {
      method: metodo, signal: AbortSignal.timeout(10_000),
      ...(dados !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(dados) })
    }).catch(causa => {
      throw new Error(`Safari WebDriver ${metodo} ${rotaWebDriver(caminho)} · falha de transporte (${causa.name})`, { cause: causa });
    });
    return lerRespostaWebDriver(resposta, metodo, caminho);
  }
  await aguardar(async () => {
    checar();
    return enviar('GET', '/status').then(valor => valor.ready, () => false);
  }, 'iniciar Safari WebDriver');
  const { sessionId } = await enviar('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } });
  const comando = (metodo, caminho, dados) => enviar(metodo, `/session/${sessionId}${caminho}`, dados);
  const fechar = () => comando('DELETE', '').catch(() => {});
  const js = (fn, ...args) => comando('POST', '/execute/sync', { script: scriptNaPagina(fn), args });
  const lerPagina = (fn, ...args) => repetirLeituraDoDocumento(() => js(fn, ...args));
  let ultimaAcao;
  let ultimoClique;
  const abrir = async url => {
    const destino = new URL(url, origem);
    assert.equal(destino.origin, origem, 'Navegação fora da origem descartável');
    ultimaAcao = { tipo: 'navegar', pagina: destino.pathname };
    ultimoClique = undefined;
    await comando('POST', '/url', { url: destino.href });
    await aguardar(() => lerPagina(site => location.origin === site && document.readyState !== 'loading', origem),
      'documento de ' + destino.pathname);
  };
  const ver = (texto, formulario = null) => {
    ultimaAcao = { tipo: 'aguardar texto', texto };
    return aguardar(async () => {
      const estado = await lerPagina((alvo, seletor) => {
        const form = seletor ? document.querySelector(seletor) : null;
        return {
          erro: form?.getAttribute('aria-busy') === 'false'
            ? form.querySelector('.tiss-acao-final [role="alert"]')?.innerText.trim() : null,
          confirmado: !form && document.body?.innerText.includes(alvo)
        };
      }, texto, formulario);
      if (estado.erro) throw new Error(`Falha aguardando "${texto}" · ${estado.erro}`);
      return estado.confirmado;
    }, texto);
  };
  async function clicar(texto, escopo, { porTeclado = false, resposta, papelAlvo } = {}) {
    const acao = porTeclado ? 'ativação por teclado' : 'clique';
    ultimaAcao = { tipo: acao, texto, escopo };
    ultimoClique = { texto, escopo };
    let anterior;
    const elementoId = await aguardar(async () => {
      const { estado, elemento } = await lerPagina(inspecionarClique, texto, escopo ?? null);
      ultimoClique.estado = estado;
      const id = elemento?.[chaveElemento];
      const posicao = id && JSON.stringify([id, estado.limites, estado.ponto]);
      const estavel = posicao && posicao === anterior;
      anterior = posicao;
      return estavel ? id : false;
    }, `${acao} em "${texto}" com alvo visível, estável e livre`).catch(erro => {
      erro.message += ` · último estado ${ultimoClique.estado?.situacao ?? 'indeterminado'}`;
      throw erro;
    });
    const anteriores = respostasListagens.length;
    try {
      if (porTeclado) await comando('POST', `/element/${elementoId}/value`, { text: '\uE007' });
      else await comando('POST', `/element/${elementoId}/click`, {});
    } catch (erro) {
      erro.message = `${acao} em "${texto}" · ${erro.message}`;
      throw erro;
    }
    if (resposta && papelAlvo) {
      const http = await aguardar(() => respostasListagens.slice(anteriores).find(item =>
        item.metodo === resposta.metodo && resposta.caminho.test(item.caminho)), `resposta HTTP de ${texto}`);
      assert.equal(http.status, resposta.status, `Resposta HTTP de ${texto}`);
    }
  }
  function mudar(rotulo, valor, porTexto = false, escopo = null) {
    ultimaAcao = { tipo: 'preencher', rotulo, escopo };
    return aguardar(() => js(preencherCampo, rotulo, valor, porTexto, escopo), rotulo).then(item => item.valor);
  }
  async function entrar(email) {
    await abrir('/login');
    await comando('DELETE', '/cookie');
    await abrir('/login');
    ultimaAcao = { tipo: 'aguardar formulário', pagina: '/login' };
    await aguardar(() => lerPagina(site => location.origin === site && location.pathname === '/login' &&
      document.readyState !== 'loading' && Boolean(document.querySelector('form input[type=email]')), origem), 'formulário de login');
    await js(() => {
      localStorage.clear();
      window.alert = mensagem => { window.__ultimoAviso = mensagem; };
    });
    await mudar('E-mail Profissional', email);
    await mudar('Sua senha secreta', senha);
    await js(() => document.querySelector('form').requestSubmit());
    ultimaAcao = { tipo: 'aguardar autenticação', pagina: '/dashboard' };
    await aguardar(() => lerPagina(site => location.origin === site && location.pathname === '/dashboard' &&
      document.readyState !== 'loading', origem), 'login autenticado');
  }
  async function desenhar() {
    const coordenadas = await aguardar(() => js(() => {
      const canvas = document.querySelector('.clinical-signature-canvas');
      if (!canvas) return false;
      canvas.scrollIntoView({ block: 'center' });
      const area = canvas.getBoundingClientRect();
      return [Math.round(area.left + 30), Math.round(area.top + 35)];
    }), 'canvas de assinatura');
    const [x, y] = coordenadas;
    const move = (dx, dy) => ({ type: 'pointerMove', origin: 'viewport', x: x + dx, y: y + dy, duration: 80 });
    await comando('POST', '/actions', { actions: [{
      type: 'pointer', id: 'assinatura', parameters: { pointerType: 'mouse' },
      actions: [move(0, 0), { type: 'pointerDown', button: 0 }, move(22, 24), move(45, 0), { type: 'pointerUp', button: 0 }]
    }] });
  }

  async function baixarXml(rotulo) {
    await js(() => {
      const original = URL.createObjectURL.bind(URL);
      URL.createObjectURL = blob => {
        if (blob instanceof Blob) blob.arrayBuffer().then(bytes => {
          window.__xmlE2E = btoa(new Uint8Array(bytes).reduce((saida, byte) => saida + String.fromCharCode(byte), ''));
        });
        return original(blob);
      };
    });
    await clicar(rotulo);
    const base64 = await aguardar(() => lerPagina(() => window.__xmlE2E), 'XML baixado pelo navegador');
    return Buffer.from(base64, 'base64');
  }

  async function clicarConfiguracoesNoIframe() {
    const iframe = await lerPagina(() => document.querySelector('iframe[title="Viewport de teste do Dashboard"]'));
    await comando('POST', '/frame', { id: iframe });
    try {
      await clicar('Configurações', '#tiss-aba-configuracoes');
    } finally {
      await comando('POST', '/frame', { id: null });
    }
  }

  return {
    js, lerPagina, abrir, ver, clicar, mudar, entrar, fechar, desenhar, baixarXml, clicarConfiguracoesNoIframe,
    viewport: (width, height) => comando('POST', '/window/rect', { width, height }),
    captura: async () => Buffer.from(await comando('GET', '/screenshot'), 'base64'),
    executarRequisicoes: (executar, perguntas) => comando('POST', '/execute/async', {
      script: `const concluir = arguments[arguments.length - 1]; void (${executar})(arguments[0]).then(concluir)`,
      args: [perguntas]
    }),
    diagnostico: () => ({ ultimaAcao, ultimoClique })
  };
}

async function assinar({ clicar, desenhar }) {
  await desenhar();
  await clicar('Continuar');
  await desenhar();
  await clicar('Confirmar assinaturas');
}

async function iniciarAmbiente(t, executor) {
  const uri = await instanciarMongo(t, { replicaSet: true });
  assert.ok(uri.startsWith('mongodb://127.0.0.1:'));
  const pasta = await mkdtemp(join(tmpdir(), 'med1-tiss-ui-'));
  t.after(() => rm(pasta, { recursive: true, force: true }));
  assert.ok(process.env.TISS_TEST_XSD_ZIP && process.env.TISS_TEST_TUSS_ZIP && process.env.TISS_TEST_ANS_CSV,
    'Informe os dois ZIPs oficiais e o CSV CADOP local.');
  const dia = diaAnterior(hoje());
  const ontem = diaAnterior(dia);
  const dados = await prepararDados(t, pasta, ontem);
  const portaBackend = await portaLocal();
  const portaFrontend = await portaLocal();
  const origem = `http://127.0.0.1:${portaFrontend}`;
  const api = `http://127.0.0.1:${portaBackend}`;
  const chave = () => randomBytes(32).toString('base64');
  const arquivoConsumo = join(pasta, 'consumo-geral.ndjson');
  await writeFile(arquivoConsumo, '', { mode: 0o600 });
  const conferirBackend = iniciar(t, process.execPath, [
    '--require', join(__dirname, 'fixtures/limiteTiss.cjs'), join(backend, 'src/server.js')
  ], {
    cwd: pasta,
    env: { PATH: process.env.PATH, NODE_ENV: 'test', TZ: 'America/Recife', HOST: '127.0.0.1',
      PORT: String(portaBackend), MONGO_URI: uri, FRONTEND_URL: origem,
      TISS_E2E_CONTADOR_ARQUIVO: arquivoConsumo,
      JWT_SECRET: chave(), JWT_REFRESH_SECRET: chave(), CSRF_SECRET: chave(), RESEND_API_KEY: 'med1-fixture-only',
      STRIPE_SECRET_KEY: 'sk_test_fixture', TISS_ENABLED: 'true', TISS_XSD_DIR: dados.xsd,
      TISS_AUTORIZACAO_KEY: chave(), TISS_ARQUIVO_KEY: chave() }
  });
  await aguardar(async () => {
    conferirBackend();
    return fetch(api + '/health').then(item => item.ok, () => false);
  }, 'backend real');
  process.env.VITE_API_URL = origem;
  const { createServer } = await import(pathToFileURL(join(frontend, 'node_modules/vite/dist/node/index.js')));
  const respostasRevisao = [];
  const respostasListagens = [];
  const vite = await createServer({ root: frontend, envDir: false, server: {
    host: '127.0.0.1', port: portaFrontend, strictPort: true, proxy: { '/api': {
      target: api,
      configure(proxy) {
        proxy.on('proxyRes', (resposta, requisicao) => {
          if (requisicao.method === 'POST' && /^\/api\/tiss\/contratos\/[^/?]+\/revisoes(?:\?|$)/.test(requisicao.url)) {
            respostasRevisao.push({ statusHttp: resposta.statusCode });
          }
          const caminho = requisicao.url.split('?')[0];
          if (executor === 'safari' && requisicao.method === 'GET' &&
              ['/api/patients/list', '/api/tiss/lotes'].includes(caminho)) {
            respostasListagens.push({ metodo: requisicao.method, caminho, status: resposta.statusCode });
          }
        });
      }
    } }
  } });
  t.after(() => vite.close());
  await vite.listen();
  let navegador;
  if (executor === 'safari') {
    const portaSafari = await portaLocal();
    const conferirSafari = iniciar(t, '/usr/bin/safaridriver', ['--port', String(portaSafari)], undefined, () => navegador?.fechar());
    navegador = await safari(conferirSafari, portaSafari, origem, respostasListagens);
  } else {
    const { iniciarChromium } = require('./fixtures/playwrightTiss.cjs');
    navegador = await iniciarChromium(t, origem, senha);
  }
  return { navegador: { ...navegador, ...consultasAutenticadas(origem, navegador) }, arquivoConsumo, executor,
    respostasRevisao, dia, ontem, ...dados };
}

async function capturarFalha(t, { navegador, arquivoConsumo, respostasRevisao, executor } = {}, erro) {
  const base = join(backend, '.cache', 'tiss-e2e');
  await mkdir(base, { recursive: true, mode: 0o700 });
  const pasta = await mkdtemp(join(base, 'falha-'));
  const { ultimaAcao, ultimoClique } = navegador?.diagnostico() ?? {};
  const captura = {
    erro: {
      nome: erro.name, mensagem: erro.message, codigo: erro.codigo ?? erro.code,
      statusHttp: erro.statusHttp, rota: erro.rota, metodo: erro.metodo,
      mensagemRemota: erro.mensagemRemota, pilha: erro.stack, pilhaRemota: erro.pilhaRemota
    },
    executor, ultimaAcao, ultimoClique, respostasRevisao, falhasDeCaptura: {}
  };
  if (navegador) {
    try {
      await writeFile(join(pasta, 'screenshot.png'), await navegador.captura(), { mode: 0o600 });
    } catch (falha) {
      captura.falhasDeCaptura.screenshot = falha.message;
    }
    try {
      const { dom, contexto } = await navegador.js(inspecionarPagina, ultimoClique?.estado?.indiceFormulario ?? -1);
      captura.pagina = contexto;
      await writeFile(join(pasta, 'dom.txt'), dom, { mode: 0o600 });
    } catch (falha) {
      captura.falhasDeCaptura.dom = falha.message;
    }
    try {
      await navegador.trace?.(join(pasta, 'trace.zip'));
    } catch (falha) {
      captura.falhasDeCaptura.trace = falha.message;
    }
  } else {
    captura.falhasDeCaptura.navegador = 'O navegador não chegou a ser iniciado.';
  }
  if (arquivoConsumo) {
    captura.consumoLimite = await lerConsumoLimite(arquivoConsumo).catch(() => null);
  }
  await writeFile(join(pasta, 'contexto.json'), JSON.stringify(captura, null, 2), { mode: 0o600 });
  t.diagnostic(`Evidências da falha E2E em ${pasta}`);
}

async function executarJornada(t, { navegador, executor, respostasRevisao, dia, ontem, xsd, codigoTuss, termoTuss, versaoTuss }) {
  const { js, lerPagina, abrir, ver, clicar, mudar, entrar, requisitar, requisicoes } = navegador;
  await navegador.viewport(1440, 900);
  const evidencias = join(backend, '.cache', 'tiss-e2e', executor);
  await mkdir(evidencias, { recursive: true });
  async function captura(nome) {
    await writeFile(join(evidencias, nome + '.png'), await navegador.captura());
  }

  async function consultar(caminho) {
    const { status, corpo } = await requisitar(caminho);
    assert.equal(status, 200, caminho);
    return corpo.data ?? corpo;
  }

  async function fecharConferencia() {
    await clicar('Fechar conferência', undefined, { porTeclado: true });
    await aguardar(() => lerPagina(() => !document.querySelector('dialog.tiss-drawer:modal')),
      'fechamento do painel de conferência');
  }

  async function publicarRevisao({ mensagem = 'Revisão publicada.', status = 201 } = {}) {
    const respostasAnteriores = respostasRevisao.length;
    await clicar('Publicar revisão', 'form.tiss-editar-contrato', {
      resposta: { metodo: 'POST', caminho: /^\/api\/tiss\/contratos\/[^/]+\/revisoes$/, status }
    });
    try {
      await ver(mensagem, status === 201 ? 'form.tiss-editar-contrato' : undefined);
    } finally {
      const ultimas = respostasRevisao.slice(respostasAnteriores).map(resposta => resposta.statusHttp);
      t.diagnostic(`Publicar revisão · HTTP ${ultimas.join(', ') || 'sem resposta observada'}`);
    }
    assert.deepEqual(respostasRevisao.slice(respostasAnteriores), [{ statusHttp: status }]);
  }

  await entrar(contas.admin);
  await ver('Faturamento TISS');
  const contexto = await consultar('/api/tiss/contexto');
  assert.equal(contexto.capacidades.length, 5);
  assert.deepEqual((await consultar('/api/tiss/contratos')).itens, []);
  await abrir('/dashboard/clinica');
  await clicar('Dados do prestador para o TISS');
  assert.deepEqual((await consultar('/api/convenios/list')).convenios, []);
  assert.deepEqual((await consultar('/api/tiss/convenios/vinculos')).itens, []);
  await clicar('Nova faturadora');
  await clicar('Salvar faturadora', 'form.tiss-editar-contrato', { porTeclado: true });
  await ver('Cadastro registrado.');
  assert.ok((await consultar('/api/tiss/entidades-faturadoras')).itens.some(item => item.nome === 'Clínica Fictícia E2E'));
  await clicar('Unidades executantes');
  await clicar('Nova unidade');
  await mudar('CNES', '0000001');
  await clicar('Salvar unidade', 'form.tiss-editar-contrato', { porTeclado: true });
  await ver('Cadastro registrado.');
  assert.ok((await consultar('/api/tiss/unidades-executantes')).itens.some(item => item.cnes === '0000001'));
  t.diagnostic('1/12 · Unidade executante e faturadora cadastradas pela interface.');

  await clicar('Convênios');
  for (const [registro, nome] of [['323080', operadora], ['326305', operadoraPendente]]) {
    await mudar('Buscar por nome ou registro ANS', registro);
    await clicar('Buscar operadoras');
    await mudar('Operadora ANS', nome, true);
    await clicar('Vincular operadora');
    await ver('Operadora vinculada.');
  }
  const vinculos = (await consultar('/api/tiss/convenios/vinculos')).itens;
  const vinculo = vinculos.find(item => item.registroAns === '323080');
  const vinculoPendente = vinculos.find(item => item.registroAns === '326305');
  assert.ok(vinculo && vinculoPendente);
  await mudar('Buscar por nome ou registro ANS', '323080');
  await clicar('Buscar operadoras');
  await mudar('Operadora ANS', operadora, true);
  await ver('Operadora já vinculada');
  assert.equal((await consultar('/api/tiss/convenios/vinculos')).itens.length, 2);
  t.diagnostic('2/12 · Operadoras ANS vinculadas pela interface sem duplicar convênios.');

  await clicar('Ver contratos de ' + vinculo.convenioNome);
  await clicar('Novo contrato');
  await mudar('Nome do contrato', nomeContrato);
  await mudar('Operadora contratada', operadora, true);
  await mudar('Início da vigência', dia);
  await mudar('Código do prestador na operadora', '010101');
  await clicar('Salvar contrato');
  await ver('Adicione pelo menos uma tarifa ou salve como rascunho.');
  assert.ok(await js(() => {
    const alerta = document.querySelector('form.tiss-editar-contrato .tiss-acao-final [role="alert"]');
    const nome = document.querySelector('form.tiss-editar-contrato input[name="nome"]');
    return alerta && nome?.value === 'Fisioterapia ambulatorial';
  }), 'O erro deve ficar junto à ação e os dados digitados devem permanecer.');
  await clicar('Salvar rascunho');
  await ver('Rascunho salvo.');
  const draft = (await consultar('/api/tiss/contratos')).itens.find(item => item.nome === nomeContrato);
  assert.equal(draft.rascunho, true);
  const contratoUrl = '/api/tiss/contratos/' + encodeURIComponent(draft.codigo);
  assert.equal((await requisitar(contratoUrl + '?data=' + dia)).status, 404);
  await clicar('Abrir contrato');
  await clicar('Editar rascunho');
  assert.ok(typeof termoTuss === 'string' && termoTuss.trim(), 'Nome do procedimento ausente na fixture TUSS.');
  await mudar('Buscar procedimento TUSS', termoTuss);
  await clicar('Selecionar procedimento ' + codigoTuss);
  await clicar('Adicionar tarifa');
  await ver('Informe um valor válido.');
  await mudar('Valor por sessão (R$)', '125,50');
  await clicar('Adicionar tarifa');
  await ver('Edição TUSS ' + versaoTuss);
  await mudar('Buscar procedimento TUSS', codigoTuss);
  await clicar('Selecionar procedimento ' + codigoTuss);
  await clicar('Adicionar tarifa');
  await ver('O procedimento já tem uma tarifa.');
  await clicar('Regras específicas do procedimento');
  await mudar('Identificação do executante na guia', 'identificacao');
  await clicar('Emissão e regras adicionais');
  await clicar('Exigir comprovação');
  await publicarRevisao();
  const publicada = await consultar(contratoUrl);
  assert.equal(publicada.versao, 2);
  assert.equal(publicada.tarifas[0].honorarios, 'identificacao');
  assert.equal(publicada.catalogoTussVersao, versaoTuss);
  assert.deepEqual(publicada.tarifas.map(tarifa => [tarifa.codigoTuss, tarifa.valorCentavos]), [[codigoTuss, 12_550]]);
  await clicar('Criar revisão');
  await mudar('Início da vigência', ontem);
  await publicarRevisao();
  assert.equal((await consultar(contratoUrl + '?data=' + ontem)).versao, 3);
  assert.equal((await consultar(contratoUrl + '?versao=2')).vigenciaDeclarada.inicio, dia);
  assert.equal((await consultar(contratoUrl + '?versao=2')).vigenciaEfetiva, null);
  await captura('contrato-desktop');
  await fecharConferencia();
  t.diagnostic('3–4/12 · Rascunho, tarifa por nome e código, publicação e correção de vigência verificados.');

  await clicar('Modelos de faturamento');
  const painelModelos = 'section[aria-label="Modelos de faturamento"]';
  const mudarModelo = (rotulo, valor) => mudar(rotulo, valor, false, painelModelos);
  const padroes = [
    ['Tipo de atendimento', '03'], ['Caráter do atendimento', '1'],
    ['Regime do atendimento', '01'], ['Tratamento seriado', 'true']
  ];
  const conferirSeletores = (escopo, valores) => aguardar(() => lerPagina((seletor, esperados) => {
    const painel = document.querySelector(seletor);
    const labels = [...(painel?.querySelectorAll('label') ?? [])];
    return esperados.every(([nome, esperado]) => {
      const controles = labels.filter(label => label.firstChild?.textContent.trim() === nome);
      return controles.length === 1 && controles[0].control?.tagName === 'SELECT' &&
        controles[0].control.value === esperado;
    });
  }, escopo, valores), 'valores selecionados em ' + escopo + ' · ' + JSON.stringify(valores));
  const salvarModelo = async () => {
    await clicar('Salvar modelo', painelModelos, {
      resposta: { metodo: 'PATCH', caminho: /^\/api\/tiss\/modelos-faturamento$/, status: 200 }
    });
    await ver('Modelo salvo.');
  };
  for (const [rotulo, valor] of padroes) await mudarModelo(rotulo, valor);
  await salvarModelo();
  await clicar('Sair');
  await aguardar(() => lerPagina(() => location.pathname === '/'), 'logout após salvar modelo');
  await entrar(contas.admin);
  await abrir('/dashboard/clinica');
  await clicar('Dados do prestador para o TISS');
  await clicar('Modelos de faturamento');
  await conferirSeletores(painelModelos, padroes);
  await mudarModelo('Modelo para', vinculo.convenioId);
  await mudarModelo('Regime do atendimento', '03');
  await salvarModelo();

  await mudar('Nome Completo', profissional);
  await mudar('E-mail', contas.profissional);
  await mudar('Senha Temporária', senha);
  await mudar('Cargo', 'fisioterapeuta');
  await mudar('Número de Registro Profissional', '123456');
  await clicar('Adicionar Membro');
  await ver('Membro adicionado com sucesso!');
  const painelCredenciais = 'dialog.tiss-drawer:modal';
  await clicar(`Credenciais TISS de ${profissional}`, undefined, { porTeclado: true });
  await aguardar(() => lerPagina((escopo, nome) => {
    const topo = document.querySelector(escopo)?.querySelector('.tiss-drawer-topo');
    return topo?.querySelector('h2')?.textContent === 'Credenciais e horários de trabalho' &&
      topo.querySelector('small')?.textContent === nome;
  }, painelCredenciais, profissional), 'abertura das credenciais de ' + profissional);
  const mudarCredencial = (rotulo, valor) => mudar(rotulo, valor, false, painelCredenciais);
  await mudarCredencial('Conselho profissional', 'CREFITO');
  await mudarCredencial('UF do conselho', 'PE');
  await mudarCredencial('Buscar CBO por nome ou código', 'Fisioterapeuta geral');
  await clicar('Buscar CBO', painelCredenciais, {
    resposta: { metodo: 'GET', caminho: /^\/api\/users\/cbo$/, status: 200 }
  });
  await mudarCredencial('Ocupação TUSS', '223605');
  await ver('CBO selecionado · 223605 · Fisioterapeuta geral');
  await clicar('Configurar horários de trabalho', painelCredenciais);
  if (!await lerPagina(escopo => Boolean(document.querySelector(`${escopo} [aria-label="Dia da semana 1"]`)),
    painelCredenciais)) await clicar('Adicionar faixa', painelCredenciais);
  const diaDaSemana = String(new Date(`${dia}T12:00:00Z`).getUTCDay());
  await mudarCredencial('Dia da semana 1', diaDaSemana);
  await mudarCredencial('Início da faixa 1', '08:00');
  await mudarCredencial('Fim da faixa 1', '12:00');
  await clicar('Salvar credenciais', painelCredenciais, {
    resposta: { metodo: 'PATCH', caminho: /^\/api\/users\/membros\/[^/]+$/, status: 200 }
  });
  await ver('Credenciais salvas. Horários atualizados.', painelCredenciais);
  const equipe = await consultar('/api/appointments/profissionais');
  const profissionalId = equipe.profissionais.find(item => item.name === profissional)?._id;
  assert.ok(profissionalId);
  t.diagnostic('5/12 · Profissional, credenciais e horários incluídos pela interface.');

  await abrir('/dashboard/patients');
  await clicar('+ Novo Paciente');
  await mudar('Nome Completo', paciente);
  await mudar('CPF', '12345678909');
  await mudar('Telefone / WhatsApp', '81990000000');
  await clicar('Salvar e configurar convênios');
  await clicar('Adicionar cobertura');
  await mudar('Convênio', vinculo.convenioId);
  await mudar('Carteira do beneficiário', '000012345');
  await mudar('Plano (opcional)', 'Plano Sintético E2E');
  await mudar('Validade da carteira', dia);
  await mudar('Início da cobertura', ontem);
  await clicar('Salvar cobertura');
  await ver('Cobertura gravada.');
  await ver('GEAP — Plano Sintético E2E — ' + nomeContrato);
  await clicar('Adicionar cobertura');
  await mudar('Convênio', vinculoPendente.convenioId);
  await mudar('Início da cobertura', dia);
  await ver('ainda não tem contrato elegível nesta data');
  await mudar('Carteira do beneficiário', '000012346');
  await clicar('Salvar cobertura');
  await ver('Contrato será conferido na data do atendimento.');
  const pacientes = (await consultar('/api/patients/list')).patients.find(item => item.name.toUpperCase() === paciente.toUpperCase())?._id;
  assert.ok(pacientes, 'Paciente cadastrado disponível para consultar a cobertura.');
  const coberturas = await consultar('/api/tiss/pacientes/' + pacientes + '/coberturas');
  const coberturaAtiva = coberturas.itens.find(item => item.convenioId === vinculo.convenioId);
  const coberturaPendente = coberturas.itens.find(item => item.convenioId === vinculoPendente.convenioId);
  assert.equal(coberturaAtiva.codigoContrato, draft.codigo);
  assert.equal(coberturaPendente.codigoContrato, null);
  assert.equal(coberturaPendente.vigenciaDeclarada.inicio, dia, 'A cobertura sem contrato deve estar vigente na data do planejamento.');
  assert.equal(coberturaPendente.vigenciaDeclarada.fim, null);
  const plano = await consultar('/api/tiss/pacientes/' + pacientes + '/planejamento?data=' + dia);
  assert.equal(plano.coberturas[0].plano, 'Plano Sintético E2E');
  assert.equal(plano.coberturas[0].finalCarteira, '2345');
  assert.ok(Array.isArray(plano.pendencias), 'O planejamento deve retornar as pendências da cobertura vigente sem contrato.');
  assert.ok(plano.pendencias.some(item => item.includes('Publique um contrato')));
  t.diagnostic('6/12 · Duas carteiras no mesmo paciente, inclusive convênio com pendência financeira.');

  const externoCompleto = 'Profissional Externo E2E';
  const externoParcial = 'Solicitante Parcial E2E';
  for (const [numeroGuia, dataAutorizacao, fim] of [['GEAP0001', dia, ''], ['GEAPEXPIRADA', ontem, ontem], ['GEAPPARCIAL', dia, '']]) {
    await clicar('Registrar autorização');
    await mudar('Início da autorização', dataAutorizacao);
    if (fim) await mudar('Fim da autorização', fim);
    await mudar('Cobertura', coberturaAtiva.codigo);
    if (numeroGuia === 'GEAPEXPIRADA') {
      await mudar('Profissional solicitante', profissionalId);
      await ver('CBO atual · 223605 · Fisioterapeuta geral');
    } else {
      const completo = numeroGuia === 'GEAP0001';
      await mudar('Tipo de solicitante', 'externo');
      await clicar('Novo solicitante externo');
      await mudar('Nome completo do solicitante', completo ? externoCompleto : externoParcial);
      if (completo) {
        await mudar('Conselho do solicitante', 'CRM');
        await mudar('Registro do solicitante', '000731');
        await mudar('UF do solicitante', 'PE');
        await mudar('Buscar CBO por nome ou código', '225125');
        await clicar('Buscar CBO');
        await mudar('Ocupação TUSS', '225125');
      }
      await clicar('Salvar solicitante externo');
      await ver(completo ? 'Credenciais cadastradas para este solicitante.' : 'Complete as credenciais que faltam antes do faturamento.');
      if (completo) {
        await mudar('Solicitante externo', '');
        await mudar('Solicitante externo', externoCompleto, true);
        await ver('CBO atual · 225125 · Médico clínico');
        await mudar('Nome do contratado solicitante', 'Prestador Solicitante E2E');
        await mudar('Código do contratado solicitante na operadora', '010198');
        await clicar('Informações do documento de solicitação');
        await mudar('Número da guia principal', '00123456');
        await mudar('Validade da senha', dia);
        await mudar('Identificação do beneficiário registrada', '03');
        await mudar('Data da solicitação', dia);
        await mudar('Atendimento a recém-nascido', 'N');
        await mudar('Indicador de acidente', '9');
      } else {
        await ver('CBO não informado. A autorização pode ser salva.');
      }
    }
    await mudar('Número da guia da operadora', numeroGuia);
    await mudar('Data da autorização', dataAutorizacao);
    await mudar('Senha da autorização (quando informada)', '000123');
    await mudar('Procedimento 1', codigoTuss);
    if (numeroGuia === 'GEAP0001') await mudar('Sessões', '10');
    await clicar('Salvar autorização');
    await ver(numeroGuia);
  }
  await ver('Fora da vigência');
  const autorizacoesCriadas = (await consultar(`/api/tiss/autorizacoes?pacienteId=${pacientes}`)).itens;
  const parcial = autorizacoesCriadas.find(item => item.numeroGuia === 'GEAPPARCIAL');
  assert.equal(parcial.solicitanteNome, externoParcial);
  const previaParcial = await requisitar('/api/tiss/lotes/previsao', 'POST', { selecao: [{ autorizacaoId: parcial.id }] });
  assert.equal(previaParcial.status, 200);
  assert.equal(previaParcial.corpo.data.valida, false);
  assert.ok(previaParcial.corpo.data.pendencias.some(item => item.campo === 'registroSolicitante'));
  assert.ok(previaParcial.corpo.data.pendencias.some(item => item.campo === 'cboSolicitante'));
  t.diagnostic('7/12 · Autorizações interna vencida, externa completa e externa parcial registradas pela interface.');
  await captura('paciente-desktop');
  await fecharConferencia();

  await clicar('+ Novo Paciente');
  await mudar('Nome Completo', particular);
  await mudar('CPF', '00000000002');
  await mudar('Telefone / WhatsApp', '81990000002');
  await clicar('Salvar Cadastro');
  await ver(particular);

  await abrir('/dashboard/clinic-schedule');
  await js(() => { window.alert = mensagem => { window.__ultimoAviso = mensagem; }; });
  await mudar('Visualizar Dia:', dia);
  const pacienteId = await mudar('Paciente', paciente.toUpperCase(), true);
  await mudar('Profissional do atendimento', profissionalId);
  const horarioConcorrente = await mudar('Horário disponível', '10:00', true);
  await mudar('Horário disponível', '09:00', true);
  await mudar('Modalidade', 'convenio');
  await mudar('Convênio e cobertura', coberturaAtiva.codigo);
  await mudar('Procedimento', codigoTuss);
  const autorizacaoId = await mudar('Autorização', 'GEAP0001', true);
  assert.equal(await js(() => [...document.querySelectorAll('option')]
    .some(el => el.textContent.includes('GEAPEXPIRADA'))), false, 'Guia vencida visível na Agenda');
  await clicar('Confirmar Agendamento');
  await ver('Agendamento realizado com sucesso');
  await ver(termoTuss);
  const urlAgenda = `/api/appointments/list?date=${dia}`;
  const agendamento = (await consultar(urlAgenda)).appointments.find(item => item.convenio?.autorizacaoId === autorizacaoId);
  assert.ok(agendamento);
  assert.equal(agendamento.convenio.codigoCobertura, coberturaAtiva.codigo);
  assert.equal(agendamento.convenio.codigoTuss, codigoTuss);
  assert.equal(agendamento.convenio.procedimentoNome, termoTuss);
  const agendamentoId = agendamento._id;
  const detalhes = id => `button[aria-controls="appointment-details-${id}"]`;
  const prontuario = id => `a[href$="?agendamento=${id}"]`;
  const respostaStatus = { metodo: 'PATCH', caminho: /^\/api\/appointments\/[^/]+\/status$/, status: 200 };
  const autorizacaoUrl = `/api/tiss/autorizacoes/${autorizacaoId}`;
  assert.equal((await consultar(autorizacaoUrl)).contagem.disponiveis, 10);
  await clicar('Ver detalhes', detalhes(agendamentoId));
  await clicar('Confirmar presença', `#appointment-details-${agendamentoId}`, { resposta: respostaStatus });
  const saldoAgendado = (await consultar(autorizacaoUrl)).contagem;
  assert.equal(saldoAgendado.disponiveis, 10, 'Agendamento e comparecimento administrativo preservam o saldo');
  assert.equal(saldoAgendado.realizadas, 0);
  t.diagnostic('8/12 · Agendamento por convênio vinculado a profissional, horário e autorização sem consumir saldo.');
  await captura('agenda-desktop');

  const listaAutorizacoes = await consultar(`/api/tiss/autorizacoes?pacienteId=${pacienteId}`);
  const vencida = listaAutorizacoes.itens.find(item => item.numeroGuia === 'GEAPEXPIRADA');
  assert.equal(vencida.vigenteNaData, false);
  const novaConsulta = { patientId: pacienteId, profissionalId, appointmentDate: horarioConcorrente };
  const rejeitada = await requisitar('/api/appointments/create', 'POST', {
    ...novaConsulta, convenio: { codigoCobertura: coberturaAtiva.codigo, codigoTuss, autorizacaoId: vencida.id }
  });
  assert.equal(rejeitada.status, 422, 'A API deve recusar a autorização vencida');
  const semContrato = await requisitar('/api/appointments/create', 'POST', {
    ...novaConsulta, convenio: { codigoCobertura: coberturaPendente.codigo, codigoTuss, solicitanteId: profissionalId }
  });
  assert.equal(semContrato.status, 404);
  assert.match(semContrato.corpo.error, /Publique um contrato com tarifas válidas/);

  const particularId = await mudar('Paciente', particular.toUpperCase(), true);
  const simultaneas = await requisicoes([pacienteId, particularId].map(patientId => ({
    caminho: '/api/appointments/create', metodo: 'POST', dados: { ...novaConsulta, patientId }
  })));
  assert.deepEqual(simultaneas.map(item => item.status).sort(), [201, 409], 'O mesmo horário aceita somente um agendamento');
  const conflitoId = simultaneas.find(item => item.status === 201).corpo.appointment._id;

  await abrir('/dashboard/clinic-schedule');
  await js(() => { window.alert = mensagem => { window.__ultimoAviso = mensagem; }; });
  await mudar('Visualizar Dia:', dia);
  await clicar('Ver detalhes', `button[aria-controls="appointment-details-${conflitoId}"]`);
  await clicar('Cancelar Agendamento', `#appointment-details-${conflitoId}`);
  await ver('Cancelado');
  await mudar('Paciente', particularId);
  await mudar('Profissional do atendimento', profissionalId);
  await mudar('Modalidade', 'particular');
  assert.equal(await js(() => [...document.querySelectorAll('label')]
    .some(el => el.getClientRects().length && el.firstChild?.textContent.trim() === 'Convênio e cobertura')), false);
  await mudar('Horário disponível', '10:00', true);
  await clicar('Confirmar Agendamento');
  const agendamentoParticular = await aguardar(async () => (await consultar(urlAgenda)).appointments.find(item =>
    item.patientId?._id === particularId && item.status !== 'cancelado' && item.appointmentDate === horarioConcorrente
  ), 'atendimento particular no horário liberado');
  assert.ok(!agendamentoParticular.convenio);
  assert.equal((await consultar(urlAgenda)).appointments.find(item => item._id === conflitoId).status, 'cancelado');
  t.diagnostic('Agenda · vencimento, conflito concorrente, cancelamento e reutilização do horário verificados.');

  await abrirFaturamentoPeloMenu(clicar);
  const filaSemExecucoes = await consultar('/api/tiss/autorizacoes?visao=faturamento&contexto=1');
  assert.deepEqual(filaSemExecucoes.itens, []);
  assert.equal(filaSemExecucoes.contexto.temAgendamentosConvenio, true);
  assert.equal(filaSemExecucoes.contexto.temExecucoesConvenio, false);
  await ver('Há agendamentos por convênio, mas nenhuma execução clínica confirmada.');
  assert.equal(await lerPagina(() => Boolean(document.querySelector(
    '#tiss-painel-fila [role="table"][aria-label="Atendimentos carregados"]'
  ))), false, 'A fila sem execuções não deve exibir uma tabela de atendimentos');
  await mudar('Convênio', operadora, true);
  await mudar('Profissional', profissionalId);
  await ver('Nenhum atendimento neste recorte');
  await clicar('Limpar filtros');

  await clicar('Sair');
  await aguardar(() => lerPagina(() => location.pathname === '/'), 'retorno à página inicial após sair');
  await entrar(contas.profissional);
  const perfilClinico = (await consultar('/api/users/me')).user;
  assert.equal(perfilClinico.cboTiss, '223605');
  assert.equal(perfilClinico.conselhoUf, 'PE');
  assert.equal(perfilClinico.conselhoProfissional, 'CREFITO');
  assert.equal(perfilClinico.numeroRegistroProfissional, '123456');
  const rbac = await requisitar('/api/tiss/contexto');
  assert.equal(rbac.status, 403);
  assert.equal(rbac.corpo.code, 'TISS_ACESSO_NEGADO');
  async function abrirAgendaPeloMenu() {
    await clicar('Agenda', 'a[href="/dashboard/clinic-schedule"]', { papelAlvo: 'link' });
    await mudar('Visualizar Dia:', dia);
  }
  await abrirAgendaPeloMenu();
  await clicar('Ver detalhes', detalhes(agendamentoId));
  const acoesConvenio = `#appointment-details-${agendamentoId}`;
  await clicar('Marcar como atendido', acoesConvenio, { resposta: respostaStatus });
  await ver('Sessões restantes: 9');
  await ver('Execução clínica confirmada');
  await clicar('Desfazer confirmação', acoesConvenio, { resposta: respostaStatus });
  await ver('Sessões restantes: 10');
  await clicar('Marcar como atendido', acoesConvenio, { resposta: respostaStatus });
  await ver('Sessões restantes: 9');
  await clicar('Ver detalhes', detalhes(agendamentoParticular._id));
  await clicar('Marcar como atendido', `#appointment-details-${agendamentoParticular._id}`, { resposta: respostaStatus });
  assert.equal((await requisitar(`/api/patients/${pacienteId}/get-evolutions`)).status, 404);
  await captura('agenda-realizacao');
  t.diagnostic('9/12 · Profissional sem RBAC financeiro confirmou, estornou e reconfirmou pela agenda. Nenhuma evolução foi criada.');

  await entrar(contas.admin);
  const fila = await aguardar(async () => {
    const resultado = await consultar('/api/tiss/autorizacoes?visao=faturamento');
    return resultado.itens.length > 0 && resultado;
  }, 'transferência automática sem a abertura da fila');
  assert.deepEqual(fila.itens.map(item => item.id), [autorizacaoId], 'A fila deve conter somente a guia do convênio realizado');
  assert.equal(fila.itens[0].sessoes.length, 1);
  assert.equal(fila.itens[0].sessoes[0].executanteId, profissionalId);
  const saldoRealizado = (await consultar(autorizacaoUrl)).contagem;
  assert.equal(saldoRealizado.disponiveis, 9);
  assert.equal(saldoRealizado.realizadas, 1);
  await abrirFaturamentoPeloMenu(clicar);
  await clicar('Configurações');
  await clicar('Modelos de faturamento');
  await conferirSeletores(painelModelos, padroes);
  await mudarModelo('Modelo para', vinculo.convenioId);
  await conferirSeletores(painelModelos, [['Regime do atendimento', '03']]);
  await mudarModelo('Regime do atendimento', '');
  await clicar('Credenciamentos dos executantes no convênio', painelModelos);
  await clicar('Adicionar credenciamento', painelModelos);
  await mudarModelo('Profissional executante', profissionalId);
  await mudarModelo('Código do profissional na operadora', '009876');
  await clicar('Salvar credenciamentos', painelModelos, {
    resposta: { metodo: 'PUT', caminho: /\/credenciamentos$/, status: 200 }
  });
  await ver('Credenciamentos salvos.');
  await mudarModelo('Identificação do executante em equipeSadt', 'codigo');
  await salvarModelo();
  await clicar('A faturar');
  await ver('Guia GEAP0001');
  assert.ok(fila.itens[0].sessoes[0].pendencias.includes('TISS_COMPROVACAO_NECESSARIA'));
  await aguardar(() => lerPagina(() => {
    const seletor = document.querySelector('input[aria-label="Selecionar autorização GEAP0001"]');
    return seletor?.closest('[role="row"]')?.querySelector('.tiss-bloqueio')?.textContent.includes('Com pendência');
  }), 'pendência na linha da autorização GEAP0001');
  await clicar('Conferir autorização GEAP0001');
  const formGuia = 'dialog:modal form:has(select)';
  await conferirSeletores(formGuia, padroes);
  await ver('Regime do atendimento · Ambulatorial · Modelo global');
  await mudar('Referência do comprovante', 'Comprovante sintético externo');
  await clicar('Registrar comprovante', undefined, {
    resposta: { metodo: 'POST', caminho: /\/comprovacao$/, status: 201 }
  });
  await fecharConferencia();
  t.diagnostic('10/12 · O faturamento recebe automaticamente a execução autorizada e preserva a particular fora da fila.');

  await clicar('Configurações');
  await clicar('Modelos de faturamento');
  await mudarModelo('Modelo para', vinculo.convenioId);
  await conferirSeletores(painelModelos, [['Identificação do executante em equipeSadt', 'codigo']]);
  await mudarModelo('Regime do atendimento', '01');
  await salvarModelo();
  await clicar('A faturar');
  await ver('Guia GEAP0001');
  await mudar('Paciente ou guia', particular);
  await ver('Nenhum atendimento neste recorte');
  await mudar('Paciente ou guia', paciente);
  await ver('Guia GEAP0001');
  await mudar('Paciente ou guia', 'GEAP0001');
  await mudar('Competência', dia.slice(0, 7));
  await mudar('Convênio', operadora, true);
  await mudar('Profissional', profissionalId);
  await clicar('Selecionar autorização GEAP0001');
  await ver('1 autorização · 1 sessão');
  assert.equal(await lerPagina(() => [...document.querySelectorAll('button')].some(botao =>
    botao.textContent.trim() === 'Dados em comum')), false);
  await clicar('Limpar');
  await clicar('Selecionar elegíveis');
  await clicar('Revisar lote');
  await ver('Conferência por autorização');
  await ver('Tipo de atendimento · Outras terapias · Modelo global');
  await ver('Regime do atendimento · Ambulatorial · Modelo do convênio');
  assert.equal(await js(() => [...document.querySelectorAll('button')].some(el =>
    el.getClientRects().length && el.innerText.trim() === 'Confirmar fechamento')), false);
  await clicar('Corrigir');
  await conferirSeletores(formGuia, padroes);
  await clicar('Ver autorização e solicitante');
  await clicar('Editar autorização');
  await ver('CBO atual · 225125 · Médico clínico');
  await mudar('Sessões autorizadas · TUSS ' + codigoTuss, '11');
  await mudar('Buscar CBO por nome ou código', '225142');
  await clicar('Buscar CBO');
  await mudar('Ocupação TUSS', '225142');
  await ver('CBO selecionado para salvar · 225142 · Médico da estratégia de saúde da família');
  await clicar('Informações do documento de solicitação');
  const formularioRevisao = 'dialog:modal form:has(textarea[name="indicacaoClinica"])';
  const indicacaoDoPedido = 'Fisioterapia sintética';
  await mudar('Indicação clínica conforme a solicitação', indicacaoDoPedido, false, formularioRevisao);
  await clicar('Salvar revisão da autorização', undefined, {
    resposta: { metodo: 'PATCH', caminho: /^\/api\/tiss\/autorizacoes\/[^/]+$/, status: 200 }
  });
  await ver('Autorização revisada e pendências revalidadas.');
  await fecharConferencia();
  await ver('1 autorização · 1 sessão');
  await clicar('Revisar lote');
  await ver('Guias conferidas');
  await ver('125,50');

  const selecao = [{ autorizacaoId, sessoesIds: [fila.itens[0].sessoes[0].id], dados: {} }];
  const previa = await requisitar('/api/tiss/lotes/previsao', 'POST', { selecao });
  assert.equal(previa.status, 200);
  assert.ok(previa.corpo.data.valida);
  assert.ok(previa.corpo.data.previewToken);
  assert.equal(previa.corpo.data.dadosDasAutorizacoes.find(item => item.autorizacaoId === autorizacaoId)?.campos.indicacaoClinica,
    indicacaoDoPedido, 'A prévia deve recuperar a indicação registrada na autorização');
  const padroesAplicados = previa.corpo.data.modelosAplicados[0].campos;
  for (const [campo, valor] of Object.entries({ tipoAtendimento: '03', caraterAtendimento: '1', regimeAtendimento: '01', seriado: true })) {
    assert.deepEqual(padroesAplicados[campo], { valor, origem: campo === 'regimeAtendimento' ? 'convenio' : 'global' });
  }
  await clicar('Confirmar fechamento', 'dialog.tiss-drawer:modal', {
    resposta: { metodo: 'POST', caminho: /^\/api\/tiss\/lotes$/, status: 201 }
  });
  await ver('Lotes arquivados');
  const repeticao = await requisitar('/api/tiss/lotes', 'POST', {
    selecao, previewToken: previa.corpo.data.previewToken, requestId: randomUUID()
  });
  assert.equal(repeticao.status, 409, 'O motor deve recusar uma segunda emissão para a mesma sessão');
  const historico = await consultar('/api/tiss/lotes');
  assert.equal(historico.itens.length, 1);
  const [emissao] = historico.itens;
  assert.equal(emissao.lotes.length, 1);
  const [lote] = emissao.lotes;
  assert.equal(lote.valorCentavos, 12_550);
  assert.equal(lote.quantidadeGuias, 1);
  assert.equal((await consultar(autorizacaoUrl)).contagem.faturadas, 1);
  t.diagnostic('11/12 · Pendências bloqueiam fechamento, conferência libera um lote e a API recusa a cobrança duplicada.');

  await clicar('Ver histórico');
  await ver(`Lote ${lote.numero}`);
  const bytesXml = await navegador.baixarXml(`Baixar XML do lote ${lote.numero}`);
  const xml = bytesXml.toString('latin1');
  assert.match(xml, /guiaSP-SADT/);
  assert.match(xml, /000012345/);
  assert.match(xml, /<ans:senha>000123</);
  assert.ok(xml.includes('<ans:dataValidadeSenha>' + dia + '</ans:dataValidadeSenha>'));
  assert.ok(xml.includes('<ans:guiaPrincipal>00123456</ans:guiaPrincipal></ans:cabecalhoGuia>'));
  assert.match(xml, /<ans:tipoIdent>03</);
  assert.match(xml, /09:30:00/);
  assert.match(xml, /<ans:contratadoSolicitante><ans:codigoPrestadorNaOperadora>010198</);
  assert.match(xml, /<ans:nomeProfissional>Profissional Externo E2E</);
  assert.match(xml, /<ans:CBOS>225142</);
  assert.match(xml, /<ans:indicacaoClinica>Fisioterapia sint/);
  const equipes = [...xml.matchAll(/<ans:equipeSadt>(.*?)<\/ans:equipeSadt>/gs)];
  assert.equal(equipes.length, 1);
  const bloco = equipes[0][1];
  assert.ok(bloco.includes('<ans:nomeProf>' + profissional + '</ans:nomeProf>'));
  assert.match(bloco, /<ans:codigoPrestadorNaOperadora>009876</);
  assert.match(bloco, /<ans:numeroConselhoProfissional>123456</);
  assert.match(bloco, /<ans:conselho>05</);
  assert.match(bloco, /<ans:UF>26</);
  assert.match(bloco, /<ans:CBOS>223605</);
  assert.doesNotMatch(xml, /<ans:(grauPart|viaAcesso|tecnicaUtilizada|outrasDespesas)>/);
  assert.match(xml, /<ans:valorProcedimentos>125\.50<.*<ans:valorTotalGeral>125\.50</s);
  assert.match(xml, /<ans:caraterAtendimento>1</);
  assert.match(xml, /<ans:tipoAtendimento>03<\/ans:tipoAtendimento>/);
  assert.match(xml, /<ans:regimeAtendimento>01<\/ans:regimeAtendimento>/);
  assert.match(xml, /<ans:contratadoExecutante><ans:codigoPrestadorNaOperadora>010101</);
  assert.equal(createHash('sha256').update(bytesXml).digest('hex'), lote.arquivoSha256);
  const { validarXmls } = require('../src/modules/tiss/tiss.xsd.js');
  await validarXmls(lote.comunicacao, [bytesXml], xsd);
  t.diagnostic('12/12 · Download pelo histórico, hash do arquivo e validação pelo XSD oficial.');
  await captura('xml-desktop');

  await clicar('Configurações');
  await clicar('Contratos e tarifas');
  await clicar('Abrir contrato');
  await clicar('Criar revisão');
  await mudar('Código do prestador na operadora', '010102');
  await publicarRevisao({ mensagem: 'Esta vigência alcança faturamentos já registrados.', status: 409 });
  assert.ok(await js(() => {
    const form = document.querySelector('form.tiss-editar-contrato');
    return form?.querySelector('.tiss-acao-final [role="alert"]') &&
      form?.querySelector('input[name="codigoPrestador"]')?.value === '010102' &&
      form?.querySelector('[data-campo-formulario="inicio"]')?.getAttribute('aria-invalid') === 'true';
  }), 'Conflito de vigência deve preservar os campos e apontar a correção.');
  assert.equal((await consultar(contratoUrl)).versao, 3);
  assert.equal((await consultar('/api/tiss/lotes')).itens[0].lotes[0].arquivoSha256, lote.arquivoSha256);
  await captura('revisao-bloqueada');

  const medirEmIframe = executor === 'safari';
  async function medirFila(largura, altura) {
    const medidas = await aguardar(() => lerPagina(iframe => {
      const view = iframe ? document.querySelector('iframe')?.contentWindow : window;
      const raiz = view?.document.querySelector('.tiss-app');
      if (!raiz?.textContent.includes('A faturar')) return null;
      return { largura: view.innerWidth, altura: view.innerHeight, conteudo: raiz.scrollWidth, painel: raiz.clientWidth };
    }, medirEmIframe), `layout ${largura}x${altura}`);
    assert.deepEqual([medidas.largura, medidas.altura], [largura, altura]);
    assert.ok(medidas.conteudo <= medidas.painel + 1, 'Overflow horizontal no painel TISS');
  }

  async function medirConfiguracoes(largura, altura) {
    const cabem = await aguardar(() => lerPagina(iframe => {
      const doc = iframe ? document.querySelector('iframe')?.contentDocument : document;
      const trilha = doc?.querySelector('.tiss-trilha-config');
      if (trilha?.querySelectorAll('button').length !== 4) return null;
      return { largura: trilha.clientWidth, conteudo: trilha.scrollWidth };
    }, medirEmIframe), `configuracoes ${largura}x${altura}`);
    assert.ok(cabem.conteudo <= cabem.largura + 1, 'Overflow horizontal nos grupos de configuração');
  }

  if (medirEmIframe) {
    for (const [largura, altura] of [[1440, 900], [768, 1024], [390, 844]]) {
      await abrir('/dashboard/faturamento-tiss');
      await ver('A faturar');
      await js((w, h) => {
        const frame = document.createElement('iframe');
        frame.title = 'Viewport de teste do Dashboard';
        frame.src = '/dashboard/faturamento-tiss';
        Object.assign(frame.style, { display: 'block', width: w + 'px', height: h + 'px', border: '0' });
        document.body.style.margin = '0';
        document.body.replaceChildren(frame);
      }, largura, altura);
      await medirFila(largura, altura);
      await captura(`tiss-${largura}x${altura}`);
      await navegador.clicarConfiguracoesNoIframe();
      await medirConfiguracoes(largura, altura);
      await captura(`configuracoes-${largura}x${altura}`);
    }
  } else {
    const { medirViewportsChromium } = require('./fixtures/playwrightTiss.cjs');
    await fecharConferencia();
    await medirViewportsChromium({ navegador, clicar, captura, medirFila, medirConfiguracoes });
  }

  await abrirAgendaPeloMenu();
  await clicar('Ver detalhes', detalhes(agendamentoId));
  await clicar('Desfazer confirmação', acoesConvenio, { resposta: { ...respostaStatus, status: 409 } });
  await ver('Uma confirmação faturada ou já estornada não pode ser corrigida pela agenda.');
  await entrar(contas.profissional);
  await abrirAgendaPeloMenu();
  await clicar('Abrir prontuário', prontuario(agendamentoId), { papelAlvo: 'link' });
  await ver('A execução deste atendimento já foi confirmada.');
  await mudar('Diagnóstico', 'Cenário sintético de fisioterapia');
  await mudar('Evolução', 'Registro clínico posterior à confirmação na agenda.');
  await clicar('Salvar Evolução', undefined, {
    resposta: { metodo: 'POST', caminho: /^\/api\/patients\/create-evolution$/, status: 201 }
  });
  await js(() => { window.print = () => {}; });
  await clicar('Enviar Doc. Assinado');
  await assinar(navegador);
  await ver('Assinaturas registradas');
  await ver('Restantes: 10');
  await ver('Faturadas: 1');
  t.diagnostic('Agenda · Estorno bloqueado após emissão e assinatura posterior sem consumir outra sessão.');

  await entrar(contas.outraClinica);
  const contextoIsolado = await consultar('/api/tiss/contexto');
  assert.notEqual(contextoIsolado.clinicaId, contexto.clinicaId);
  assert.deepEqual(contextoIsolado.capacidades.sort(), contexto.capacidades.sort());
  assert.deepEqual(await consultar('/api/tiss/modelos-faturamento'), {});
  assert.deepEqual((await consultar('/api/convenios/list')).convenios, []);
  assert.deepEqual((await consultar('/api/tiss/convenios/vinculos')).itens, []);
  assert.deepEqual((await consultar('/api/tiss/autorizacoes/solicitantes-externos')).itens, []);
  await verificarListasIsoladas({
    clicar, ver,
    verificarRota: caminho => aguardar(() => lerPagina(destino => location.pathname === destino, caminho),
      `navegação do Dashboard para ${caminho}`)
  });
  const filaIsolada = await consultar('/api/tiss/autorizacoes?visao=faturamento&contexto=1');
  assert.deepEqual(filaIsolada.itens, []);
  assert.deepEqual(filaIsolada.contexto.operadoras, []);
  assert.ok(!filaIsolada.contexto.profissionais.some(([id]) => id === profissionalId));
  const inacessiveis = await requisicoes([
    { caminho: autorizacaoUrl },
    { caminho: contratoUrl },
    { caminho: `/api/tiss/lotes/${emissao.id}/${lote.numero}/arquivo` },
    { caminho: `/api/appointments/${agendamentoId}/status`, metodo: 'PATCH', dados: { status: 'cancelado' } },
    { caminho: `/api/appointments/${agendamentoId}/status`, metodo: 'PATCH', dados: { status: 'atendido' } },
    { caminho: '/api/tiss/modelos-faturamento', metodo: 'PATCH', dados: { convenioId: vinculo.convenioId, valores: {} } }
  ]);
  assert.deepEqual(inacessiveis.map(item => item.status), [404, 404, 404, 404, 404, 404]);
  t.diagnostic('Segurança · A segunda clínica tem as mesmas permissões e permanece isolada nos cadastros, agenda e XML.');
}

const executor = process.env.TISS_UI_E2E_BROWSER ?? 'chromium';
const executarE2e = process.env.TISS_UI_E2E === '1';

test(`MED1 completo em ${executor} e MongoDB replica set, do cadastro ao XML SP/SADT`, {
  skip: !executarE2e && 'Opt-in com TISS_UI_E2E=1 (Chromium) ou TISS_UI_E2E_BROWSER=safari para Safari.',
  timeout: 300_000
}, async t => {
  assert.ok(['chromium', 'safari'].includes(executor), 'Informe chromium ou safari em TISS_UI_E2E_BROWSER.');
  let ambiente;
  try {
    ambiente = await iniciarAmbiente(t, executor);
    await executarJornada(t, ambiente);
    const consumo = await lerConsumoLimite(ambiente.arquivoConsumo);
    t.diagnostic(`Rate limit geral · ${consumo.usadas}/${consumo.limite} usadas, ${consumo.restantes} disponíveis.`);
    const delta = consumo.usadas - 436;
    t.diagnostic(`Comparação com a última execução aprovada (436 usadas, 64 livres) · variação ${delta >= 0 ? '+' : ''}${delta}.`);
    t.diagnostic(`Consumo por endpoint · ${JSON.stringify(consumo.porEndpoint)}`);
    assert.deepEqual(consumo.chaves, ['127.0.0.1']);
    assert.equal(consumo.janelas, 1);
    assert.equal(consumo.registros, consumo.usadas);
    assert.equal(consumo.bloqueadas, 0);
    assert.ok(consumo.restantes >= 50, 'A jornada deve terminar com pelo menos 50 requisições disponíveis no limite geral.');
  } catch (erro) {
    await capturarFalha(t, ambiente ?? { executor }, erro).catch(falha => {
      t.diagnostic(`Não foi possível gravar as evidências da falha E2E. ${falha.message}`);
    });
    throw erro;
  }
});
