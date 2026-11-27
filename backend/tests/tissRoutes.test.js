const { test } = require('node:test');
const assert = require('node:assert/strict');
const { IncomingMessage, ServerResponse } = require('node:http');
const { Duplex } = require('node:stream');
const express = require('express');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');

const createTissRoutes = require('../src/modules/tiss/tiss.routes.js');
const { ConcessaoTiss, ConvenioOperadora, OperadoraTiss } = require('../src/modules/tiss/tiss.models.js');
const { generateCsrfToken } = require('../src/middlewares/csrf.js');
const User = require('../src/modules/users/user.model.js');
const Subscription = require('../src/modules/billing/subscription.model.js');
const Convenio = require('../src/modules/convenios/convenio.model.js');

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

