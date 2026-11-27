const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createDecipheriv, createHmac } = require('node:crypto');
const { IncomingMessage, ServerResponse } = require('node:http');
const { Duplex } = require('node:stream');
const express = require('express');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');

const createTissRoutes = require('../src/modules/tiss/tiss.routes.js');
const { AutorizacaoTiss } = require('../src/modules/tiss/tiss.autorizacao.model.js');
const {
  ConcessaoTiss, ConvenioOperadora, OperadoraTiss, EntidadeFaturadoraTiss, UnidadeExecutanteTiss,
  ContratoTissVersao, CoberturaPacienteTiss, CatalogoTussTiss, TermoTussTiss
} = require('../src/modules/tiss/tiss.models.js');
const { generateCsrfToken } = require('../src/middlewares/csrf.js');
const User = require('../src/modules/users/user.model.js');
const Subscription = require('../src/modules/billing/subscription.model.js');
const Convenio = require('../src/modules/convenios/convenio.model.js');
const Patient = require('../src/modules/patients/patient.model.js');

const CLINICA_A = '000000000000000000000001';
const CLINICA_B = '000000000000000000000002';
const ATOR = '000000000000000000000003';
const CONVENIO_A = '000000000000000000000004';
const CONVENIO_B = '000000000000000000000005';
const OPERADORA = '000000000000000000000006';
const VINCULO = '000000000000000000000007';
const REQUEST_ID = '00000000-0000-4000-8000-000000000001';
const ORIGIN = 'https://med1-fixture.invalid';

process.env.JWT_SECRET = 'med1-tiss-test-fixture';
process.env.CSRF_SECRET = 'med1-tiss-csrf-test-fixture';
process.env.FRONTEND_URL = ORIGIN;
delete process.env.TISS_ENABLED;

const payload = { convenioId: CONVENIO_A, operadoraId: OPERADORA, requestId: REQUEST_ID };
const vinculoPath = '/api/tiss/convenios/' + CONVENIO_A + '/vinculo';
const createPath = '/api/tiss/convenios/vinculos';

function makeApp(enabled = true) {
  const app = express();
  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/tiss', enabled ? createTissRoutes({ enabled: () => true }) : createTissRoutes());
  app.use((req, res) => res.status(404).json({ code: 'ROTA_NAO_ENCONTRADA' }));
  return app;
}

function session({ csrf = true, tokenVersion = 1 } = {}) {
  const access = jwt.sign({ userId: ATOR, tokenVersion }, process.env.JWT_SECRET, { expiresIn: 60 });
  const refreshToken = 'med1-refresh-fixture';
  let cookie = 'accessToken=' + access + '; refreshToken=' + refreshToken;
  let csrfToken;
  if (csrf) {
    csrfToken = generateCsrfToken({ cookies: { refreshToken } }, {
      cookie: (name, value) => { cookie += '; ' + name + '=' + encodeURIComponent(value); }
    });
  }
  return csrfToken ? { cookie, 'x-csrf-token': csrfToken } : { cookie };
}

// Run the actual Express router and HTTP parser in process without a listening socket.
function request(app, url, { method = 'GET', headers = session(), body } = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const socket = new Duplex({
      read() {},
      write(chunk, encoding, callback) {
        chunks.push(Buffer.from(chunk));
        callback();
      }
    });
    const req = new IncomingMessage(socket);
    req.url = url;
    req.method = method;
    req.httpVersionMajor = 1;
    req.httpVersionMinor = 1;
    req.httpVersion = '1.1';
    req.headers = { ...headers };
    if (body !== undefined) {
      const data = Buffer.from(JSON.stringify(body));
      req.headers['content-type'] = 'application/json';
      req.headers['content-length'] = String(data.length);
      req.push(data);
    }
    req.once('end', () => { req.complete = true; });
    req.push(null);
    const res = new ServerResponse(req);
    res.assignSocket(socket);
    res.once('error', reject);
    res.once('finish', () => {
      try {
        const raw = Buffer.concat(chunks).toString();
        const body = raw.slice(raw.indexOf('\r\n\r\n') + 4);
        resolve({ status: res.statusCode, headers: res.getHeaders(), body: JSON.parse(body) });
      } catch (err) {
        reject(err);
      }
    });
    app.handle(req, res);
  });
}

function query(value) {
  return { select() { return this; }, sort() { return this; }, limit() { return this; }, read() { return this; }, lean: async () => value };
}

function setup(t, {
  clinicaId = CLINICA_A,
  capacidades = ['tiss.read', 'tiss.config.manage'],
  assinatura = true,
  ativo = true,
  indices,
  indicesCatalogo,
  concessoes,
  sincronizarRepeticoes = false
} = {}) {
  const links = [];
  const auth = t.mock.method(User, 'findById', () => ({
    select: async () => ({ _id: ATOR, clinicaId, isActive: ativo, tokenVersion: 1, role: 'administrador' })
  }));
  const subscription = t.mock.method(Subscription, 'findOne', async () => assinatura ? { status: 'active' } : null);
  const grants = t.mock.method(ConcessaoTiss, 'find', () =>
    query(concessoes ?? (capacidades ? [{ capacidades, revogadoEm: null }] : [])));
  const operator = { _id: OPERADORA, registroAns: '001234', nome: 'Operadora Sintética' };
  const catalog = t.mock.method(OperadoraTiss, 'find', () => query([operator]));
  t.mock.method(OperadoraTiss, 'listIndexes', async () => indicesCatalogo ?? [{ key: { registroAns: 1 }, unique: true }]);
  t.mock.method(OperadoraTiss, 'findOne', filter => query(filter._id === OPERADORA && filter.ativa ? operator : null));
  const convenio = t.mock.method(Convenio, 'findOne', filter =>
    query(filter.clinicaId === CLINICA_A && filter._id === CONVENIO_A && filter.ativo ? { _id: CONVENIO_A } : null));
  let liberarLeituras;
  const leiturasProntas = new Promise(resolve => { liberarLeituras = resolve; });
  let leiturasSimultaneas = 0;
  const lookup = t.mock.method(ConvenioOperadora, 'findOne', filter => {
    const link = links.find(item => Object.entries(filter).every(([key, value]) => item[key] === value));
    if (sincronizarRepeticoes && filter.requestId === REQUEST_ID && leiturasSimultaneas < 2) {
      leiturasSimultaneas += 1;
      if (leiturasSimultaneas === 2) liberarLeituras();
      return query(leiturasProntas.then(() => link));
    }
    return query(link);
  });
  t.mock.method(ConvenioOperadora, 'listIndexes', async () => indices ?? [
    { key: { clinicaId: 1, convenioId: 1 }, unique: true },
    { key: { clinicaId: 1, criadoPor: 1, requestId: 1 }, unique: true }
  ]);
  const create = t.mock.method(ConvenioOperadora, 'create', async desired => {
    if (links.some(link => link.clinicaId === desired.clinicaId && (link.convenioId === desired.convenioId ||
      (link.criadoPor === desired.criadoPor && link.requestId === desired.requestId)))) {
      throw Object.assign(new Error('chave duplicada simulada'), { code: 11000 });
    }
    const link = { ...desired, _id: VINCULO, createdAt: new Date('2026-11-27T12:00:00Z') };
    links.push(link);
    return link;
  });
  return { auth, subscription, grants, catalog, convenio, lookup, create, links };
}

function post(app, body = payload, headers = { ...session(), origin: ORIGIN }) {
  return request(app, createPath, { method: 'POST', body, headers });
}

test('a fundação desativada responde 404 sem consultar autenticação', { timeout: 4000 }, async t => {
  const { auth } = setup(t);
  const response = await request(makeApp(false), '/api/tiss/contexto');
  assert.equal(response.status, 404);
  assert.equal(response.body.code, 'TISS_DESABILITADO');
  assert.equal(auth.mock.callCount(), 0);
});

test('contexto exige sessão ativa e o escopo de clínica vindo do servidor', { timeout: 4000 }, async t => {
  const { subscription, grants } = setup(t);
  const app = makeApp();
  assert.equal((await request(app, '/api/tiss/contexto', { headers: {} })).status, 401);
  assert.equal((await request(app, '/api/tiss/contexto', { headers: session({ tokenVersion: 0 }) })).status, 401);
  const response = await request(app, '/api/tiss/contexto');
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.data, { clinicaId: CLINICA_A, etapa: 'fundacao', capacidades: ['tiss.read', 'tiss.config.manage'] });
  assert.equal(response.headers['cache-control'], 'private, no-store');
  assert.equal(subscription.mock.calls[0].arguments[0].ownerId, CLINICA_A);
  assert.deepEqual(grants.mock.calls[0].arguments[0], { clinicaId: CLINICA_A, usuarioId: ATOR });
});

test('sessão sem clínica é recusada antes de verificar assinatura ou concessão', { timeout: 4000 }, async t => {
  const { subscription, grants } = setup(t, { clinicaId: null });
  const response = await request(makeApp(), '/api/tiss/contexto');
  assert.equal(response.status, 403);
  assert.equal(response.body.code, 'TISS_CLINICA_NECESSARIA');
  assert.equal(subscription.mock.callCount(), 0);
  assert.equal(grants.mock.callCount(), 0);
});

test('sem concessão, o papel administrativo preexistente não abre o TISS', { timeout: 4000 }, async t => {
  setup(t, { capacidades: null });
  const response = await request(makeApp(), '/api/tiss/operadoras');
  assert.equal(response.status, 403);
  assert.equal(response.body.code, 'TISS_ACESSO_NEGADO');
});

test('concessão inválida falha fechada', { timeout: 4000 }, async t => {
  setup(t, { capacidades: 'tiss.read tiss.config.manage' });
  const response = await request(makeApp(), '/api/tiss/contexto');
  assert.equal(response.status, 403);
  assert.equal(response.body.code, 'TISS_ACESSO_NEGADO');
});

test('concessão revogada ou lista ambígua de concessões falham fechadas', { timeout: 4000 }, async t => {
  const ativa = { capacidades: ['tiss.read'], revogadoEm: null };
  const revogada = { ...ativa, revogadoEm: new Date('2026-11-27T13:00:00Z') };
  const { grants } = setup(t, { concessoes: [revogada, ativa] });
  const app = makeApp();
  assert.equal((await request(app, '/api/tiss/contexto')).status, 403);
  grants.mock.mockImplementation(() => query([revogada]));
  assert.equal((await request(app, '/api/tiss/contexto')).status, 403);
});

test('configuração requer a capacidade de leitura da clínica', { timeout: 4000 }, async t => {
  const { create } = setup(t, { capacidades: ['tiss.config.manage'] });
  assert.equal((await post(makeApp())).status, 403);
  assert.equal(create.mock.callCount(), 0);
});

test('a fundação preserva o contrato de assinatura do MED1', { timeout: 4000 }, async t => {
  setup(t, { assinatura: false });
  const response = await request(makeApp(), '/api/tiss/contexto');
  assert.equal(response.status, 403);
  assert.equal(response.body.code, 'SUBSCRIPTION_REQUIRED');
});

test('catálogo tem limite e cursor textual, com DTO explícito e apenas operadoras ativas', { timeout: 4000 }, async t => {
  const { catalog } = setup(t, { capacidades: ['tiss.read'] });
  const app = makeApp();
  const denied = await request(app, '/api/tiss/operadoras?limite=51');
  assert.equal(denied.status, 400);
  assert.equal(catalog.mock.callCount(), 0);
  const segunda = { _id: '000000000000000000000008', registroAns: '001235', nome: 'Outra Operadora Sintética' };
  const primeira = { _id: OPERADORA, registroAns: '001234', nome: 'Operadora Sintética' };
  const sort = t.mock.fn(function () { return this; });
  const limit = t.mock.fn(function () { return this; });
  catalog.mock.mockImplementation(filter => ({
    ...query([primeira, segunda].filter(item => item.registroAns > filter.registroAns.$gt)), sort, limit
  }));

  const listed = await request(app, '/api/tiss/operadoras?limite=1&cursor=000001');
  assert.equal(listed.status, 200);
  assert.deepEqual(catalog.mock.calls[0].arguments[0], { ativa: true, registroAns: { $gt: '000001' } });
  assert.deepEqual(listed.body.data, {
    itens: [{ id: OPERADORA, registroAns: '001234', nome: 'Operadora Sintética' }], proximoCursor: '001234'
  });
  const nextPage = await request(app, '/api/tiss/operadoras?limite=1&cursor=001234');
  assert.deepEqual(nextPage.body.data, {
    itens: [{ id: segunda._id, registroAns: '001235', nome: 'Outra Operadora Sintética' }], proximoCursor: null
  });
  assert.deepEqual(sort.mock.calls.map(call => call.arguments), [[{ registroAns: 1 }], [{ registroAns: 1 }]]);
  assert.deepEqual(limit.mock.calls.map(call => call.arguments), [[2], [2]]);
});

test('o catálogo exige unicidade de registro ANS antes de listar ou vincular', { timeout: 4000 }, async t => {
  const { catalog, create } = setup(t, { indicesCatalogo: [] });
  const app = makeApp();
  assert.equal((await request(app, '/api/tiss/operadoras')).status, 503);
  assert.equal((await post(app)).status, 503);
  assert.equal(catalog.mock.callCount(), 0);
  assert.equal(create.mock.callCount(), 0);
});

test('capacidade de leitura não autoriza vínculo', { timeout: 4000 }, async t => {
  const { create } = setup(t, { capacidades: ['tiss.read'] });
  const response = await post(makeApp());
  assert.equal(response.status, 403);
  assert.equal(response.body.code, 'TISS_ACESSO_NEGADO');
  assert.equal(create.mock.callCount(), 0);
});

test('mutações exigem Origin e duplo token CSRF e rejeitam clínica injetada no corpo', { timeout: 4000 }, async t => {
  const { create } = setup(t);
  const app = makeApp();
  assert.equal((await post(app, payload, { ...session(), origin: 'https://outro-fixture.invalid' })).status, 403);
  const noCsrf = await post(app, payload, { ...session({ csrf: false }), origin: ORIGIN });
  assert.equal(noCsrf.status, 403);
  assert.equal(noCsrf.body.message, 'Requisição CSRF inválida.');
  assert.equal((await post(app, { ...payload, clinicaId: CLINICA_B })).status, 400);
  assert.equal(create.mock.callCount(), 0);
});

test('convênio fora da clínica devolve 404 e o índice de vínculo é sempre filtrado por clínica', { timeout: 4000 }, async t => {
  const { convenio, lookup, links } = setup(t);
  links.push({ clinicaId: CLINICA_B, convenioId: CONVENIO_A, operadoraId: OPERADORA });
  const app = makeApp();
  assert.equal((await post(app, { ...payload, convenioId: CONVENIO_B })).status, 404);
  assert.deepEqual(convenio.mock.calls[0].arguments[0], { clinicaId: CLINICA_A, _id: CONVENIO_B, ativo: true });
  assert.equal((await request(app, vinculoPath)).status, 404);
  assert.deepEqual(lookup.mock.calls.at(-1).arguments[0], { clinicaId: CLINICA_A, convenioId: CONVENIO_A });
});

test('vínculo persiste autoria uma vez sob repetição concorrente e rejeita intenção divergente', { timeout: 4000 }, async t => {
  const { links, create } = setup(t, { sincronizarRepeticoes: true });
  const app = makeApp();
  const [first, second] = await Promise.all([post(app), post(app)]);
  assert.deepEqual([first.status, second.status].sort(), [200, 201]);
  assert.deepEqual(first.body.data, second.body.data);
  assert.equal((first.status === 201 ? first : second).headers.location, vinculoPath);
  assert.deepEqual(links[0], { ...payload, clinicaId: CLINICA_A, criadoPor: ATOR, _id: VINCULO,
    createdAt: new Date('2026-11-27T12:00:00Z') });
  assert.equal(links.length, 1);
  assert.equal(create.mock.callCount(), 2);
  assert.deepEqual((await request(app, vinculoPath)).body.data, first.body.data);
  assert.equal((await post(app, { ...payload, convenioId: CONVENIO_B })).body.code, 'TISS_SOLICITACAO_DIVERGENTE');
  assert.equal((await post(app, { ...payload, requestId: '00000000-0000-4000-8000-000000000002' })).body.code, 'TISS_CONVENIO_JA_VINCULADO');
  assert.equal(Object.hasOwn(first.body.data, 'criadoPor'), false);
});

test('escrita falha fechada quando um índice exigido é parcial', { timeout: 4000 }, async t => {
  const { create } = setup(t, { indices: [
    { key: { clinicaId: 1, convenioId: 1 }, unique: true, partialFilterExpression: { ativo: true } },
    { key: { clinicaId: 1, criadoPor: 1, requestId: 1 }, unique: true }
  ] });
  const response = await post(makeApp());
  assert.equal(response.status, 503);
  assert.equal(response.body.code, 'TISS_INDICES_INDISPONIVEIS');
  assert.equal(create.mock.callCount(), 0);
});

const FATURADORA = '000000000000000000000011';
const UNIDADE = '000000000000000000000012';
const PACIENTE = '000000000000000000000013';
const FATURADORA_EXTERNA = '000000000000000000000014';
const FATURADORAS = '/api/tiss/entidades-faturadoras';
const UNIDADES = '/api/tiss/unidades-executantes';
const CONTRATOS = '/api/tiss/contratos';
const COBERTURAS = '/api/tiss/pacientes/' + PACIENTE + '/coberturas';
const CODIGO_TUSS = '00123456';
const EDICAO_TUSS = '202609';

const solicitacao = numero => '00000000-0000-4000-8000-' + String(numero).padStart(12, '0');
const propriedade = (obj, path) => path.split('.').reduce((value, key) => value?.[key], obj);

function atende(doc, filtro) {
  return Object.entries(filtro).every(([key, esperado]) => {
    if (key === '$or') return esperado.some(subfiltro => atende(doc, subfiltro));
    const atual = propriedade(doc, key);
    if (esperado === null) return atual == null;
    if (typeof esperado !== 'object') return Array.isArray(atual) ? atual.includes(esperado) : atual === esperado;
    if ('$nin' in esperado) return atual.every(valor => !esperado.$nin.includes(valor));
    if ('$lte' in esperado) return atual <= esperado.$lte;
    if ('$gte' in esperado) return atual >= esperado.$gte;
    if ('$gt' in esperado) return atual > esperado.$gt;
    return esperado.$in.includes(atual);
  });
}

function chavesIguais(a, b, key) {
  return Object.keys(key).every(campo => {
    const valor = propriedade(a, campo);
    const outro = propriedade(b, campo);
    return Array.isArray(valor) ? valor.some(item => outro?.includes(item)) : valor === outro;
  });
}

// The opt-in Mongo test exercises the persisted indexes independently of these query doubles.
function persistenciaConfiguracao(t, model, docs = [], defaults = {}) {
  const indices = model.schema.indexes().map(([key, options]) => ({ key, ...options }));
  function buscar(filtro, unico) {
    const resultado = docs.filter(doc => atende(doc, filtro));
    let limite;
    let selecao = '';
    return {
      limit(n) { limite = n; return this; },
      select(campos) { selecao = campos; return this; },
      schemaLevelProjections() { return this; },
      read() { return this; },
      sort(campos) {
        resultado.sort((a, b) => {
          for (const [campo, sentido] of Object.entries(campos)) {
            const esquerda = propriedade(a, campo);
            const direita = propriedade(b, campo);
            if (esquerda !== direita) return (esquerda > direita ? 1 : -1) * sentido;
          }
          return 0;
        });
        return this;
      },
      async lean() {
        const projetado = resultado.slice(0, limite).map(doc => {
          const copia = { ...doc };
          for (const campo of ['auditoria', 'documento', 'carteira', 'senhaCifrada', 'eventos', 'chavesUnicas']) {
            if (!selecao.includes('+' + campo) && !selecao.includes(campo + '.')) delete copia[campo];
          }
          return copia;
        });
        return unico ? projetado[0] : projetado;
      }
    };
  }
  t.mock.method(model, 'listIndexes', async () => indices);
  t.mock.method(model, 'find', filtro => buscar(filtro, false));
  t.mock.method(model, 'findOne', filtro => buscar(filtro, true));
  t.mock.method(model, 'create', async dados => {
    await new model(dados).validate();
    const chaves = indices.filter(indice => indice.unique && Object.keys(indice.key).every(campo => propriedade(dados, campo) !== undefined));
    if (docs.some(doc => chaves.some(({ key }) => chavesIguais(doc, dados, key)))) {
      throw Object.assign(new Error('chave duplicada simulada'), { code: 11000 });
    }
    const doc = { ...structuredClone(defaults), ...dados, _id: String(docs.length + 100).padStart(24, '0'), createdAt: '2026-11-27T12:00:00.000Z' };
    docs.push(doc);
    return doc;
  });
  return docs;
}

function prepararConfiguracao(t, options) {
  setup(t, options);
  const entidades = persistenciaConfiguracao(t, EntidadeFaturadoraTiss, [
    { clinicaId: CLINICA_A, _id: FATURADORA, codigo: 'FAT-01', nome: 'Faturadora de teste' },
    { clinicaId: CLINICA_B, _id: FATURADORA_EXTERNA, codigo: 'FAT-02', nome: 'Faturadora externa' }
  ]);
  persistenciaConfiguracao(t, UnidadeExecutanteTiss, [
    { clinicaId: CLINICA_A, _id: UNIDADE, codigo: 'UNI-01', nome: 'Unidade de teste' }
  ]);
  const contratos = persistenciaConfiguracao(t, ContratoTissVersao);
  const coberturas = persistenciaConfiguracao(t, CoberturaPacienteTiss);
  const catalogos = persistenciaConfiguracao(t, CatalogoTussTiss, [
    { versao: EDICAO_TUSS, tabela: '22', fonte: 'https://ans.example.invalid/tuss.zip', sha256: 'a'.repeat(64), totalTermos: 1 }
  ]);
  const termos = persistenciaConfiguracao(t, TermoTussTiss, [
    { versao: EDICAO_TUSS, tabela: '22', codigo: CODIGO_TUSS, termo: 'Procedimento sintético', inicioVigencia: '2026-09-01',
      fimVigencia: '2026-12-31', fimImplantacao: '2026-10-01' }
  ]);
  const paciente = t.mock.method(Patient, 'findOne', filtro =>
    query(filtro.clinicaId === CLINICA_A && filtro._id === PACIENTE ? { _id: PACIENTE } : null));
  return { entidades, contratos, coberturas, paciente, catalogos, termos };
}

function gravar(app, url, body, headers = { ...session(), origin: ORIGIN }) {
  return request(app, url, { method: 'POST', headers, body });
}

const entidade = {
  codigo: 'FAT-SIM', nome: 'Nova faturadora sintética', documento: { tipo: 'cpf', numero: '00000000000' }, requestId: solicitacao(10)
};
const dadosContrato = {
  operadoraId: OPERADORA, entidadeFaturadoraId: FATURADORA, unidadeExecutanteId: UNIDADE, codigoPrestador: 'SIM-001',
  vigencia: { inicio: '2026-11-01', fim: '2027-04-01' }, comunicacao: '04.03.00', formatoRemessa: 'zip', limiteGuias: 60,
  regras: { autorizacao: 'por_procedimento', agruparPorCompetencia: true, separarSeriados: false, prazoEnvioDias: 30 },
  catalogoTussVersao: EDICAO_TUSS, tarifas: [{ codigoTuss: CODIGO_TUSS, valorCentavos: 0, exigeAutorizacao: true }],
  requestId: solicitacao(20)
};

test('configuração herda a flag e exige capacidade explícita, Origin e CSRF', { timeout: 4000 }, async t => {
  prepararConfiguracao(t, { capacidades: ['tiss.read'] });
  assert.equal((await gravar(makeApp(false), FATURADORAS, entidade)).status, 404);
  assert.equal((await gravar(makeApp(), FATURADORAS, entidade)).status, 403);
  assert.equal((await request(makeApp(), CONTRATOS)).status, 403);
  assert.equal((await request(makeApp(), '/api/tiss/tuss/22/' + CODIGO_TUSS + '?versao=' + EDICAO_TUSS + '&data=2026-11-01')).status, 200);
  ConcessaoTiss.find.mock.mockImplementation(() => query([{ capacidades: ['tiss.read', 'tiss.config.manage'], revogadoEm: null }]));
  const app = makeApp();
  assert.equal((await gravar(app, FATURADORAS, entidade, { ...session(), origin: 'https://fora.invalid' })).status, 403);
  assert.equal((await gravar(app, FATURADORAS, entidade, { ...session({ csrf: false }), origin: ORIGIN })).status, 403);
  assert.equal((await gravar(app, FATURADORAS, { ...entidade, clinicaId: CLINICA_B })).status, 400);
});

test('faturadora e unidade são paginadas por clínica e gravadas com autoria e idempotência', { timeout: 4000 }, async t => {
  const { entidades } = prepararConfiguracao(t);
  const app = makeApp();
  const respostas = await Promise.all([gravar(app, FATURADORAS, entidade), gravar(app, FATURADORAS, entidade)]);
  assert.deepEqual(respostas.map(r => r.status).sort(), [200, 201]);
  assert.deepEqual(respostas[0].body.data, respostas[1].body.data);
  const { data } = respostas[0].body;
  assert.deepEqual(Object.keys(data).sort(), ['codigo', 'criadoEm', 'criadoPor', 'id', 'nome']);
  assert.equal(data.criadoPor, ATOR);
  assert.equal(entidades.at(-1).clinicaId, CLINICA_A);
  assert.match(entidades.at(-1).auditoria.hash, /^[0-9a-f]{64}$/);
  assert.equal((await gravar(app, FATURADORAS, { ...entidade, nome: 'Outro nome' })).body.code, 'TISS_SOLICITACAO_DIVERGENTE');
  const primeiro = (await request(app, FATURADORAS + '?limite=1')).body.data;
  assert.deepEqual(primeiro.itens.map(item => item.id), [FATURADORA]);
  const proximo = (await request(app, FATURADORAS + '?limite=1&cursor=' + primeiro.proximoCursor)).body.data;
  assert.deepEqual(proximo.itens.map(item => item.id), [data.id]);
  assert.equal(proximo.proximoCursor, null);
  const unidade = { codigo: 'UNI-SIM', nome: 'Nova unidade sintética', cnes: '0000001', requestId: solicitacao(11) };
  assert.equal((await gravar(app, UNIDADES, unidade)).body.data.cnes, unidade.cnes);
});

test('contrato exige referências da clínica e preços vinculados a uma edição TUSS vigente', { timeout: 4000 }, async t => {
  const { contratos } = prepararConfiguracao(t);
  const app = makeApp();
  const contrato = { codigo: 'SIM-C', ...dadosContrato };
  assert.equal((await gravar(app, CONTRATOS, { ...contrato, codigo: '..' })).status, 400);
  assert.equal((await gravar(app, CONTRATOS, { ...contrato, entidadeFaturadoraId: FATURADORA_EXTERNA })).status, 404);
  assert.equal((await gravar(app, CONTRATOS, { ...contrato, catalogoTussVersao: '202610', tarifas: [] })).body.code, 'TISS_CATALOGO_NAO_ENCONTRADO');
  assert.equal((await gravar(app, CONTRATOS, { ...contrato, catalogoTussVersao: undefined })).body.code, 'TISS_CATALOGO_NECESSARIO');
  const tarifa = contrato.tarifas[0];
  assert.equal((await gravar(app, CONTRATOS, { ...contrato, tarifas: [tarifa, tarifa] })).body.code, 'TISS_TARIFAS_INVALIDAS');
  assert.equal((await gravar(app, CONTRATOS, { ...contrato, tarifas: [{ ...tarifa, exigeAutorizacao: undefined }] })).body.code, 'TISS_TARIFAS_INVALIDAS');
  assert.equal((await gravar(app, CONTRATOS, { ...contrato, tarifas: [{ ...tarifa, codigoTuss: '00999999' }] })).body.code, 'TISS_TARIFA_TERMO_NAO_VIGENTE');
  assert.equal((await gravar(app, CONTRATOS, { ...contrato, tarifas: [{ ...tarifa, valorCentavos: 1.5 }] })).status, 400);
  OperadoraTiss.listIndexes.mock.mockImplementation(async () => []);
  assert.equal((await gravar(app, CONTRATOS, contrato)).status, 503);
  OperadoraTiss.listIndexes.mock.mockImplementation(async () => [{ key: { registroAns: 1 }, unique: true }]);
  assert.equal(contratos.length, 0);
  const criada = await gravar(app, CONTRATOS, contrato);
  assert.equal(criada.status, 201);
  assert.equal(criada.body.data.limiteOperacionalGuias, 50);
  assert.equal((await gravar(app, CONTRATOS, contrato)).status, 200);
  const url = CONTRATOS + '/SIM-C/tarifas/' + CODIGO_TUSS;
  assert.deepEqual((await request(app, url + '?data=2026-12-31')).body.data, {
    contrato: 'SIM-C', contratoVersao: 1, codigoTuss: CODIGO_TUSS, catalogoTussVersao: EDICAO_TUSS,
    valorCentavos: 0, exigeAutorizacao: true
  });
  assert.equal((await request(app, url + '?data=2027-01-01')).body.code, 'TISS_TERMO_NAO_VIGENTE');
});

test('contrato mantém vigência declarada, correção de mesmo início, histórico e exclusão mútua de revisões', { timeout: 4000 }, async t => {
  const { contratos } = prepararConfiguracao(t);
  const app = makeApp();
  const chave = CONTRATOS + '/SIM-C';
  const revisoes = chave + '/revisoes';
  assert.equal((await gravar(app, CONTRATOS, { codigo: 'SIM-C', ...dadosContrato })).status, 201);
  const inicial = structuredClone(contratos[0]);
  const revisao = { ...dadosContrato, vigencia: { inicio: '2026-12-01', fim: '2026-12-31' }, expectedRevision: 1, requestId: solicitacao(21) };
  assert.equal((await gravar(app, revisoes, revisao)).status, 201);
  assert.equal((await gravar(app, revisoes, revisao)).status, 200);
  assert.equal((await gravar(app, revisoes, { ...revisao, requestId: solicitacao(22) })).status, 409);
  const corrigida = { ...revisao, expectedRevision: 2, requestId: solicitacao(23), limiteGuias: 20 };
  const foraDeOrdem = { ...corrigida, vigencia: { inicio: '2026-11-30' } };
  assert.equal((await gravar(app, revisoes, foraDeOrdem)).body.code, 'TISS_VIGENCIA_REVISAO');
  const corrida = await Promise.all([
    gravar(app, revisoes, corrigida),
    gravar(app, revisoes, { ...corrigida, requestId: solicitacao(24) })
  ]);
  assert.deepEqual(corrida.map(resultado => resultado.status).sort(), [201, 409]);
  assert.equal(contratos.length, 3);
  assert.deepEqual(contratos[0], inicial);
  const anterior = (await request(app, chave + '?versao=1')).body.data;
  assert.deepEqual(anterior.vigenciaDeclarada, dadosContrato.vigencia);
  assert.deepEqual(anterior.vigenciaEfetiva, { inicio: '2026-11-01', fim: '2026-12-01' });
  assert.equal((await request(app, chave + '?versao=2')).body.data.vigenciaEfetiva, null);
  assert.equal((await request(app, chave + '?data=2026-11-30')).body.data.versao, 1);
  // Simula a revisão 3 chegando entre a leitura por data e a leitura da sucessora.
  ContratoTissVersao.findOne.mock.mockImplementationOnce(() => query(contratos[1]));
  assert.equal((await request(app, chave + '?data=2026-12-01')).body.data.versao, 3);
  assert.equal((await request(app, chave + '?data=2026-12-31')).status, 404);
  assert.equal((await request(app, chave + '?data=2026-12-01&versao=1')).status, 400);
  assert.deepEqual((await request(app, CONTRATOS)).body.data.itens.map(item => item.versao), [1, 2, 3]);
});

test('coberturas coexistem e a revisão preserva carteira, clínica e histórico', { timeout: 4000 }, async t => {
  const { coberturas, paciente } = prepararConfiguracao(t);
  const app = makeApp();
  const codigoContrato = 'SIM-C';
  const contrato = { codigo: codigoContrato, ...dadosContrato };
  assert.equal((await gravar(app, CONTRATOS, contrato)).status, 201);
  assert.equal((await gravar(app, CONTRATOS, { ...contrato, codigo: 'SIM-C2', requestId: solicitacao(30) })).status, 201);
  const cobertura = { codigoContrato, carteira: 'SIM-001', validadeCarteira: '2026-12-20', vigencia: { inicio: '2026-11-01' }, requestId: solicitacao(31) };
  assert.equal((await gravar(app, COBERTURAS, { ...cobertura, codigo: 'A', carteira: undefined })).status, 400);
  assert.equal((await gravar(app, COBERTURAS, { ...cobertura, codigo: 'A', validadeCarteira: '2026-10-31' })).body.code, 'TISS_CARTEIRA_EXPIRADA');
  const criada = await gravar(app, COBERTURAS, { ...cobertura, codigo: 'A' });
  assert.equal(criada.status, 201);
  assert.equal(Object.hasOwn(criada.body.data, 'carteira'), false);
  assert.equal((await gravar(app, COBERTURAS, { ...cobertura, codigo: 'B', codigoContrato: 'SIM-C2', requestId: solicitacao(32) })).status, 201);
  assert.equal((await request(app, COBERTURAS)).body.data.itens.length, 2);
  assert.equal((await request(app, COBERTURAS + '/A?data=2026-12-20')).status, 200);
  assert.equal((await request(app, COBERTURAS + '/A?data=2026-12-21')).body.code, 'TISS_COBERTURA_NAO_VIGENTE');
  const revisao = { codigoContrato, ativo: false, vigencia: { inicio: '2026-12-21' }, expectedRevision: 1, requestId: solicitacao(33) };
  assert.equal((await gravar(app, COBERTURAS + '/A/revisoes', { ...revisao, codigoContrato: 'SIM-C2' })).body.code, 'TISS_CONTRATO_DA_COBERTURA');
  assert.equal((await gravar(app, COBERTURAS + '/A/revisoes', revisao)).status, 201);
  assert.equal(coberturas.at(-1).carteira, cobertura.carteira);
  assert.equal(coberturas.at(-1).validadeCarteira, cobertura.validadeCarteira);
  assert.equal((await request(app, COBERTURAS + '/A?data=2026-12-21')).status, 404);
  assert.equal(Object.hasOwn((await request(app, COBERTURAS + '/A?versao=1')).body.data, 'carteira'), false);

  User.findById.mock.mockImplementation(() => ({
    select: async () => ({ _id: ATOR, clinicaId: CLINICA_B, isActive: true, tokenVersion: 1, role: 'administrador' })
  }));
  assert.equal((await request(app, CONTRATOS + '/SIM-C')).status, 404);
  assert.equal((await request(app, COBERTURAS + '/A')).status, 404);
  assert.deepEqual(paciente.mock.calls.at(-1).arguments[0], { clinicaId: CLINICA_B, _id: PACIENTE });
});

test('autorizações exigem concessão própria e ficam desativadas com o módulo', { timeout: 4000 }, async t => {
  setup(t);
  const path = '/api/tiss/autorizacoes?data=2026-11-27';
  assert.equal((await request(makeApp(false), path)).body.code, 'TISS_DESABILITADO');
  assert.equal((await request(makeApp(), path)).status, 403);
});

const AUTORIZACOES = '/api/tiss/autorizacoes';
const SOLICITANTE = '000000000000000000000021';
const OUTRO_TUSS = '00123457';
const autorizacao = {
  pacienteId: PACIENTE, solicitanteId: SOLICITANTE, codigoCobertura: 'COB-SIM', codigoContrato: 'SIM-C',
  numeroGuia: '000001', dataAutorizacao: '2026-11-01', vigencia: { inicio: '2026-11-01', fim: '2026-11-25' },
  procedimentos: [{ codigoTuss: CODIGO_TUSS, quantidadeAutorizada: 1 }, { codigoTuss: OUTRO_TUSS, quantidadeAutorizada: 2 }],
  requestId: solicitacao(41)
};
const sessaoRealizada = { codigoTuss: CODIGO_TUSS, dataRealizacao: '2026-11-25', referencia: 'execucao-sim:item-1', requestId: solicitacao(50) };

function prepararAutorizacoes(t) {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-27T15:00:00.000Z') });
  const config = prepararConfiguracao(t, { capacidades: ['tiss.read', 'tiss.auth.manage'] });
  config.contratos.push({ ...dadosContrato, clinicaId: CLINICA_A, codigo: 'SIM-C', versao: 1 });
  config.coberturas.push({
    clinicaId: CLINICA_A, pacienteId: PACIENTE, codigo: 'COB-SIM', codigoContrato: 'SIM-C', versao: 1,
    vigencia: { inicio: '2026-11-01', fim: null }, validadeCarteira: '2026-12-10'
  });
  config.termos.push({ ...config.termos[0], codigo: OUTRO_TUSS });
  const solicitante = t.mock.method(User, 'findOne', filtro =>
    query(filtro._id === SOLICITANTE && filtro.clinicaId === CLINICA_A && filtro.isActive && filtro.role.$in.includes('fisioterapeuta')
      ? { _id: SOLICITANTE } : null));
  const docs = persistenciaConfiguracao(t, AutorizacaoTiss, [], { revisao: 0, eventos: [] });
  const update = t.mock.method(AutorizacaoTiss, 'updateOne', async (filtro, alteracao) => {
    const doc = docs.find(item => atende(item, filtro));
    if (!doc) return { modifiedCount: 0 };
    const eventos = [...doc.eventos, alteracao.$push.eventos];
    const chaves = alteracao.$push.chavesUnicas.$each;
    if (docs.some(item => item._id !== doc._id && item.clinicaId === doc.clinicaId && item.chavesUnicas.some(chave => chaves.includes(chave)))) {
      throw Object.assign(new Error('chave multikey duplicada simulada'), { code: 11000 });
    }
    const atualizado = { ...doc, eventos, revisao: doc.revisao + alteracao.$inc.revisao, chavesUnicas: [...doc.chavesUnicas, ...chaves] };
    Object.assign(doc, atualizado);
    return { modifiedCount: 1 };
  });
  return { ...config, docs, solicitante, update };
}

test('autorização valida escopo, catálogo e credenciamento e deduplica a guia', { timeout: 4000 }, async t => {
  const { docs, solicitante: consultaSolicitante } = prepararAutorizacoes(t);
  const app = makeApp();
  assert.equal((await gravar(app, AUTORIZACOES, autorizacao, { ...session({ csrf: false }), origin: ORIGIN })).status, 403);
  assert.equal((await gravar(app, AUTORIZACOES, { ...autorizacao, clinicaId: CLINICA_B })).status, 400);
  assert.equal((await gravar(app, AUTORIZACOES, { ...autorizacao, dataAutorizacao: '2026-11-28' })).body.code, 'TISS_DATA_FUTURA');
  assert.equal((await gravar(app, AUTORIZACOES, { ...autorizacao, codigoContrato: 'OUTRO' })).body.code, 'TISS_AUTORIZACAO_CONTRATO_DIVERGENTE');
  assert.equal((await gravar(app, AUTORIZACOES, { ...autorizacao, codigoCobertura: 'OUTRA' })).body.code, 'TISS_COBERTURA_NAO_VIGENTE');
  assert.equal((await gravar(app, AUTORIZACOES, { ...autorizacao, solicitanteId: ATOR })).body.code, 'TISS_SOLICITANTE_NAO_ENCONTRADO');
  const [primeiro, segundo] = autorizacao.procedimentos;
  assert.equal((await gravar(app, AUTORIZACOES, { ...autorizacao, procedimentos: [primeiro, primeiro] })).status, 400);
  assert.equal((await gravar(app, AUTORIZACOES, { ...autorizacao, procedimentos: [{ ...primeiro, quantidadeAutorizada: 1000 }, segundo] })).status, 400);
  assert.equal((await gravar(app, AUTORIZACOES, { ...autorizacao, procedimentos: [{ ...primeiro, codigoTuss: '00999999' }] })).body.code, 'TISS_AUTORIZACAO_PROCEDIMENTO_INVALIDO');
  assert.equal(docs.length, 0);

  const criada = await gravar(app, AUTORIZACOES, autorizacao);
  assert.equal(criada.status, 201);
  assert.equal(criada.body.data.coberturaVersao, 1);
  assert.equal(criada.body.data.contratoVersao, 1);
  assert.equal(criada.body.data.numeroGuia, '000001');
  assert.equal(criada.body.data.registradoPor, ATOR);
  assert.equal(consultaSolicitante.mock.calls.at(-1).arguments[0].clinicaId, CLINICA_A);
  assert.deepEqual((await gravar(app, AUTORIZACOES, { ...autorizacao, procedimentos: [segundo, primeiro] })).body, criada.body);
  assert.equal((await gravar(app, AUTORIZACOES, { ...autorizacao, numeroGuia: '000002' })).body.code, 'TISS_SOLICITACAO_DIVERGENTE');
  assert.equal((await gravar(app, AUTORIZACOES, { ...autorizacao, requestId: solicitacao(42) })).body.code, 'TISS_GUIA_DUPLICADA');
  assert.equal(docs.length, 1);

  User.findById.mock.mockImplementation(() => ({
    select: async () => ({ _id: ATOR, clinicaId: CLINICA_B, isActive: true, tokenVersion: 1, role: 'administrador' })
  }));
  assert.equal((await request(app, AUTORIZACOES + '/' + criada.body.data.id)).status, 404);
  assert.equal((await gravar(app, AUTORIZACOES + '/' + criada.body.data.id + '/sessoes', sessaoRealizada)).status, 404);
  assert.deepEqual((await request(app, AUTORIZACOES + '?pacienteId=' + PACIENTE)).body.data.itens, []);
});

test('senha da autorização é cifrada, autenticada pelo escopo e excluída das respostas', { timeout: 4000 }, async t => {
  const { docs } = prepararAutorizacoes(t);
  const app = makeApp();
  const senha = ' SENHA-SIM-001 ';
  const entrada = { ...autorizacao, senha };
  delete process.env.TISS_AUTORIZACAO_KEY;
  t.after(() => { delete process.env.TISS_AUTORIZACAO_KEY; });
  assert.equal((await gravar(app, AUTORIZACOES, entrada)).body.code, 'TISS_CHAVE_AUTORIZACAO_INDISPONIVEL');
  assert.equal(docs.length, 0);
  const chave = Buffer.alloc(32, 17);
  process.env.TISS_AUTORIZACAO_KEY = chave.toString('base64');
  const criada = await gravar(app, AUTORIZACOES, entrada);
  assert.equal(criada.status, 201);
  assert.equal(Object.hasOwn(docs[0], 'senha'), false);
  assert.equal(JSON.stringify(criada.body).includes('senha'), false);
  const { nonce, tag, valor } = docs[0].senhaCifrada;
  const chaveDaCifra = createHmac('sha256', chave).update('MED1 TISS autorizacao v1 cifra').digest();
  const cifra = createDecipheriv('aes-256-gcm', chaveDaCifra, Buffer.from(nonce, 'base64'));
  cifra.setAAD(Buffer.from(JSON.stringify([CLINICA_A, PACIENTE, autorizacao.numeroGuia])));
  cifra.setAuthTag(Buffer.from(tag, 'base64'));
  assert.equal(cifra.update(valor, 'base64', 'utf8') + cifra.final('utf8'), senha);
  const repetida = await gravar(app, AUTORIZACOES, entrada);
  assert.equal(repetida.status, 200);
  assert.deepEqual(repetida.body, criada.body);
  const detalhe = await request(app, AUTORIZACOES + '/' + criada.body.data.id);
  assert.equal(JSON.stringify(detalhe.body).includes(valor), false);
  assert.equal(JSON.stringify(detalhe.body).includes(docs[0].auditoria.hash), false);
});

test('sessões têm rastreabilidade, sequência e alertas sem consumir duas vezes o saldo', { timeout: 4000 }, async t => {
  const { docs } = prepararAutorizacoes(t);
  const app = makeApp();
  const criada = await gravar(app, AUTORIZACOES, autorizacao);
  const detalhe = AUTORIZACOES + '/' + criada.body.data.id;
  const sessoes = detalhe + '/sessoes';
  assert.equal((await gravar(app, sessoes, { ...sessaoRealizada, codigoTuss: '00999999' })).body.code, 'TISS_SESSAO_PROCEDIMENTO');
  assert.equal((await gravar(app, sessoes, { ...sessaoRealizada, dataRealizacao: '2026-11-26' })).body.code, 'TISS_SESSAO_FORA_DA_VIGENCIA');
  const feita = await gravar(app, sessoes, sessaoRealizada);
  assert.equal(feita.status, 201);
  const repetida = await gravar(app, sessoes, sessaoRealizada);
  assert.equal(repetida.status, 200);
  assert.deepEqual(repetida.body, feita.body);
  assert.equal((await gravar(app, sessoes, { ...sessaoRealizada, dataRealizacao: '2026-11-24' })).body.code, 'TISS_SOLICITACAO_DIVERGENTE');
  assert.equal((await gravar(app, sessoes, { ...sessaoRealizada, referencia: 'execucao-sim:item-2', requestId: solicitacao(51) })).body.code, 'TISS_SESSOES_ESGOTADAS');

  const ref = sessoes + '/' + feita.body.data.sessaoId;
  const faturada = { referencia: 'guia-externa:linha-01', requestId: solicitacao(53) };
  assert.equal((await gravar(app, ref + '/faturamento', faturada)).body.code, 'TISS_SESSAO_ESTADO');
  assert.equal((await gravar(app, ref + '/comprovacao', { referencia: 'comprovante-sim', requestId: solicitacao(52) })).status, 201);
  assert.equal((await gravar(app, ref + '/faturamento', faturada)).status, 201);
  assert.equal((await gravar(app, ref + '/faturamento', faturada)).status, 200);
  assert.equal((await gravar(app, ref + '/comprovacao', { referencia: 'outro-comprovante', requestId: solicitacao(54) })).body.code, 'TISS_SESSAO_ESTADO');
  assert.equal(docs[0].revisao, 3);

  const data = (await request(app, detalhe + '?data=2026-11-25')).body.data;
  assert.equal(data.vigenteNaData, true);
  assert.deepEqual(data.contagem, { autorizadas: 3, realizadas: 1, comprovadas: 1, faturadas: 1, disponiveis: 2 });
  assert.deepEqual(data.alertas, {
    vencida: false, venceEmBreve: true, diasParaVencer: 0, esgotada: false, procedimentosEsgotados: [CODIGO_TUSS]
  });
  assert.equal(data.sessoes[0].realizacao.referencia, sessaoRealizada.referencia);
  assert.equal(data.sessoes[0].faturamento.referencia, faturada.referencia);
  assert.equal(data.sessoes[0].comprovacao.registradoPor, ATOR);
  assert.equal(JSON.stringify(data).includes('auditoria'), false);
  const lista = (await request(app, AUTORIZACOES + '?pacienteId=' + PACIENTE)).body.data.itens[0];
  assert.equal(lista.alertas.vencida, true);
  assert.deepEqual(lista.contagem, data.contagem);
  assert.equal(Object.hasOwn(lista, 'sessoes'), false);
  const outras = await Promise.all([55, 56].map(numero => gravar(app, sessoes, {
    ...sessaoRealizada, codigoTuss: OUTRO_TUSS, referencia: 'execucao-sim:item-' + numero, requestId: solicitacao(numero)
  })));
  assert.deepEqual(outras.map(res => res.status), [201, 201]);
  const esgotada = (await request(app, detalhe + '?data=2026-11-25')).body.data;
  assert.equal(esgotada.alertas.esgotada, true);
  assert.deepEqual(esgotada.alertas.procedimentosEsgotados, [CODIGO_TUSS, OUTRO_TUSS]);
  assert.deepEqual(esgotada.contagem, { autorizadas: 3, realizadas: 3, comprovadas: 1, faturadas: 1, disponiveis: 0 });
});

test('corridas por saldo e referência mantêm só uma sessão mesmo entre autorizações', { timeout: 4000 }, async t => {
  const { docs } = prepararAutorizacoes(t);
  const app = makeApp();
  const primeira = await gravar(app, AUTORIZACOES, autorizacao);
  const segunda = await gravar(app, AUTORIZACOES, { ...autorizacao, numeroGuia: '000002', requestId: solicitacao(42) });
  const urlA = AUTORIZACOES + '/' + primeira.body.data.id + '/sessoes';
  const urlB = AUTORIZACOES + '/' + segunda.body.data.id + '/sessoes';
  const simultaneas = await Promise.all([
    gravar(app, urlA, sessaoRealizada),
    gravar(app, urlA, { ...sessaoRealizada, referencia: 'execucao-sim:item-2', requestId: solicitacao(51) })
  ]);
  assert.deepEqual(simultaneas.map(res => res.status).sort(), [201, 409]);
  assert.equal(simultaneas.find(res => res.status === 409).body.code, 'TISS_SESSOES_ESGOTADAS');
  const gravada = simultaneas.find(res => res.status === 201).body.data;
  assert.equal((await gravar(app, urlB, { ...sessaoRealizada, referencia: gravada.referencia, requestId: solicitacao(55) })).body.code, 'TISS_REFERENCIA_DUPLICADA');
  assert.equal(docs[0].eventos.length, 1);
  assert.equal(docs[1].eventos.length, 0);

  const nova = { ...sessaoRealizada, referencia: 'execucao-sim:item-3', requestId: solicitacao(56) };
  const repeticoes = await Promise.all([gravar(app, urlB, nova), gravar(app, urlB, nova)]);
  assert.deepEqual(repeticoes.map(res => res.status).sort(), [200, 201]);
  assert.deepEqual(repeticoes[0].body, repeticoes[1].body);
  assert.equal(docs[1].eventos.length, 1);
  assert.equal((await gravar(app, urlA, nova)).body.code, 'TISS_SOLICITACAO_DIVERGENTE');
});

test('realização valida o TUSS do contrato na data do atendimento e registra a edição e as versões', { timeout: 4000 }, async t => {
  const { contratos, catalogos, termos } = prepararAutorizacoes(t);
  const app = makeApp();
  const criada = await gravar(app, AUTORIZACOES, autorizacao);
  assert.equal(criada.status, 201);
  assert.equal(criada.body.data.catalogoTussVersao, EDICAO_TUSS);
  const edicaoSeguinte = '202610';
  catalogos.push({ ...catalogos[0], versao: edicaoSeguinte });
  termos.push({ ...termos[0], versao: edicaoSeguinte, fimVigencia: '2026-11-20' });
  contratos.push({ ...contratos[0], versao: 2, catalogoTussVersao: edicaoSeguinte, vigencia: { inicio: '2026-11-19', fim: null } });
  const url = AUTORIZACOES + '/' + criada.body.data.id + '/sessoes';
  assert.equal((await gravar(app, url, sessaoRealizada)).body.code, 'TISS_AUTORIZACAO_PROCEDIMENTO_INVALIDO');
  const aceita = await gravar(app, url, { ...sessaoRealizada, dataRealizacao: '2026-11-20' });
  assert.equal(aceita.status, 201);
  assert.equal(aceita.body.data.catalogoTussVersao, edicaoSeguinte);
  assert.equal(aceita.body.data.contratoVersao, 2);
  assert.equal(aceita.body.data.coberturaVersao, 1);
});
