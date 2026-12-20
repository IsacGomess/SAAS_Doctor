const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createDecipheriv, createHmac } = require('node:crypto');
const { IncomingMessage, ServerResponse } = require('node:http');
const { Duplex } = require('node:stream');
const express = require('express');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const createTissRoutes = require('../src/modules/tiss/tiss.routes.js');
const { encaminharExecucaoPlanejada } = require('../src/modules/tiss/tiss.encaminhamento.js');
const { AutorizacaoTiss } = require('../src/modules/tiss/tiss.autorizacao.model.js');
const { SolicitanteExternoTiss } = require('../src/modules/tiss/tiss.solicitantes.js');
const { GuardaEmissaoTiss, EmissaoTiss } = require('../src/modules/tiss/tiss.emissao.model.js');
const { resolverCoberturaVigente } = require('../src/modules/tiss/tiss.config.service.js');
const {
  ConcessaoTiss, ConvenioOperadora, OperadoraTiss, EntidadeFaturadoraTiss, UnidadeExecutanteTiss,
  ContratoTissVersao, CoberturaPacienteTiss, CatalogoTussTiss, TermoTussTiss
} = require('../src/modules/tiss/tiss.models.js');
const { generateCsrfToken } = require('../src/middlewares/csrf.js');
const User = require('../src/modules/users/user.model.js');
const Subscription = require('../src/modules/billing/subscription.model.js');
const Convenio = require('../src/modules/convenios/convenio.model.js');
const Patient = require('../src/modules/patients/patient.model.js');
const PatientService = require('../src/modules/patients/patient.service.js');
const patientRoutes = require('../src/modules/patients/patient.routes.js');
const Evolution = require('../src/modules/patients/evolution.model.js');
const { ExecucaoAssistencial } = require('../src/modules/patients/execucao.model.js');
const Appointment = require('../src/modules/appointments/appointment.model.js');
const AppointmentService = require('../src/modules/appointments/appoint.service.js');
const appointmentRoutes = require('../src/modules/appointments/appointment.routes.js');
const Clinica = require('../src/modules/clinics/clinic.model.js');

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

function makeApp(enabled = true, comPacientes = false) {
  const app = express();
  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/tiss', enabled ? createTissRoutes({ enabled: () => true }) : createTissRoutes());
  if (comPacientes) {
    app.use('/api/patients', patientRoutes);
    app.use('/api/appointments', appointmentRoutes);
  }
  app.use((error, _req, res, next) => {
    if (error.code === 'EBADCSRFTOKEN') return res.status(403).json({ code: 'EBADCSRFTOKEN' });
    return next(error);
  });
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
  return { select() { return this; }, sort() { return this; }, limit() { return this; }, read() { return this; },
    session() { return this; }, schemaLevelProjections() { return this; }, lean: async () => value };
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
  t.mock.method(OperadoraTiss, 'findOne', filter => query(filter._id === OPERADORA && filter.ativa !== false ? operator : null));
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

test('POST de vínculo aceita somente a operadora e reaproveita o convênio no escopo autenticado', { timeout: 4000 }, async t => {
  const { convenio, links, create } = setup(t);
  links.push(
    { _id: VINCULO, clinicaId: CLINICA_A, convenioId: CONVENIO_A, operadoraId: OPERADORA },
    { _id: CONVENIO_B, clinicaId: CLINICA_B, convenioId: CONVENIO_B, operadoraId: OPERADORA }
  );
  const encontrarVinculos = t.mock.method(ConvenioOperadora, 'find', filtro =>
    query(links.filter(item => item.clinicaId === filtro.clinicaId && item.operadoraId === filtro.operadoraId)));
  convenio.mock.mockImplementation(filtro => query(filtro.clinicaId === CLINICA_A &&
    filtro._id.$in.includes(CONVENIO_A) ? { _id: CONVENIO_A } : null));

  const response = await post(makeApp(), { operadoraId: OPERADORA, requestId: REQUEST_ID });
  assert.equal(response.status, 200);
  assert.equal(response.body.data.convenioId, CONVENIO_A);
  assert.deepEqual(encontrarVinculos.mock.calls[0].arguments[0], { clinicaId: CLINICA_A, operadoraId: OPERADORA });
  assert.deepEqual(convenio.mock.calls[0].arguments[0], { clinicaId: CLINICA_A, _id: { $in: [CONVENIO_A] }, ativo: true });
  assert.equal(create.mock.callCount(), 0);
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
    if (esperado instanceof Date) return atual instanceof Date && atual.getTime() === esperado.getTime();
    if ('$exists' in esperado) return (atual !== undefined) === esperado.$exists;
    if ('$ne' in esperado) return atual !== esperado.$ne;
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
      select(campos) {
        selecao = typeof campos === 'string' ? campos : Object.keys(campos).filter(campo => campos[campo]).join(' ');
        return this;
      },
      schemaLevelProjections() { return this; },
      read() { return this; },
      session() { return this; },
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
          for (const campo of ['auditoria', 'documento', 'carteira', 'senhaCifrada', 'eventos', 'emissoes', 'chavesUnicas']) {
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
  t.mock.method(model, 'create', async entrada => {
    const emLote = Array.isArray(entrada);
    const dados = emLote ? entrada[0] : entrada;
    await new model(dados).validate();
    const chaves = indices.filter(indice => indice.unique && Object.keys(indice.key).every(campo => propriedade(dados, campo) !== undefined));
    if (docs.some(doc => chaves.some(({ key }) => chavesIguais(doc, dados, key)))) {
      throw Object.assign(new Error('chave duplicada simulada'), { code: 11000 });
    }
    const doc = { ...structuredClone(defaults), ...dados, _id: String(docs.length + 100).padStart(24, '0'), createdAt: '2026-11-27T12:00:00.000Z' };
    docs.push(doc);
    return emLote ? [doc] : doc;
  });
  return docs;
}

function prepararConfiguracao(t, options) {
  setup(t, options);
  const vinculos = [{ clinicaId: CLINICA_A, convenioId: CONVENIO_A, operadoraId: OPERADORA }];
  t.mock.method(ConvenioOperadora, 'find', filtro => query(vinculos.filter(doc => atende(doc, filtro))));
  ConvenioOperadora.findOne.mock.mockImplementation(filtro => query(vinculos.find(doc => atende(doc, filtro))));
  Convenio.findOne.mock.mockImplementation(filtro => query(
    atende({ clinicaId: CLINICA_A, _id: CONVENIO_A, ativo: true }, filtro) ? { _id: CONVENIO_A } : null
  ));
  t.mock.method(mongoose.connection, 'startSession', async () => {
    const sessao = { withTransaction: fn => fn(sessao), async endSession() {} };
    return sessao;
  });
  t.mock.method(GuardaEmissaoTiss, 'updateOne', async () => ({ matchedCount: 1 }));
  const faturamentos = [];
  t.mock.method(EmissaoTiss, 'exists', filtro => query(faturamentos.find(doc =>
    doc.clinicaId === filtro.clinicaId && doc.lotes.some(lote => {
      const recorte = filtro.lotes.$elemMatch;
      return lote.codigoContrato === recorte.codigoContrato &&
        (!recorte.competencias || lote.competencias.some(valor => valor >= recorte.competencias.$gte));
    }))));
  const manuais = persistenciaConfiguracao(t, AutorizacaoTiss);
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
  return { entidades, contratos, coberturas, paciente, catalogos, termos, vinculos, faturamentos, manuais };
}

function gravar(app, url, body, headers = { ...session(), origin: ORIGIN }) {
  return request(app, url, { method: 'POST', headers, body });
}

test('modelos são persistidos por escopo e exigem permissão de configuração, CSRF e campos permitidos', async t => {
  const { vinculos } = prepararConfiguracao(t);
  const clinicas = [{ _id: CLINICA_A }, { _id: CLINICA_B }];
  t.mock.method(Clinica.collection, 'findOne', async ({ _id }, { projection }) => {
    assert.deepEqual(projection, { tissModeloFaturamento: 1 });
    return clinicas.find(doc => doc._id === String(_id)) ?? null;
  });
  for (const [modelo, registros, campo] of [
    [Clinica, clinicas, 'tissModeloFaturamento'], [ConvenioOperadora, vinculos, 'modeloFaturamento']
  ]) {
    t.mock.method(modelo.collection, 'findOneAndUpdate', async (filtro, alteracao, opcoes) => {
      const doc = registros.find(item => Object.entries(filtro).every(([chave, valor]) => item[chave] === String(valor)));
      assert.ok(opcoes.session);
      assert.deepEqual(opcoes.projection, { [campo]: 1 });
      if (doc && alteracao.$set?.[campo]) doc[campo] = alteracao.$set[campo].toObject();
      if (doc && alteracao.$unset) delete doc[campo];
      return doc ?? null;
    });
  }
  const app = makeApp();
  const url = '/api/tiss/modelos-faturamento';
  const patch = (body, headers = { ...session(), origin: ORIGIN }) => request(app, url, { method: 'PATCH', body, headers });
  assert.deepEqual((await request(app, url)).body.data, {});
  assert.equal((await patch({ valores: {} }, { ...session({ csrf: false }), origin: ORIGIN })).status, 403);
  assert.equal((await patch({ valores: { cboSolicitante: '999999' } })).status, 400);
  assert.equal((await patch({ valores: { indicacaoAcidente: '9' } })).status, 400);
  assert.equal((await patch({ valores: { tipoAtendimento: '02' } })).status, 400);
  assert.equal((await patch({ clinicaId: CLINICA_B, valores: {} })).status, 400);
  assert.equal((await patch({ valores: { tipoIdent: '03' } })).status, 400);
  assert.equal((await patch({ valores: { identificacaoExecutante: 'automatico' } })).status, 400);
  for (const valores of [{ solicitanteDoContrato: true }, { atendimentoRN: 'N' }, { grauPart: '12' }]) {
    assert.equal((await patch({ valores })).status, 400);
  }
  const global = { tipoAtendimento: '03', seriado: false, identificacaoExecutante: 'cpf' };
  assert.equal((await patch({ valores: global })).status, 200);
  assert.deepEqual((await request(app, url, { headers: session() })).body.data, global);
  assert.equal((await patch({ convenioId: CONVENIO_A, valores: { regimeAtendimento: '02' } })).status, 200);
  assert.equal(vinculos[0].modeloFaturamento.regimeAtendimento, '02');
  assert.deepEqual(clinicas[0].tissModeloFaturamento, global);
  User.findById.mock.mockImplementation(() => ({
    select: async () => ({ _id: ATOR, clinicaId: CLINICA_B, isActive: true, tokenVersion: 1, role: 'administrador' })
  }));
  assert.deepEqual((await request(app, url)).body.data, {});
  assert.equal((await patch({ convenioId: CONVENIO_A, valores: {} })).status, 404);
  assert.equal(vinculos[0].modeloFaturamento.regimeAtendimento, '02');
  User.findById.mock.mockImplementation(() => ({
    select: async () => ({ _id: ATOR, clinicaId: CLINICA_A, isActive: true, tokenVersion: 1, role: 'administrador' })
  }));
  assert.deepEqual((await patch({ valores: { tipoAtendimento: '23' } })).body.data, { tipoAtendimento: '23' });
  assert.deepEqual((await patch({ valores: {} })).body.data, {});
  assert.equal(clinicas[0].tissModeloFaturamento, undefined);
  assert.deepEqual((await patch({ convenioId: CONVENIO_A, valores: {} })).body.data, {});
  assert.equal(vinculos[0].modeloFaturamento, undefined);
  ConcessaoTiss.find.mock.mockImplementation(() => query([{ capacidades: ['tiss.read', 'tiss.billing.manage'], revogadoEm: null }]));
  assert.equal((await request(app, url)).status, 403);
  assert.equal((await patch({ valores: {} })).status, 403);
});

const entidade = {
  codigo: 'FAT-SIM', nome: 'Nova faturadora sintética', documento: { tipo: 'cpf', numero: '00000000000' }, requestId: solicitacao(10)
};
const dadosContrato = {
  operadoraId: OPERADORA, entidadeFaturadoraId: FATURADORA, unidadeExecutanteId: UNIDADE, codigoPrestador: 'SIM-001',
  vigencia: { inicio: '2026-11-01', fim: '2027-04-01' }, comunicacao: '04.03.00', formatoRemessa: 'zip', limiteGuias: 60,
  regras: { autorizacao: 'por_procedimento', agruparPorCompetencia: true, separarSeriados: false, prazoEnvioDias: 30, permitirValorZero: true },
  catalogoTussVersao: EDICAO_TUSS, tarifas: [{ codigoTuss: CODIGO_TUSS, valorCentavos: 0, exigeAutorizacao: true }],
  requestId: solicitacao(20)
};

test('perfil assistencial busca a tabela 24 sem concessão financeira e protege a correção do membro', async t => {
  const { auth } = setup(t, { capacidades: null });
  const anterior = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = 're_fixture_local';
  t.after(() => { if (anterior === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = anterior; });
  const app = express();
  app.use(cookieParser(), express.json());
  app.use('/api/users', require('../src/modules/users/user.routes.js'));
  app.use((error, req, res, next) => error.code === 'EBADCSRFTOKEN' ? res.status(403).json({}) : next(error));
  const url = '/api/users/cbo?data=2026-12-17&q=';
  assert.equal((await request(app, url + '223605', { headers: {} })).status, 401);
  for (const q of ['223605', 'fisioterapeuta']) {
    const resposta = await request(app, url + q);
    assert.equal(resposta.status, 200);
    assert.ok(resposta.body.itens.some(item => item.codigo === '223605' && item.nome === 'Fisioterapeuta geral'));
  }
  const alvo = '000000000000000000000081';
  const perfil = { _id: alvo, role: 'fisioterapeuta', cboTiss: '000000' };
  const self = await request(app, '/api/users/me', { method: 'PATCH', headers: { ...session(), origin: ORIGIN },
    body: { cboTiss: 'Fisioterapeuta geral' } });
  assert.equal(self.status, 400);
  t.mock.method(User, 'findOne', filtro => ({ select: async () =>
    filtro.clinicaId === CLINICA_A && filtro._id === alvo ? perfil : null }));
  t.mock.method(User, 'findOneAndUpdate', (filtro, campos, opcoes) => {
    assert.deepEqual(filtro, { _id: alvo, clinicaId: CLINICA_A });
    assert.equal(opcoes.runValidators, true);
    return { select: async () => Object.assign(perfil, campos) };
  });
  const corrigir = (cboTiss, headers = session()) => request(app, '/api/users/membros/' + alvo, {
    method: 'PATCH', headers: { ...headers, origin: ORIGIN }, body: { cboTiss, conselhoProfissional: ' crefito ', conselhoUf: ' pe ', registroProf: '00123' }
  });
  assert.equal((await corrigir('000000')).status, 400);
  assert.equal((await corrigir('223605', session({ csrf: false }))).status, 403);
  assert.equal((await corrigir('223605')).status, 200);
  assert.equal(perfil.cboTiss, '223605');
  assert.equal(perfil.numeroRegistroProfissional, '00123');
  assert.equal(perfil.conselhoProfissional, 'CREFITO');
  assert.equal(perfil.conselhoUf, 'PE');
  for (const [role, clinicaId, status] of [['fisioterapeuta', CLINICA_A, 403], ['administrador', CLINICA_B, 404]]) {
    auth.mock.mockImplementation(() => ({ select: async () => ({ _id: ATOR, clinicaId, role, isActive: true, tokenVersion: 1 }) }));
    assert.equal((await corrigir('225125')).status, status);
  }
  assert.equal(perfil.cboTiss, '223605');
});

test('contrato aceita dois executantes da agenda, inclusive administrador, e rejeita recepção, inativo e outra clínica', async t => {
  prepararConfiguracao(t);
  const equipe = ['medico', 'administrador', 'recepcionista', 'medico', 'medico'].map((role, i) => ({
    _id: String(i + 81).padStart(24, '0'), name: 'Sintético ' + i, role, isActive: i !== 3,
    clinicaId: i === 4 ? CLINICA_B : CLINICA_A
  }));
  t.mock.method(User, 'find', filtro => query(equipe.filter(doc => atende(doc, filtro))));
  const app = makeApp();
  const lista = await request(app, '/api/tiss/configuracao/profissionais-executantes');
  assert.deepEqual(lista.body.data.map(p => p.id), equipe.slice(0, 2).map(p => p._id));
  const criar = pessoas => gravar(app, CONTRATOS, { ...dadosContrato, regras: { ...dadosContrato.regras,
    credenciamentosExecutantes: pessoas.map((doc, i) => ({ profissionalId: doc._id, codigoPrestador: '00000' + i }))
  } });
  for (const doc of equipe.slice(2)) assert.equal((await criar([doc])).status, 404);
  const salvo = await criar(equipe.slice(0, 2));
  assert.equal(salvo.status, 201);
  assert.deepEqual(salvo.body.data.regras.credenciamentosExecutantes.map(p => p.profissionalId), lista.body.data.map(p => p.id));
});

test('configuração de honorários e credenciamento é específica do contrato e valida profissional e tarifa', async t => {
  const { vinculos } = prepararConfiguracao(t);
  const profissionalId = '000000000000000000000081';
  const fora = '000000000000000000000082';
  t.mock.method(User, 'find', filtro => query(filtro.clinicaId === CLINICA_A &&
    (!filtro._id || filtro._id.$in.includes(profissionalId)) ? [{ _id: profissionalId, name: 'Executante sintético' }] : []));
  const app = makeApp();
  const url = '/api/tiss/configuracao/profissionais-executantes';
  assert.deepEqual((await request(app, url)).body.data, [{ id: profissionalId, nome: 'Executante sintético' }]);
  const criar = credenciamentosExecutantes => gravar(app, CONTRATOS, {
    ...dadosContrato, regras: { ...dadosContrato.regras, credenciamentosExecutantes },
    tarifas: dadosContrato.tarifas.map(tarifa => ({ ...tarifa, honorarios: 'equipe', grauPart: '12' }))
  });
  const credencial = { profissionalId, codigoPrestador: '001010', codigoTuss: CODIGO_TUSS, grauPart: '11' };
  assert.equal((await criar([credencial, credencial])).status, 400);
  assert.equal((await criar([{ ...credencial, profissionalId: fora }])).status, 404);
  assert.equal((await criar([{ ...credencial, codigoTuss: '00999999' }])).body.code, 'TISS_CREDENCIAMENTO_SEM_TARIFA');
  const resposta = await criar([credencial]);
  assert.equal(resposta.status, 201);
  assert.equal(resposta.body.data.tarifas[0].honorarios, 'equipe');
  assert.equal(resposta.body.data.tarifas[0].grauPart, '12');
  assert.deepEqual(resposta.body.data.regras.credenciamentosExecutantes, [credencial]);
  t.mock.method(ConvenioOperadora, 'findOneAndUpdate', (filtro, alteracao, opcoes) => {
    assert.ok(opcoes.session);
    const link = vinculos.find(doc => atende(doc, filtro));
    if (link) Object.assign(link, alteracao.$set);
    return query(link);
  });
  const urlConvenio = '/api/tiss/convenios/' + CONVENIO_A + '/credenciamentos';
  const operador = { profissionalId, codigoPrestador: '001111' };
  const credenciar = (credenciamentos, headers = { ...session(), origin: ORIGIN }) =>
    request(app, urlConvenio, { method: 'PUT', body: { credenciamentos }, headers });
  assert.equal((await credenciar([operador], { ...session({ csrf: false }), origin: ORIGIN })).status, 403);
  assert.equal((await credenciar([{ ...operador, grauPart: '11' }])).status, 400);
  assert.equal((await credenciar([{ profissionalId, cpf: '11111111111' }])).status, 400);
  assert.equal((await credenciar([{ profissionalId, cpf: '52998224726' }])).status, 400);
  const porCpf = { profissionalId, cpf: '52998224725' };
  assert.deepEqual((await credenciar([porCpf])).body.data, [porCpf]);
  assert.deepEqual((await credenciar([operador])).body.data, [operador]);
  assert.deepEqual((await request(app, urlConvenio)).body.data, [operador]);
  User.findById.mock.mockImplementation(() => ({
    select: async () => ({ _id: ATOR, clinicaId: CLINICA_B, isActive: true, tokenVersion: 1, role: 'administrador' })
  }));
  assert.deepEqual((await request(app, url)).body.data, []);
  assert.equal((await request(app, urlConvenio)).status, 404);
  assert.equal((await credenciar([])).status, 404);
});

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

  const dadosDoFormulario = { nome: 'Clínica Fictícia E2E', documento: { tipo: 'cnpj', numero: '00000000000000' },
    requestId: solicitacao(12) };
  const cadastrada = await gravar(app, FATURADORAS, dadosDoFormulario);
  assert.equal(cadastrada.status, 201);
  assert.equal(cadastrada.body.data.codigo, dadosDoFormulario.requestId);
  assert.ok((await request(app, FATURADORAS)).body.data.itens.some(item => item.id === cadastrada.body.data.id));
});

test('contrato exige referências da clínica e preços vinculados a uma edição TUSS vigente', { timeout: 4000 }, async t => {
  const { contratos, vinculos } = prepararConfiguracao(t);
  const app = makeApp();
  const contrato = { codigo: 'SIM-C', ...dadosContrato };
  assert.equal((await gravar(app, CONTRATOS, { ...contrato, codigo: '..' })).status, 400);
  assert.equal((await gravar(app, CONTRATOS, { ...contrato, entidadeFaturadoraId: FATURADORA_EXTERNA })).status, 404);
  vinculos[0].clinicaId = CLINICA_B;
  assert.equal((await gravar(app, CONTRATOS, contrato)).body.code, 'TISS_OPERADORA_SEM_VINCULO');
  vinculos[0].clinicaId = CLINICA_A;
  vinculos[0].convenioId = CONVENIO_B;
  assert.equal((await gravar(app, CONTRATOS, contrato)).body.code, 'TISS_OPERADORA_SEM_VINCULO');
  vinculos[0].convenioId = CONVENIO_A;
  assert.equal((await gravar(app, CONTRATOS, { ...contrato, tarifas: [] })).body.code, 'TISS_TARIFAS_NECESSARIAS');
  assert.equal((await gravar(app, CONTRATOS, { ...contrato, catalogoTussVersao: '202610' })).body.code, 'TISS_CATALOGO_NAO_ENCONTRADO');
  const tarifa = contrato.tarifas[0];
  assert.equal((await gravar(app, CONTRATOS, { ...contrato, tarifas: [tarifa, tarifa] })).body.code, 'TISS_TARIFAS_INVALIDAS');
  assert.equal((await gravar(app, CONTRATOS, { ...contrato, tarifas: [{ ...tarifa, exigeAutorizacao: undefined }] })).body.code, 'TISS_TARIFAS_INVALIDAS');
  assert.equal((await gravar(app, CONTRATOS, { ...contrato, tarifas: [{ ...tarifa, codigoTuss: '00999999' }] })).body.code, 'TISS_TARIFA_TERMO_NAO_VIGENTE');
  assert.equal((await gravar(app, CONTRATOS, { ...contrato, tarifas: [{ ...tarifa, valorCentavos: 1.5 }] })).status, 400);
  OperadoraTiss.listIndexes.mock.mockImplementation(async () => []);
  assert.equal((await gravar(app, CONTRATOS, contrato)).status, 503);
  OperadoraTiss.listIndexes.mock.mockImplementation(async () => [{ key: { registroAns: 1 }, unique: true }]);
  assert.equal(contratos.length, 0);
  const semEdicao = { ...contrato, catalogoTussVersao: undefined };
  const criada = await gravar(app, CONTRATOS, semEdicao);
  assert.equal(criada.status, 201);
  assert.equal(criada.body.data.catalogoTussVersao, EDICAO_TUSS);
  assert.equal(criada.body.data.limiteOperacionalGuias, 50);
  assert.equal((await gravar(app, CONTRATOS, semEdicao)).status, 200);
  const url = CONTRATOS + '/SIM-C/tarifas/' + CODIGO_TUSS;
  assert.deepEqual((await request(app, url + '?data=2026-12-31')).body.data, {
    contrato: 'SIM-C', contratoVersao: 1, codigoTuss: CODIGO_TUSS, catalogoTussVersao: EDICAO_TUSS,
    valorCentavos: 0, exigeAutorizacao: true
  });
  assert.equal((await request(app, url + '?data=2027-01-01')).body.code, 'TISS_TERMO_NAO_VIGENTE');
});

test('contrato mantém vigência declarada, correção de mesmo início, histórico e exclusão mútua de revisões', { timeout: 4000 }, async t => {
  const { contratos, vinculos } = prepararConfiguracao(t);
  const app = makeApp();
  const chave = CONTRATOS + '/SIM-C';
  const revisoes = chave + '/revisoes';
  const modeloFaturamento = { regimeAtendimento: '02', solicitanteDoContrato: true };
  assert.equal((await gravar(app, CONTRATOS, { codigo: 'SIM-C', ...dadosContrato,
    regras: { ...dadosContrato.regras, modeloFaturamento } })).status, 201);
  vinculos.length = 0; // Revisões continuam disponíveis para contratos legados.
  const inicial = structuredClone(contratos[0]);
  const revisao = { ...dadosContrato, vigencia: { inicio: '2026-12-01', fim: '2026-12-31' }, expectedRevision: 1, requestId: solicitacao(21) };
  const publicada = await gravar(app, revisoes, revisao);
  assert.equal(publicada.status, 201);
  assert.deepEqual(publicada.body.data.regras.modeloFaturamento, modeloFaturamento);
  assert.equal((await gravar(app, revisoes, revisao)).status, 200);
  assert.equal((await gravar(app, revisoes, { ...revisao, requestId: solicitacao(22) })).status, 409);
  const corrigida = { ...revisao, expectedRevision: 2, requestId: solicitacao(23), limiteGuias: 20,
    regras: { ...revisao.regras, modeloFaturamento: {} } };
  const corrida = await Promise.all([
    gravar(app, revisoes, corrigida),
    gravar(app, revisoes, { ...corrigida, requestId: solicitacao(24) })
  ]);
  assert.deepEqual(corrida.map(resultado => resultado.status).sort(), [201, 409]);
  assert.equal(contratos.length, 3);
  assert.deepEqual(contratos[0], inicial);
  const anterior = (await request(app, chave + '?versao=1')).body.data;
  assert.deepEqual(anterior.regras.modeloFaturamento, modeloFaturamento);
  assert.deepEqual((await request(app, chave + '?versao=3')).body.data.regras.modeloFaturamento, {});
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

test('rascunho separado, correção retroativa sem movimento e bloqueio na competência consolidada', { timeout: 4000 }, async t => {
  const { contratos, faturamentos } = prepararConfiguracao(t);
  const anotacoes = [];
  AutorizacaoTiss.find.mock.restore();
  const consultarAnotacoes = t.mock.method(AutorizacaoTiss.collection, 'find', async (filtro, opcoes) => {
    assert.equal(String(filtro.clinicaId), CLINICA_A);
    assert.equal(filtro.codigoContrato, 'SIM-C');
    assert.equal(opcoes.session.withTransaction, sessao.withTransaction);
    assert.deepEqual(opcoes.projection, {
      'eventos.tipo': 1,
      'eventos.sessaoId': 1,
      'eventos.dataRealizacao': 1,
      _id: 0
    });
    return { toArray: async () => anotacoes };
  });
  const sessao = { withTransaction: fn => fn(sessao), async endSession() {} };
  mongoose.connection.startSession.mock.mockImplementation(async () => sessao);
  const app = makeApp();
  const entrada = { ...dadosContrato, nome: 'Fisioterapia ambulatorial', codigo: 'SIM-C' };
  const chave = CONTRATOS + '/SIM-C';
  const revisoes = chave + '/revisoes';
  const futura = { inicio: '2026-12-02', fim: null };
  const draft = await gravar(app, CONTRATOS, { ...entrada, rascunho: true, entidadeFaturadoraId: undefined,
    codigoPrestador: undefined, vigencia: futura, tarifas: [] });
  assert.equal(draft.status, 201);
  assert.equal(draft.body.data.estado, 'rascunho');
  assert.equal((await request(app, chave + '/tarifas/' + CODIGO_TUSS + '?data=2026-12-02')).status, 404);
  delete entrada.codigo;
  const publicada = await gravar(app, revisoes, { ...entrada, expectedRevision: 1, vigencia: futura, requestId: solicitacao(301) });
  assert.equal(publicada.status, 201);
  faturamentos.push({ clinicaId: CLINICA_B, lotes: [{ codigoContrato: 'SIM-C', competencias: ['2026-12'] }] });
  const corrigida = await gravar(app, revisoes, { ...entrada, expectedRevision: 2,
    vigencia: { inicio: '2026-12-01' }, requestId: solicitacao(302) });
  assert.equal(corrigida.status, 201);
  for (const data of ['2026-12-01', '2026-12-02']) {
    assert.equal((await request(app, chave + '?data=' + data)).body.data.versao, 3);
  }
  assert.equal((await request(app, chave + '?versao=2')).body.data.vigenciaEfetiva, null);
  assert.equal(contratos[1].vigencia.inicio, '2026-12-02');
  anotacoes.push({ eventos: [
    { tipo: 'realizacao', sessaoId: '000000000000000000000090', dataRealizacao: futura.inicio },
    { tipo: 'faturamento', sessaoId: '000000000000000000000090' }
  ] });
  const manual = await gravar(app, revisoes, { ...entrada, expectedRevision: 3, vigencia: futura, requestId: solicitacao(306) });
  assert.equal(manual.status, 409);
  assert.equal(manual.body.code, 'TISS_VIGENCIA_FATURADA');
  assert.equal(contratos.length, 3);
  anotacoes.length = 0;
  faturamentos.push({ clinicaId: CLINICA_A, lotes: [{ codigoContrato: 'SIM-C', competencias: ['2026-12'] }] });
  const motivo = await gravar(app, revisoes, { ...entrada, expectedRevision: 3, vigencia: futura, requestId: solicitacao(303) });
  assert.equal(motivo.body.code, 'TISS_VIGENCIA_FATURADA');
  assert.equal(contratos.length, 3);
  assert.equal(consultarAnotacoes.mock.callCount(), 3);
});

test('carteira e cobertura são gravadas sem contrato e só habilitam planejamento com contrato elegível', { timeout: 4000 }, async t => {
  const { coberturas, vinculos } = prepararConfiguracao(t);
  const app = makeApp();
  const entrada = { convenioId: CONVENIO_A, carteira: '000123', vigencia: { inicio: '2026-10-01' }, requestId: solicitacao(304) };
  assert.equal((await gravar(app, COBERTURAS, { ...entrada, convenioId: CONVENIO_B })).status, 404);
  const criada = await gravar(app, COBERTURAS, entrada);
  assert.equal(criada.status, 201);
  assert.equal(criada.body.data.codigo, entrada.requestId);
  assert.equal(criada.body.data.codigoContrato, null);
  assert.deepEqual(criada.body.data.vigenciaDeclarada, { inicio: entrada.vigencia.inicio, fim: null });
  const elegiveis = '/api/tiss/convenios/' + CONVENIO_A + '/contratos?data=2026-11-01';
  assert.deepEqual((await request(app, elegiveis)).body.data, []);
  await assert.rejects(resolverCoberturaVigente(CLINICA_A, PACIENTE, criada.body.data.codigo, '2026-11-01'), { code: 'TISS_CONTRATO_PENDENTE' });
  assert.equal((await gravar(app, CONTRATOS, { codigo: 'SIM-C', nome: 'Fisioterapia ambulatorial', ...dadosContrato })).status, 201);
  assert.deepEqual((await request(app, elegiveis)).body.data, [{ codigo: 'SIM-C', nome: 'Fisioterapia ambulatorial' }]);
  const planejamento = await resolverCoberturaVigente(CLINICA_A, PACIENTE, criada.body.data.codigo, '2026-11-01');
  assert.equal(planejamento.contrato.codigo, 'SIM-C');
  assert.equal(planejamento.contrato.operadoraId, OPERADORA);
  const associada = await gravar(app, COBERTURAS, { ...entrada, vigencia: { inicio: '2026-11-01' }, requestId: solicitacao(305) });
  assert.equal(associada.body.data.codigoContrato, 'SIM-C');
  assert.equal(coberturas.length, 2);
  assert.deepEqual((await request(app, elegiveis.replace('2026-11-01', '2027-01-02'))).body.data, []);
  vinculos[0].clinicaId = CLINICA_B;
  await assert.rejects(resolverCoberturaVigente(CLINICA_A, PACIENTE, criada.body.data.codigo, '2026-11-01'), { code: 'TISS_CONTRATO_PENDENTE' });
});

test('vigência não confunde uma realização futura com outra sessão já faturada', { timeout: 4000 }, async t => {
  prepararConfiguracao(t);
  const app = makeApp();
  const contrato = { ...dadosContrato, codigo: 'SIM-C' };
  assert.equal((await gravar(app, CONTRATOS, contrato)).status, 201);
  const eventos = [
    { tipo: 'realizacao', sessaoId: 'A', dataRealizacao: '2026-11-15' },
    { tipo: 'faturamento', sessaoId: 'A' },
    { tipo: 'realizacao', sessaoId: 'B', dataRealizacao: '2026-12-10' }
  ];
  AutorizacaoTiss.find.mock.mockImplementation(filtro => {
    assert.equal(filtro.clinicaId, CLINICA_A);
    assert.equal(filtro.codigoContrato, contrato.codigo);
    return query([{ eventos }]);
  });
  const path = CONTRATOS + '/SIM-C/revisoes';
  const revisao = { ...dadosContrato, vigencia: { inicio: '2026-12-01' }, expectedRevision: 1, requestId: solicitacao(306) };
  assert.equal((await gravar(app, path, revisao)).status, 201);
  eventos.push({ tipo: 'faturamento', sessaoId: 'B' });
  const bloqueio = await gravar(app, path, { ...revisao, expectedRevision: 2, requestId: solicitacao(307) });
  assert.equal(bloqueio.body.code, 'TISS_VIGENCIA_FATURADA');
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
  const listadas = (await request(app, COBERTURAS)).body.data.itens;
  assert.equal(listadas.length, 2);
  assert.equal(listadas[0].finalCarteira, '-001');
  assert.equal(Object.hasOwn(listadas[0], 'carteira'), false);
  assert.equal((await request(app, COBERTURAS + '/A?data=2026-12-20')).status, 200);
  assert.equal((await request(app, COBERTURAS + '/A?data=2026-12-21')).body.code, 'TISS_COBERTURA_NAO_VIGENTE');
  const revisao = { codigoContrato, ativo: false, vigencia: { inicio: '2026-12-21' }, expectedRevision: 1, requestId: solicitacao(33) };
  assert.equal((await gravar(app, COBERTURAS + '/A/revisoes', { ...revisao, codigoContrato: 'SIM-C2' })).body.code, 'TISS_CONTRATO_DA_COBERTURA');
  assert.equal((await gravar(app, COBERTURAS + '/A/revisoes', revisao)).status, 201);
  assert.equal(coberturas.at(-1).carteira, cobertura.carteira);
  assert.equal(coberturas.at(-1).validadeCarteira, cobertura.validadeCarteira);
  assert.equal((await request(app, COBERTURAS + '/A?data=2026-12-21')).status, 404);
  assert.equal(Object.hasOwn((await request(app, COBERTURAS + '/A?versao=1')).body.data, 'carteira'), false);
  const caminhoCarteira = COBERTURAS + '/A?versao=1&identificacao=carteira';
  const identificacao = await request(app, caminhoCarteira);
  assert.equal(identificacao.body.data.carteira, cobertura.carteira);
  assert.match(identificacao.headers['cache-control'], /no-store/);
  ConcessaoTiss.find.mock.mockImplementationOnce(() => query([{ capacidades: ['tiss.read', 'tiss.auth.manage'], revogadoEm: null }]));
  assert.equal((await request(app, caminhoCarteira)).status, 403);

  User.findById.mock.mockImplementation(() => ({
    select: async () => ({ _id: ATOR, clinicaId: CLINICA_B, isActive: true, tokenVersion: 1, role: 'administrador' })
  }));
  assert.equal((await request(app, CONTRATOS + '/SIM-C')).status, 404);
  assert.equal((await request(app, COBERTURAS + '/A')).status, 404);
  ConcessaoTiss.find.mock.mockImplementationOnce(() => query([{ capacidades: ['tiss.read', 'tiss.config.manage'], revogadoEm: null }]));
  assert.equal((await request(app, caminhoCarteira)).status, 404);
  assert.deepEqual(paciente.mock.calls.at(-1).arguments[0], { clinicaId: CLINICA_B, _id: PACIENTE });
});

test('autorizações exigem concessão própria e ficam desativadas com o módulo', { timeout: 4000 }, async t => {
  setup(t);
  const path = '/api/tiss/autorizacoes?data=2026-11-27';
  assert.equal((await request(makeApp(false), path)).body.code, 'TISS_DESABILITADO');
  assert.equal((await request(makeApp(), path)).status, 403);
});

test('lotes exigem capacidade, Origin, CSRF e permissão própria para download', { timeout: 4000 }, async t => {
  const { grants } = setup(t, { capacidades: ['tiss.read'] });
  const url = '/api/tiss/lotes/previsao';
  assert.equal((await gravar(makeApp(false), url, {})).body.code, 'TISS_DESABILITADO');
  const app = makeApp();
  assert.equal((await gravar(app, url, {})).status, 403);
  grants.mock.mockImplementation(() => query([{ revogadoEm: null, capacidades: ['tiss.read', 'tiss.billing.manage'] }]));
  assert.equal((await gravar(app, url, {}, { ...session(), origin: 'https://teste-invalido.invalid' })).status, 403);
  assert.equal((await gravar(app, url, {}, { ...session({ csrf: false }), origin: ORIGIN })).status, 403);
  assert.equal((await gravar(app, url, { clinicaId: CLINICA_B })).status, 400);
  assert.equal((await request(app, '/api/tiss/lotes/' + CLINICA_A + '/000000000001/arquivo')).status, 403);
});

test('projeção assistencial do TISS fica atrás da flag e da permissão de autorizações', { timeout: 4000 }, async t => {
  setup(t);
  const path = '/api/tiss/execucoes';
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

test('visão de faturamento pagina sessões pendentes e preserva as permissões da autorização', { timeout: 4000 }, async t => {
  const { grants } = setup(t, { capacidades: ['tiss.read', 'tiss.billing.manage'] });
  const ids = [1, 2, 3, 4].map(valor => String(valor).padStart(24, '0'));
  const eventos = ids.map(sessaoId => ({
    sessaoId, tipo: 'realizacao', codigoTuss: CODIGO_TUSS, dataRealizacao: '2026-11-25', referencia: 'sim:privada'
  }));
  const doc = { ...autorizacao, _id: ids[0], operadoraId: OPERADORA, senhaCifrada: 'sim:segredo',
    eventos: [...eventos, { sessaoId: ids[1], tipo: 'comprovacao' }, { sessaoId: ids[2], tipo: 'faturamento' }],
    emissoes: [{ sessaoId: ids[3] }] };
  const buscar = t.mock.method(AutorizacaoTiss, 'find', filtro => {
    assert.deepEqual(filtro, { clinicaId: CLINICA_A, 'eventos.tipo': 'realizacao', _id: { $lt: ids[3] } });
    const resultado = query([doc, { ...doc, _id: ids[1] }]);
    resultado.schemaLevelProjections = () => resultado;
    return resultado;
  });
  t.mock.method(Patient, 'find', filtro => {
    assert.deepEqual(filtro, { clinicaId: CLINICA_A, _id: { $in: [PACIENTE] } });
    return query([{ _id: PACIENTE, name: 'Paciente sintético' }]);
  });
  t.mock.method(User, 'find', filtro => {
    assert.deepEqual(filtro, { clinicaId: CLINICA_A, _id: { $in: [SOLICITANTE] } });
    return query([{ _id: SOLICITANTE, name: 'Solicitante sintética' }]);
  });

  const app = makeApp();
  const url = AUTORIZACOES + '?visao=faturamento&limite=1&cursor=' + ids[3];
  assert.equal((await request(makeApp(false), url)).body.code, 'TISS_DESABILITADO');
  assert.equal((await request(app, AUTORIZACOES)).status, 403);
  assert.equal((await request(app, AUTORIZACOES + '/' + ids[0])).status, 403);
  assert.equal((await gravar(app, AUTORIZACOES + '/' + ids[0] + '/sessoes/' + ids[1] + '/comprovacao', {})).status, 403);
  assert.equal((await request(app, url + '&clinicaId=' + CLINICA_B)).status, 400);
  const resposta = await request(app, url);
  assert.equal(resposta.status, 200);
  assert.equal(resposta.headers['cache-control'], 'private, no-store');
  const { itens: [item], proximoCursor } = resposta.body.data;
  assert.equal(proximoCursor, ids[0]);
  assert.equal(item.pacienteNome, 'Paciente sintético');
  assert.equal(item.solicitanteNome, 'Solicitante sintética');
  assert.deepEqual(item.sessoes.map(sessao => [sessao.id, sessao.pendencias]), [
    [ids[0], ['TISS_COMPROVACAO_NECESSARIA']], [ids[1], []]
  ]);
  assert.doesNotMatch(JSON.stringify(item), /senhaCifrada|sim:privada|sim:segredo|auditoria/);
  grants.mock.mockImplementation(() => query([{ revogadoEm: null, capacidades: ['tiss.read', 'tiss.auth.manage'] }]));
  assert.equal((await request(app, url)).status, 403);
  assert.equal(buscar.mock.callCount(), 1);
});

test('faturamento sem sessões oferece somente convênios e profissionais da própria clínica', async t => {
  const { auth } = setup(t, { capacidades: ['tiss.read', 'tiss.billing.manage'] });
  const usuario = { _id: ATOR, clinicaId: CLINICA_A, isActive: true, tokenVersion: 1, role: 'administrador' };
  auth.mock.mockImplementation(() => ({ select: async () => usuario }));
  t.mock.method(AutorizacaoTiss, 'find', filtro => {
    assert.equal(filtro.clinicaId, usuario.clinicaId);
    return query([]);
  });
  t.mock.method(ConvenioOperadora, 'distinct', (campo, filtro) => ({ read: async () => {
    assert.equal(campo, 'operadoraId');
    assert.deepEqual(filtro, { clinicaId: usuario.clinicaId });
    return filtro.clinicaId === CLINICA_A ? [OPERADORA] : [];
  } }));
  t.mock.method(User, 'find', filtro => {
    assert.deepEqual(filtro, { clinicaId: usuario.clinicaId, isActive: true, role: { $ne: 'recepcionista' } });
    return query(filtro.clinicaId === CLINICA_A ? [{ _id: SOLICITANTE, name: 'Profissional sintético' }] : []);
  });
  t.mock.method(Appointment, 'exists', filtro => ({ read: async () => filtro.clinicaId === CLINICA_A }));
  t.mock.method(ExecucaoAssistencial, 'exists', filtro => ({ read: async () => {
    assert.deepEqual(filtro, { clinicaId: usuario.clinicaId, modalidade: 'convenio' });
    return null;
  } }));
  const app = makeApp();
  const url = AUTORIZACOES + '?visao=faturamento&contexto=1';
  const primeira = await request(app, url);
  assert.equal(primeira.status, 200);
  assert.deepEqual(primeira.body.data.itens, []);
  assert.deepEqual(primeira.body.data.contexto, {
    operadoras: [[OPERADORA, 'Operadora Sintética']], profissionais: [[SOLICITANTE, 'Profissional sintético']],
    temAgendamentosConvenio: true, temExecucoesConvenio: false
  });
  usuario.clinicaId = CLINICA_B;
  const segunda = await request(app, url);
  assert.equal(segunda.status, 200);
  assert.deepEqual(segunda.body.data.contexto, {
    operadoras: [], profissionais: [], temAgendamentosConvenio: false, temExecucoesConvenio: false
  });
});

function prepararAutorizacoes(t) {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-27T15:00:00.000Z') });
  const config = prepararConfiguracao(t, { capacidades: ['tiss.read', 'tiss.auth.manage'] });
  config.contratos.push({ ...dadosContrato, clinicaId: CLINICA_A, codigo: 'SIM-C', versao: 1,
    tarifas: [...dadosContrato.tarifas, { ...dadosContrato.tarifas[0], codigoTuss: OUTRO_TUSS }] });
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

test('revisão da autorização preserva saldo consumido, origem histórica e marca de emissão', async t => {
  const { docs } = prepararAutorizacoes(t);
  const app = makeApp();
  const criada = await gravar(app, AUTORIZACOES, { ...autorizacao, procedimentos: [
    { codigoTuss: CODIGO_TUSS, quantidadeAutorizada: 10 }
  ] });
  assert.equal(criada.status, 201);
  const url = AUTORIZACOES + '/' + criada.body.data.id;
  for (const n of [71, 72]) {
    assert.equal((await gravar(app, url + '/sessoes', { ...sessaoRealizada, referencia: 'sim:' + n, requestId: solicitacao(n) })).status, 201);
  }
  const doc = docs[0];
  doc.emissoes = [{ sessaoId: doc.eventos[0].sessaoId, emissaoId: ATOR, numeroGuia: 'SIM' }];
  const anteriores = JSON.stringify({ eventos: doc.eventos, emissoes: doc.emissoes, solicitante: doc.solicitante });
  AutorizacaoTiss.updateOne.mock.mockImplementation(async (filtro, update) => {
    if (!atende(doc, filtro)) return { modifiedCount: 0 };
    Object.assign(doc, update.$set);
    doc.revisao += update.$inc.revisao;
    doc.revisoesCadastro = [...(doc.revisoesCadastro ?? []), update.$push.revisoesCadastro];
    return { modifiedCount: 1 };
  });
  const entrada = { expectedRevision: doc.revisao, vigencia: autorizacao.vigencia, requestId: solicitacao(73),
    procedimentos: [{ codigoTuss: CODIGO_TUSS, quantidadeAutorizada: 11 }], ajusteSolicitante: { cbo: '223605' }, motivoCboDesconhecido: null };
  const editar = (body, headers = { ...session(), origin: ORIGIN }) => request(app, url, { method: 'PATCH', body, headers });
  assert.equal((await editar(entrada, { ...session({ csrf: false }), origin: ORIGIN })).status, 403);
  assert.equal((await editar({ ...entrada, vigencia: { ...entrada.vigencia, fim: '2026-11-24' } })).body.code, 'TISS_REVISAO_VIGENCIA_INVALIDA');
  assert.equal((await editar({ ...entrada, procedimentos: [{ codigoTuss: CODIGO_TUSS, quantidadeAutorizada: 1 }] })).body.code, 'TISS_REVISAO_SESSOES_INVALIDA');
  const resposta = await editar(entrada);
  assert.equal(resposta.status, 200);
  assert.equal(resposta.body.data.solicitante.cbo, '223605');
  assert.equal(resposta.body.data.solicitante.origemCbo, 'ajuste_autorizacao');
  assert.equal(resposta.body.data.contagem.disponiveis, 9);
  assert.equal(resposta.body.data.contagem.faturadas, 1);
  assert.equal((await editar(entrada)).status, 200);
  assert.equal((await editar({ ...entrada, requestId: solicitacao(74) })).status, 409);
  assert.equal(doc.revisoesCadastro.length, 1);
  assert.equal(JSON.stringify({ eventos: doc.eventos, emissoes: doc.emissoes, solicitante: doc.solicitante }), anteriores);
  const outraRevisao = { ...entrada, expectedRevision: doc.revisao, requestId: solicitacao(75) };
  assert.equal((await editar({ ...outraRevisao, ajusteSolicitante: { cbo: '' } })).status, 400);
  const semCboNovo = await editar({ ...outraRevisao, ajusteSolicitante: {} });
  assert.equal(semCboNovo.status, 200);
  assert.equal(semCboNovo.body.data.solicitante.cbo, '223605');
  User.findById.mock.mockImplementation(() => ({ select: async () => ({ _id: ATOR, clinicaId: CLINICA_B, isActive: true, tokenVersion: 1 }) }));
  assert.equal((await editar(entrada)).status, 404);
});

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

test('solicitantes externos são reutilizados por conselho, UF e registro somente na mesma clínica', async t => {
  const { docs } = prepararAutorizacoes(t);
  const externos = persistenciaConfiguracao(t, SolicitanteExternoTiss, [], { revisao: 0 });
  const app = makeApp();
  const url = AUTORIZACOES + '/solicitantes-externos';
  const dados = { nome: 'Solicitante externo sintético', conselho: 'CRM', uf: 'PE', registro: '00123', cbo: '225125' };
  assert.equal((await gravar(app, url, { dados, requestId: solicitacao(61) }, { ...session({ csrf: false }), origin: ORIGIN })).status, 403);
  assert.equal((await gravar(app, url, { dados: { ...dados, cbo: '999999' }, requestId: solicitacao(61) })).status, 400);
  const [resposta, repetida] = await Promise.all([61, 62].map(n => gravar(app, url, { dados, requestId: solicitacao(n) })));
  assert.deepEqual([resposta.status, repetida.status].sort(), [200, 201]);
  assert.equal(repetida.body.data.id, resposta.body.data.id);
  assert.equal(externos.length, 1);
  const externo = { ...autorizacao, solicitanteId: undefined, solicitanteExternoId: resposta.body.data.id };
  assert.equal((await gravar(app, AUTORIZACOES, { ...externo, motivoCboDesconhecido: 'Tentativa indevida' })).body.code,
    'TISS_CBO_EXCECAO_INCOMPATIVEL');
  const vinculada = await gravar(app, AUTORIZACOES, externo);
  assert.equal(vinculada.status, 201);
  assert.equal(vinculada.body.data.solicitanteId, null);
  assert.equal(vinculada.body.data.solicitanteNome, dados.nome);
  assert.equal(docs[0].solicitante.registro, '00123');
  const consultar = async id => (await request(app, AUTORIZACOES + '/' + id)).body.data.solicitante;
  const original = await consultar(vinculada.body.data.id);
  assert.equal(original.cbo, '225125');
  assert.equal(original.cboDescricao, 'Médico clínico');
  assert.equal(original.origemCbo, 'snapshot_autorizacao');

  const parcial = await gravar(app, url, { dados: { nome: 'Outro solicitante sintético' }, requestId: solicitacao(63) });
  assert.equal(parcial.status, 201);
  assert.equal((await gravar(app, AUTORIZACOES, { ...externo, solicitanteExternoId: parcial.body.data.id,
    numeroGuia: 'EXTERNA-2', requestId: solicitacao(64) })).status, 201);
  assert.deepEqual(docs[1].solicitante, { nome: 'Outro solicitante sintético' });
  const comAjuste = await gravar(app, AUTORIZACOES, { ...externo, numeroGuia: 'EXTERNA-3',
    requestId: solicitacao(66), cboSolicitante: '225142' });
  assert.equal(comAjuste.status, 201);
  assert.equal(docs[2].solicitante.cbo, '225125');
  assert.equal(docs[2].ajusteSolicitante.cbo, '225142');
  assert.equal((await consultar(comAjuste.body.data.id)).origemCbo, 'ajuste_autorizacao');
  assert.equal(externos[0].dados.cbo, '225125');
  assert.equal((await gravar(app, AUTORIZACOES, { ...externo, cboSolicitante: '999999' })).status, 400);
  const excecao = { ...externo, solicitanteExternoId: parcial.body.data.id, numeroGuia: 'EXTERNA-4',
    requestId: solicitacao(67), motivoCboDesconhecido: 'CBO não obtido após contato com o solicitante.' };
  const semTentativa = await gravar(app, AUTORIZACOES, excecao);
  assert.equal(semTentativa.status, 422);
  assert.equal(semTentativa.body.code, 'TISS_CBO_EXCECAO_INCOMPATIVEL');
  const justificada = await gravar(app, AUTORIZACOES, { ...excecao, tentativaObterCboConfirmada: true });
  assert.equal(justificada.status, 201);
  const detalheExcecao = (await request(app, AUTORIZACOES + '/' + justificada.body.data.id)).body.data;
  assert.equal(detalheExcecao.motivoCboDesconhecido, excecao.motivoCboDesconhecido);
  assert.equal(detalheExcecao.solicitante.cbo, undefined);

  User.findById.mock.mockImplementation(() => ({
    select: async () => ({ _id: ATOR, clinicaId: CLINICA_B, isActive: true, tokenVersion: 1, role: 'administrador' })
  }));
  assert.deepEqual((await request(app, url)).body.data.itens, []);
  assert.equal((await gravar(app, AUTORIZACOES, { ...externo, requestId: solicitacao(65) })).status, 404);
  const outraClinica = await gravar(app, url, { dados, requestId: solicitacao(61) });
  assert.equal(outraClinica.status, 201);
  assert.notEqual(outraClinica.body.data.id, resposta.body.data.id);
});

test('cadastro de autorização interna aceita CBO da tabela 24 sem alterar a credencial do membro', async t => {
  const { docs, solicitante } = prepararAutorizacoes(t);
  solicitante.mock.mockImplementation(() => query({ _id: SOLICITANTE, cboTiss: '223605' }));
  const app = makeApp();
  const criada = await gravar(app, AUTORIZACOES, { ...autorizacao, cboSolicitante: '225125' });
  assert.equal(criada.status, 201);
  assert.equal(docs[0].solicitante.cbo, '223605');
  const detalhe = (await request(app, AUTORIZACOES + '/' + criada.body.data.id)).body.data.solicitante;
  assert.equal(detalhe.cbo, '225125');
  assert.equal(detalhe.cboDescricao, 'Médico clínico');
  assert.equal(detalhe.origemCbo, 'ajuste_autorizacao');
});

test('busca TUSS 24 encontra ocupação por código e nome sem oferecer o CBO excepcional', async t => {
  prepararAutorizacoes(t);
  const app = makeApp();
  const url = AUTORIZACOES + '/cbo?data=2026-12-01&q=';
  const buscar = async q => (await request(app, url + encodeURIComponent(q))).body.data;
  assert.deepEqual((await buscar('225125')).itens, [{ codigo: '225125', nome: 'Médico clínico' }]);
  assert.ok((await buscar('medico clinico')).itens.some(item => item.codigo === '225125'));
  assert.deepEqual((await buscar('999999')).itens, []);
});

test('senha da autorização é cifrada, autenticada pelo escopo e excluída das respostas', { timeout: 4000 }, async t => {
  const { docs } = prepararAutorizacoes(t);
  const app = makeApp();
  const senha = ' SENHA-SIM-001 ';
  const solicitacaoOriginal = { guiaPrincipal: '001234', tipoIdent: '03', validadeSenha: '2026-11-23' };
  const entrada = { ...autorizacao, senha, solicitacaoOriginal };
  assert.equal((await gravar(app, AUTORIZACOES, { ...autorizacao, solicitacaoOriginal })).status, 422);
  assert.equal((await gravar(app, AUTORIZACOES, { ...entrada, solicitacaoOriginal: { tipoIdent: '00' } })).status, 400);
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
  assert.deepEqual(detalhe.body.data.solicitacaoOriginal, solicitacaoOriginal);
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

  const sessaoEmitida = outras[0].body.data.sessaoId;
  const marcacao = { emissaoId: VINCULO, numeroGuia: '00000000000000000010' };
  docs[0].emissoes = [
    { sessaoId: sessaoEmitida, ...marcacao },
    { sessaoId: feita.body.data.sessaoId, ...marcacao }
  ];
  const aposEmissao = (await request(app, detalhe)).body.data;
  assert.deepEqual(aposEmissao.contagem, { ...esgotada.contagem, faturadas: 2 });
  assert.deepEqual(aposEmissao.procedimentos.map(item => [item.codigoTuss, item.faturadas]), [[CODIGO_TUSS, 1], [OUTRO_TUSS, 1]]);
  assert.deepEqual(aposEmissao.sessoes.find(item => item.id === sessaoEmitida).emissao,
    { id: marcacao.emissaoId, numeroGuia: marcacao.numeroGuia });
  const listada = (await request(app, AUTORIZACOES + '?pacienteId=' + PACIENTE)).body.data.itens[0];
  assert.deepEqual(listada.contagem, aposEmissao.contagem);
  assert.deepEqual(listada.procedimentos, aposEmissao.procedimentos);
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

const EVOLUCAO = '000000000000000000000031';
const OUTRA_EVOLUCAO = '000000000000000000000032';
const AGENDA = '000000000000000000000033';
const EXECUCOES = '/api/tiss/execucoes';
const confirmar = evolucaoId => '/api/patients/' + PACIENTE + '/evolutions/' + evolucaoId + '/execucao';
const execucao = {
  modalidade: 'convenio', dataRealizacao: '2026-11-25', agendamentoId: AGENDA,
  itens: [{ codigoTuss: CODIGO_TUSS, horaInicial: '08:30:00', horaFinal: '09:00:00' }, { codigoTuss: OUTRO_TUSS }]
};

test('histórico de evoluções disponibiliza confirmação clínica ao autor elegível sem expor o escopo interno', async t => {
  const { auth, grants } = setup(t, { capacidades: [] });
  const profissional = { _id: ATOR, clinicaId: CLINICA_A, isActive: true, tokenVersion: 1,
    role: 'fisioterapeuta', registroProf: 'SIM-123' };
  auth.mock.mockImplementation(() => ({ select: async () => profissional }));
  const paciente = { _id: PACIENTE, clinicaId: CLINICA_A };
  t.mock.method(PatientService, 'findAccessiblePatient', async () => paciente);

  const assinatura = { completed: true, completedAt: new Date('2026-11-25T14:00:00Z') };
  const notas = [{}, { belongsTo: SOLICITANTE }, { clinicaId: CLINICA_B }, { clinicaId: null },
    { canceled: true }, { signingRecord: { completed: false } }, { signingRecord: { completed: true } }]
    .map((alteracoes, posicao) => ({
      _id: String(100 + posicao).padStart(24, '0'), patientId: PACIENTE, belongsTo: ATOR, clinicaId: CLINICA_A,
      tissEmissaoGuard: AGENDA, signingRecord: assinatura, ...alteracoes
    }));

  t.mock.method(Evolution.collection, 'find', async (_filtro, { projection }) => ({
    toArray: async () => notas.map(nota => Object.fromEntries(Object.entries(nota).filter(([campo]) => projection[campo] !== 0)))
  }));
  t.mock.method(User.collection, 'find', async () => ({
    toArray: async () => [{ _id: new mongoose.Types.ObjectId(ATOR), name: 'Autor sintético' },
      { _id: new mongoose.Types.ObjectId(SOLICITANTE), name: 'Outro profissional sintético' }]
  }));

  const app = makeApp(false, true);
  const url = '/api/patients/' + PACIENTE + '/get-evolutions';
  const resposta = await request(app, url);
  assert.equal(resposta.status, 200);
  assert.equal(resposta.headers['cache-control'], 'private, no-store');
  assert.equal(resposta.body.evolutions[0].belongsTo.name, 'Autor sintético');
  assert.deepEqual(resposta.body.evolutions.map(item => item.podeConfirmarExecucao), [true, false, false, false, false, false, false]);
  assert.ok(resposta.body.evolutions.every(item => !Object.hasOwn(item, 'clinicaId') && !Object.hasOwn(item, 'tissEmissaoGuard')));
  assert.equal(grants.mock.callCount(), 0);

  paciente.clinicaId = null;
  const particular = await request(app, url);
  assert.equal(particular.status, 200);
  assert.equal(particular.body.evolutions.length, notas.length);
  assert.ok(particular.body.evolutions.every(item => item.podeConfirmarExecucao !== true));
});

function prepararExecucao(t) {
  const config = prepararAutorizacoes(t);
  const dadosClinicos = {
    _id: PACIENTE, clinicaId: CLINICA_A, name: 'Beneficiário Sintético', cpf: '00000000000', observations: 'observação sintética reservada'
  };
  const usuario = { _id: ATOR, clinicaId: CLINICA_A, role: 'fisioterapeuta', isActive: true, tokenVersion: 1, registroProf: 'SIM-123',
    name: 'Executante Sintético', conselhoProfissional: 'CREFITO', numeroRegistroProfissional: '00001', conselhoUf: 'PE',
    password: 'dado sintético reservado' };
  User.findById.mock.mockImplementation(() => ({ select: async () => usuario }));
  const solicitante = { _id: SOLICITANTE, clinicaId: CLINICA_A, isActive: true, role: 'fisioterapeuta' };
  User.findOne.mock.mockImplementation(filtro => query([usuario, solicitante].find(doc => atende(doc, filtro))));
  t.mock.method(User, 'find', filtro => query([usuario, solicitante].filter(doc => atende(doc, filtro))));
  Patient.findOne.mock.mockImplementation(filtro => query(atende(dadosClinicos, filtro) ? dadosClinicos : null));
  t.mock.method(Patient, 'find', filtro => query([dadosClinicos].filter(doc => atende(doc, filtro))));
  t.mock.method(Clinica, 'findOne', filtro => query(filtro._id === CLINICA_A ? { _id: CLINICA_A, name: 'Clínica Sintética' } : null));

  const nota = {
    _id: EVOLUCAO, patientId: PACIENTE, belongsTo: ATOR, clinicaId: CLINICA_A, canceled: false,
    signingRecord: { completed: true, completedAt: new Date('2026-11-25T14:00:00Z') }, evolutionText: 'evolução sintética reservada'
  };
  const notas = [nota, { ...nota, _id: OUTRA_EVOLUCAO }];
  t.mock.method(Evolution, 'findOne', filtro => query(notas.find(doc => atende(doc, filtro))));
  t.mock.method(Evolution, 'find', filtro => query(notas.filter(doc => atende(doc, filtro))));
  const agenda = { _id: AGENDA, clinicaId: CLINICA_A, patientId: PACIENTE, profissionalId: ATOR,
    status: 'confirmado', appointmentDate: new Date('2026-11-25T11:30:00Z'), notes: 'agenda sintética reservada' };
  const pesquisaAgenda = t.mock.method(Appointment, 'findOne', filtro => query(atende(agenda, filtro) ? agenda : null));
  const registros = persistenciaConfiguracao(t, ExecucaoAssistencial);
  ExecucaoAssistencial.create.mock.mockImplementation(async dados => {
    const registro = new ExecucaoAssistencial(dados);
    await registro.validate();
    const repetido = registros.find(doc => doc._id === dados._id);
    const mesmaAgenda = dados.agendamentoId && registros.some(doc => doc.clinicaId === dados.clinicaId && doc.agendamentoId === dados.agendamentoId);
    if (repetido || mesmaAgenda) throw Object.assign(new Error('duplicidade sintética'), {
      code: 11000, keyPattern: repetido ? { _id: 1 } : { clinicaId: 1, agendamentoId: 1 }
    });
    const salvo = { ...dados, confirmadaEm: registro.confirmadaEm,
      itens: registro.itens.map(item => ({ ...item.toObject(), _id: String(item._id) })) };
    registros.push(salvo);
    return salvo;
  });
  return { ...config, nota, notas, agenda, pesquisaAgenda, registros, usuario, dadosClinicos };
}

test('confirmação clínica é independente do TISS e exige autoria, assinatura, data e vínculo de agenda', { timeout: 4000 }, async t => {
  const { nota, agenda, pesquisaAgenda, registros, usuario } = prepararExecucao(t);
  const app = makeApp(false, true);
  const path = confirmar(EVOLUCAO);
  const { clinicaId } = nota;
  delete nota.clinicaId;
  assert.equal((await gravar(app, path, execucao)).body.code, 'EXECUCAO_ORIGEM_INDISPONIVEL');
  nota.clinicaId = clinicaId;
  nota.signingRecord.completed = false;
  assert.equal((await gravar(app, path, execucao)).status, 404);
  nota.signingRecord.completed = true;
  nota.belongsTo = SOLICITANTE;
  assert.equal((await gravar(app, path, execucao)).status, 404);
  nota.belongsTo = ATOR;
  usuario.role = 'recepcionista';
  assert.equal((await gravar(app, path, execucao)).status, 403);
  usuario.role = 'fisioterapeuta';
  assert.equal((await gravar(app, path, { ...execucao, clinicaId: CLINICA_A })).status, 400);
  assert.equal((await gravar(app, path, { ...execucao, dataRealizacao: '2026-11-26' })).body.code, 'EXECUCAO_DATA_APOS_ASSINATURA');
  assert.equal((await gravar(app, path, { ...execucao, dataRealizacao: '2026-11-28' })).body.code, 'EXECUCAO_DATA_FUTURA');
  ExecucaoAssistencial.listIndexes.mock.mockImplementationOnce(async () => []);
  assert.equal((await gravar(app, path, execucao)).body.code, 'EXECUCAO_INDICE_INDISPONIVEL');
  agenda.clinicaId = CLINICA_B;
  assert.equal((await gravar(app, path, execucao)).body.code, 'EXECUCAO_AGENDAMENTO_INCOMPATIVEL');
  agenda.clinicaId = CLINICA_A;
  agenda.status = 'cancelado';
  assert.equal((await gravar(app, path, execucao)).status, 422);
  agenda.status = 'confirmado';
  assert.equal(registros.length, 0);
  const retornos = await Promise.all([gravar(app, path, execucao), gravar(app, path, execucao)]);
  assert.deepEqual(retornos.map(res => res.status).sort(), [200, 201]);
  assert.deepEqual(retornos[0].body, retornos[1].body);
  assert.equal(registros.length, 1);
  assert.equal(retornos[0].body.data.itens[0].horaInicial, '08:30:00');
  assert.equal(retornos[0].body.data.itens[1].horaInicial, null);
  assert.equal(pesquisaAgenda.mock.calls.at(-1).arguments[0].profissionalId, ATOR);
  assert.equal((await gravar(app, confirmar(OUTRA_EVOLUCAO), execucao)).body.code, 'EXECUCAO_AGENDAMENTO_JA_VINCULADO');
  assert.equal((await gravar(app, path, { ...execucao, modalidade: 'particular' })).body.code, 'EXECUCAO_JA_CONFIRMADA');
  assert.equal((await request(app, EXECUCOES)).body.code, 'TISS_DESABILITADO');
});

test('evolução vinculada preserva o agendamento do próprio profissional e recusa outro tenant', async t => {
  const { dadosClinicos, agenda } = prepararExecucao(t);
  const app = makeApp(true, true);
  t.mock.method(PatientService, 'findAccessiblePatient', async () => dadosClinicos);
  const criar = t.mock.method(Evolution, 'create', async dados => dados);
  const path = '/api/patients/create-evolution';
  const entrada = { patientId: PACIENTE, agendamentoId: execucao.agendamentoId, evolutionText: 'Sessão sintética' };
  assert.equal((await gravar(app, path, entrada)).status, 201);
  assert.equal(criar.mock.calls[0].arguments[0].agendamentoId, execucao.agendamentoId);
  agenda.clinicaId = CLINICA_B;
  assert.equal((await gravar(app, path, entrada)).status, 422);
  assert.equal(criar.mock.callCount(), 1);
});

test('execução pela agenda registra autoria sem criar uma evolução ou assinatura', async t => {
  const servico = require('../src/modules/patients/execucao.service.js');
  const { agenda } = prepararExecucao(t);
  agenda.convenio = { codigoTuss: CODIGO_TUSS, autorizacaoId: ATOR };
  ExecucaoAssistencial.create.mock.mockImplementation(async ([entrada], { session }) => {
    assert.ok(session);
    const salvo = new ExecucaoAssistencial(entrada);
    await salvo.validate();
    return [salvo];
  });
  const dados = await servico.registrarExecucaoDaAgenda(agenda, SOLICITANTE, {});
  assert.equal(dados.agendamentoId, AGENDA);
  assert.equal(dados.confirmadaPor, SOLICITANTE);
  assert.equal(dados.executanteId, ATOR);
  assert.equal(dados.dataRealizacao, '2026-11-25');
  assert.equal(dados.itens[0].horaInicial, '08:30:00');
  assert.equal(dados.itens[0].horaFinal, '09:00:00');
  assert.ok(dados.execucaoId);
  assert.equal(dados.evolucaoId, undefined);
  assert.equal(dados.assinadaEm, undefined);
});

test('status pela agenda consome uma sessão, mantém pendência na fila e só estorna antes da emissão', async t => {
  const { agenda, usuario, nota, docs, contratos, registros } = prepararExecucao(t);
  const app = makeApp(true, true);
  const autorizada = await gravar(app, AUTORIZACOES, {
    ...autorizacao, procedimentos: [{ codigoTuss: CODIGO_TUSS, quantidadeAutorizada: 10 }]
  });
  assert.equal(autorizada.status, 201);
  const id = autorizada.body.data.id;
  agenda.status = 'agendado';
  agenda.convenio = { codigoCobertura: 'COB-SIM', codigoTuss: CODIGO_TUSS, autorizacaoId: id };
  contratos[0].regras.exigirComprovacao = true;
  t.mock.method(Patient, 'exists', filtro => ({ session: async () => atende({ _id: PACIENTE, clinicaId: CLINICA_A }, filtro) }));
  t.mock.method(User, 'exists', filtro => ({ session: async () => atende(usuario, filtro) }));
  t.mock.method(Appointment, 'findOneAndUpdate', async (filtro, alteracao) => {
    if (!atende(agenda, filtro)) return null;
    if (Array.isArray(alteracao)) agenda.status = alteracao[0].$set.status.$cond[2];
    else Object.assign(agenda, alteracao.$set);
    for (const campo of Object.keys(alteracao.$unset ?? {})) delete agenda[campo];
    return { ...agenda };
  });
  t.mock.method(ExecucaoAssistencial, 'updateOne', async (filtro, alteracao) => {
    const doc = registros.find(item => atende(item, filtro));
    if (!doc) return { modifiedCount: 0 };
    Object.assign(doc, alteracao.$set);
    delete doc.agendamentoId;
    return { modifiedCount: 1 };
  });
  ExecucaoAssistencial.create.mock.mockImplementation(async ([entrada]) => {
    const salvo = new ExecucaoAssistencial(entrada);
    await salvo.validate();
    const doc = { ...entrada, _id: String(salvo._id), itens: salvo.itens.map(item => ({ ...item.toObject(), _id: String(item._id) })) };
    registros.push(doc);
    return [doc];
  });
  AutorizacaoTiss.find.mock.mockImplementation(filtro => query(docs.filter(doc =>
    doc.clinicaId === filtro.clinicaId && doc.eventos.some(item => item.tipo === 'realizacao'))));
  // A guarda e a transação MongoDB reais são verificadas no teste opt-in.
  process.env.TISS_ENABLED = 'true';
  t.after(() => { delete process.env.TISS_ENABLED; });
  const caminho = '/api/appointments/' + AGENDA + '/status';
  const enviar = (status, estornarExecucaoId, horarioRealizado) => request(app, caminho, {
    method: 'PATCH', headers: { ...session(), origin: ORIGIN }, body: { status, estornarExecucaoId, horarioRealizado }
  });
  const saldo = async () => (await request(app, AUTORIZACOES + '/' + id)).body.data.contagem.disponiveis;
  assert.equal(await saldo(), 10);
  assert.equal((await enviar('confirmado')).status, 200);
  assert.equal(await saldo(), 10);
  assert.equal((await request(app, caminho, {
    method: 'PATCH', headers: { ...session({ csrf: false }), origin: ORIGIN }, body: { status: 'atendido' }
  })).status, 403);
  usuario.role = 'recepcionista';
  assert.equal((await enviar('atendido')).status, 403);
  usuario.role = 'fisioterapeuta';
  const confirmacao = await enviar('atendido');
  assert.equal(confirmacao.status, 200);
  assert.equal(confirmacao.body.saldo.disponiveis, 9);
  const execucaoId = confirmacao.body.appointment.execucaoAgendaId;
  assert.equal(registros.length, 1);
  assert.equal(docs[0].eventos[0].origemAssistencial.execucaoId, execucaoId);
  assert.equal(docs[0].eventos[0].origemAssistencial.confirmadaPor, ATOR);
  assert.equal(docs[0].eventos[0].origemAssistencial.assinadaEm, undefined);
  ConcessaoTiss.find.mock.mockImplementation(() => query([{ revogadoEm: null, capacidades: ['tiss.read', 'tiss.auth.manage', 'tiss.billing.manage'] }]));
  const fila = await request(app, AUTORIZACOES + '?visao=faturamento');
  assert.equal(fila.status, 200);
  assert.deepEqual(fila.body.data.itens[0].sessoes[0].pendencias, ['TISS_COMPROVACAO_NECESSARIA']);
  assert.equal((await enviar('atendido')).body.saldo.disponiveis, 9);
  assert.equal(docs[0].eventos.length, 1);
  nota.agendamentoId = AGENDA;
  const posterior = await gravar(app, confirmar(EVOLUCAO), { ...execucao, itens: execucao.itens.slice(0, 1) });
  assert.equal(posterior.status, 200);
  assert.equal(posterior.body.data.execucaoId, execucaoId);
  assert.equal(await saldo(), 9);
  assert.equal((await enviar('confirmado', execucaoId)).body.saldo.disponiveis, 10);
  assert.equal(registros[0].estorno.usuarioId, ATOR);
  assert.equal((await enviar('confirmado', execucaoId)).body.saldo.disponiveis, 10);
  assert.deepEqual((await request(app, AUTORIZACOES + '?visao=faturamento')).body.data.itens, []);
  const novamente = await enviar('atendido', undefined, { inicio: '08:40', fim: '09:10' });
  const novoId = novamente.body.appointment.execucaoAgendaId;
  assert.notEqual(novoId, execucaoId);
  assert.equal(novamente.body.saldo.disponiveis, 9);
  assert.equal(registros[1].itens[0].horaInicial, '08:40:00');
  assert.equal(registros[1].itens[0].horaFinal, '09:10:00');
  assert.equal((await enviar('atendido', undefined, { inicio: '08:45', fim: '09:10' })).status, 409);
  assert.equal((await enviar('confirmado', execucaoId)).status, 409);
  docs[0].emissoes = [{ sessaoId: docs[0].eventos.at(-1).sessaoId, emissaoId: ATOR, numeroGuia: 'SIMULADA' }];
  assert.equal((await enviar('confirmado', novoId)).status, 409);
  assert.equal(await saldo(), 9);
  usuario.clinicaId = CLINICA_B;
  assert.equal((await enviar('atendido')).status, 404);
});

test('atendimento vinculado mostra saldo real, consome 10 para 9 uma vez e encaminha sem RBAC financeiro do executante', async t => {
  const { agenda, nota, docs, registros, usuario } = prepararExecucao(t);
  const app = makeApp(true, true);
  const autorizada = await gravar(app, AUTORIZACOES, {
    ...autorizacao, procedimentos: [{ codigoTuss: CODIGO_TUSS, quantidadeAutorizada: 10 }]
  });
  assert.equal(autorizada.status, 201);
  nota.agendamentoId = AGENDA;
  agenda.convenio = {
    codigoCobertura: 'COB-SIM', codigoTuss: CODIGO_TUSS, autorizacaoId: autorizada.body.data.id, planejadoPor: SOLICITANTE,
    nome: 'Convênio sintético', procedimentoNome: 'Procedimento sintético', operadoraId: OPERADORA
  };
  t.mock.method(Appointment, 'find', filtro => query([agenda].filter(doc => atende(doc, filtro))));
  t.mock.method(ExecucaoAssistencial, 'countDocuments', filtro => ({
    read: async () => registros.filter(doc => atende(doc, filtro)).length
  }));
  t.mock.method(User, 'exists', filtro => ({ read: async () => filtro.clinicaId === CLINICA_A && filtro._id === SOLICITANTE }));
  ConcessaoTiss.find.mock.mockImplementation(filtro => query(filtro.usuarioId === SOLICITANTE
    ? [{ capacidades: ['tiss.read', 'tiss.auth.manage'], revogadoEm: null }] : []));
  process.env.TISS_ENABLED = 'true';
  t.after(() => { delete process.env.TISS_ENABLED; });

  const url = `/api/patients/${PACIENTE}/atendimentos?agendamento=${AGENDA}`;
  agenda.status = 'atendido';
  const inicial = await request(app, url);
  assert.equal(inicial.status, 200);
  assert.equal(inicial.body.data.convenio.nome, 'Convênio sintético');
  assert.deepEqual(inicial.body.data.saldo, { autorizadas: 10, realizadas: 0, faturadas: 0, disponiveis: 10, agendadas: 1 });
  assert.doesNotMatch(JSON.stringify(inicial.body), /planejadoPor|senha|pacienteId/);
  assert.equal((await request(app, '/api/tiss/contexto')).status, 403);
  assert.equal((await gravar(app, confirmar(EVOLUCAO), { ...execucao, modalidade: 'particular' })).body.code,
    'EXECUCAO_MODALIDADE_INCOMPATIVEL');
  assert.equal((await gravar(app, confirmar(EVOLUCAO), { ...execucao, itens: [execucao.itens[0], execucao.itens[0]] })).body.code,
    'EXECUCAO_PROCEDIMENTO_DUPLICADO');
  const entrada = { ...execucao, itens: execucao.itens.slice(0, 1) };
  const [primeira, segunda] = await Promise.all([gravar(app, confirmar(EVOLUCAO), entrada), gravar(app, confirmar(EVOLUCAO), entrada)]);
  assert.deepEqual([primeira.status, segunda.status].sort(), [200, 201]);
  assert.deepEqual(primeira.body.data.encaminhamento.pendencias, []);
  assert.deepEqual(segunda.body.data.encaminhamento.pendencias, []);
  assert.equal(docs[0].eventos.length, 1);
  assert.equal(registros.length, 1);
  const final = (await request(app, url)).body.data;
  assert.equal(final.evolucaoConfirmadaId, EVOLUCAO);
  assert.deepEqual(final.saldo, { autorizadas: 10, realizadas: 1, faturadas: 0, disponiveis: 9, agendadas: 0 });
  usuario.clinicaId = CLINICA_B;
  assert.equal((await request(app, url)).status, 404);
});

test('execução confirmada continua disponível com pendência quando o planejador perde a concessão', async t => {
  const { agenda, nota, registros } = prepararExecucao(t);
  nota.agendamentoId = AGENDA;
  agenda.convenio = { codigoCobertura: 'COB-SIM', codigoTuss: CODIGO_TUSS, autorizacaoId: ATOR, planejadoPor: SOLICITANTE,
    nome: 'Convênio sintético', procedimentoNome: 'Procedimento sintético', operadoraId: OPERADORA };
  t.mock.method(Appointment, 'find', filtro => query([agenda].filter(doc => atende(doc, filtro))));
  t.mock.method(User, 'exists', () => ({ read: async () => null }));
  t.mock.method(AutorizacaoTiss, 'distinct', () => ({ read: async () => [] }));
  process.env.TISS_ENABLED = 'true';
  t.after(() => { delete process.env.TISS_ENABLED; });
  const app = makeApp(true, true);
  const resposta = await gravar(app, confirmar(EVOLUCAO), { ...execucao, itens: execucao.itens.slice(0, 1) });
  assert.equal(resposta.status, 201);
  assert.match(resposta.body.data.encaminhamento.pendencias[0], /concessão do planejador/);
  assert.equal(registros.length, 1);
  const pendentes = await request(app, EXECUCOES + '/pendentes');
  assert.equal(pendentes.status, 200);
  assert.equal(pendentes.body.data.itens[0].evolucaoId, EVOLUCAO);
  assert.equal(pendentes.body.data.itens[0].operadoraId, OPERADORA);
  assert.equal(pendentes.body.data.itens[0].executanteId, ATOR);
});

test('evolução e execução particular seguem independentes de uma falha de gravação no TISS', { timeout: 4000 }, async t => {
  const { dadosClinicos, registros } = prepararExecucao(t);
  const app = makeApp(true, true);
  t.mock.method(PatientService, 'findAccessiblePatient', async () => dadosClinicos);
  const gravarEvolucao = t.mock.method(Evolution, 'create', async dados => dados);
  AutorizacaoTiss.listIndexes.mock.mockImplementation(async () => { throw new Error('faturamento indisponível'); });
  assert.equal((await gravar(app, AUTORIZACOES, autorizacao)).status, 500);
  const anotacao = await gravar(app, '/api/patients/create-evolution', {
    patientId: PACIENTE, clinicaId: CLINICA_B, evolutionText: 'Sessão sintética registrada'
  });
  assert.equal(anotacao.status, 201);
  assert.equal(gravarEvolucao.mock.calls[0].arguments[0].clinicaId, CLINICA_A);
  assert.equal(registros.length, 0);
  const particular = await gravar(app, confirmar(EVOLUCAO), { ...execucao, modalidade: 'particular' });
  assert.equal(particular.status, 201);
  assert.equal((await request(app, EXECUCOES + '/' + EVOLUCAO)).status, 404);
  assert.deepEqual((await request(app, EXECUCOES)).body.data.itens, []);
  assert.equal(AutorizacaoTiss.listIndexes.mock.callCount(), 1);
});

test('execução de agenda usa a concessão vigente do planejador e encaminha apenas o procedimento compatível', async t => {
  const { docs, agenda, registros } = prepararExecucao(t);
  const app = makeApp(true, true);
  const autorizada = await gravar(app, AUTORIZACOES, autorizacao);
  assert.equal(autorizada.status, 201);
  const plano = { codigoCobertura: 'COB-SIM', codigoTuss: CODIGO_TUSS, autorizacaoId: autorizada.body.data.id, planejadoPor: SOLICITANTE };
  const confirmada = await gravar(app, confirmar(EVOLUCAO), execucao);
  assert.equal(confirmada.status, 201);
  const dados = confirmada.body.data;
  const contexto = { clinicaId: CLINICA_A, executanteId: ATOR };
  agenda.convenio = plano;
  let planejadorAtivo = true;
  let revogadoEm = new Date();
  t.mock.method(User, 'exists', filtro => ({ read: async () =>
    planejadorAtivo && filtro.clinicaId === CLINICA_A && filtro._id === SOLICITANTE ? { _id: SOLICITANTE } : null }));
  ConcessaoTiss.find.mock.mockImplementation(filtro => query(filtro.clinicaId === CLINICA_A && filtro.usuarioId === SOLICITANTE
    ? [{ capacidades: ['tiss.read', 'tiss.auth.manage'], revogadoEm }] : []));

  process.env.TISS_ENABLED = 'true';
  t.after(() => { delete process.env.TISS_ENABLED; });
  await encaminharExecucaoPlanejada(contexto, dados);
  revogadoEm = null;
  planejadorAtivo = false;
  await encaminharExecucaoPlanejada(contexto, dados);
  planejadorAtivo = true;
  await encaminharExecucaoPlanejada({ ...contexto, clinicaId: CLINICA_B }, dados);
  assert.equal(docs[0].eventos.length, 0);
  const mesmoDia = agenda.appointmentDate;
  agenda.appointmentDate = new Date('2026-11-26T11:30:00Z');
  await encaminharExecucaoPlanejada(contexto, dados);
  agenda.appointmentDate = mesmoDia;
  assert.equal(docs[0].eventos.length, 0);

  await Promise.all([encaminharExecucaoPlanejada(contexto, dados), encaminharExecucaoPlanejada(contexto, dados)]);
  assert.equal(docs[0].eventos.length, 1);
  const evento = docs[0].eventos[0];
  assert.equal(evento.codigoTuss, CODIGO_TUSS);
  assert.equal(evento.auditoria.atorId, SOLICITANTE);
  assert.equal(evento.auditoria.origem, 'agenda');
  assert.equal(evento.origemAssistencial.executanteId, ATOR);
  assert.equal(registros.length, 1);
});

test('planejamento da agenda devolve referências operacionais e exige concessão de autorizações', async t => {
  prepararAutorizacoes(t);
  t.mock.method(CoberturaPacienteTiss, 'distinct', (_campo, filtro) => ({
    read: async () => {
      assert.deepEqual(filtro, { clinicaId: CLINICA_A, pacienteId: PACIENTE, codigo: { $type: 'string' } });
      return ['COB-SIM'];
    }
  }));
  const app = makeApp();
  const url = `/api/tiss/pacientes/${PACIENTE}/planejamento?data=2026-11-25`;
  const resposta = await request(app, url);
  assert.equal(resposta.status, 200);
  assert.equal(resposta.body.data.coberturas[0].codigo, 'COB-SIM');
  assert.ok(resposta.body.data.coberturas[0].procedimentos.length);
  assert.doesNotMatch(JSON.stringify(resposta.body), /carteira|senha|valorCentavos/);
  ConcessaoTiss.find.mock.mockImplementation(() => query([{ revogadoEm: null, capacidades: ['tiss.read', 'tiss.config.manage'] }]));
  assert.equal((await request(app, url)).status, 403);
});

test('planejamento só informa falta de contrato a partir do início da vigência da cobertura', async t => {
  const { coberturas } = prepararAutorizacoes(t);
  coberturas.push({
    clinicaId: CLINICA_A, pacienteId: PACIENTE, codigo: 'COB-PENDENTE', codigoContrato: 'SEM-CONTRATO',
    versao: 1, vigencia: { inicio: '2026-11-26', fim: null }
  });
  t.mock.method(CoberturaPacienteTiss, 'distinct', () => ({
    read: async () => coberturas.map(item => item.codigo)
  }));
  const app = makeApp();
  const url = `/api/tiss/pacientes/${PACIENTE}/planejamento?data=`;
  const anterior = await request(app, url + '2026-11-25');
  assert.equal(anterior.status, 200);
  assert.deepEqual(anterior.body.data.coberturas.map(item => item.codigo), ['COB-SIM']);
  assert.equal(Object.hasOwn(anterior.body.data, 'pendencias'), false);
  const noInicio = await request(app, url + '2026-11-26');
  assert.equal(noInicio.status, 200);
  assert.deepEqual(noInicio.body.data.coberturas.map(item => item.codigo), ['COB-SIM']);
  assert.deepEqual(noInicio.body.data.pendencias, ['Publique um contrato com tarifas válidas para este convênio e data.']);
});

test('agenda limita referências de paciente e profissional e atualiza status com escopo da clínica', async t => {
  const entrada = { patientId: PACIENTE, profissionalId: SOLICITANTE, appointmentDate: '2026-11-25T09:00:00-03:00' };
  const paciente = t.mock.method(Patient, 'exists', async ({ clinicaId, _id }) => clinicaId === CLINICA_A && _id === PACIENTE);
  const profissional = t.mock.method(User, 'exists', async () => false);
  await assert.rejects(AppointmentService.createAppointment(entrada, ATOR, CLINICA_B, 'administrador'), { statusCode: 404 });
  assert.equal(profissional.mock.callCount(), 0);
  await assert.rejects(AppointmentService.createAppointment(entrada, ATOR, CLINICA_A, 'fisioterapeuta'), { statusCode: 403 });
  await assert.rejects(AppointmentService.createAppointment(entrada, ATOR, CLINICA_A, 'administrador'), { statusCode: 404 });
  assert.deepEqual(profissional.mock.calls[0].arguments[0], {
    _id: SOLICITANTE, clinicaId: CLINICA_A, isActive: true, role: { $ne: 'recepcionista' }
  });
  assert.equal(paciente.mock.callCount(), 3);
  const atualizar = t.mock.method(Appointment, 'findOneAndUpdate', async () => null);
  await AppointmentService.updateStatus(AGENDA, 'atendido', ATOR, CLINICA_B);
  await AppointmentService.updateStatus(AGENDA, 'atendido', ATOR, null);
  assert.deepEqual(atualizar.mock.calls.map(chamada => chamada.arguments[0]), [
    { _id: AGENDA, clinicaId: CLINICA_B }, { _id: AGENDA, clinicaId: null, profissionalId: ATOR }
  ]);
});

test('execução com dispensa contratual entra uma vez na fila sem emitir dados de autorização', async t => {
  const { agenda, contratos, docs } = prepararExecucao(t);
  const app = makeApp(true, true);
  const realizada = await gravar(app, confirmar(EVOLUCAO), execucao);
  assert.equal(realizada.status, 201);
  const itemId = realizada.body.data.itens[0].id;
  const caminho = EXECUCOES + '/' + EVOLUCAO + '/dispensa';
  const entrada = { itemId, requestId: solicitacao(92) };
  agenda.convenio = { codigoCobertura: 'COB-SIM', codigoTuss: CODIGO_TUSS, solicitanteId: SOLICITANTE };
  assert.equal((await gravar(app, caminho, entrada, { ...session({ csrf: false }), origin: ORIGIN })).status, 403);
  contratos[0].regras = { ...contratos[0].regras, autorizacao: 'sempre' };
  assert.equal((await gravar(app, caminho, entrada)).body.code, 'TISS_AUTORIZACAO_NECESSARIA');
  contratos[0].regras.autorizacao = 'nunca';
  const gravada = await gravar(app, caminho, entrada);
  assert.equal(gravada.status, 201);
  assert.equal(gravada.body.data.dispensada, true);
  assert.equal(gravada.body.data.numeroGuia, undefined);
  assert.equal(gravada.body.data.dataAutorizacao, undefined);
  assert.equal(docs[0].eventos.length, 1);
  assert.equal((await gravar(app, caminho, entrada)).status, 200);
  assert.equal((await gravar(app, caminho, { ...entrada, itemId: realizada.body.data.itens[1].id })).status, 409);
  assert.deepEqual((await request(app, AUTORIZACOES + '?pacienteId=' + PACIENTE)).body.data.itens, []);
  assert.equal(docs.length, 1);
  const confirmacaoClinica = await request(app, confirmar(EVOLUCAO));
  assert.equal(confirmacaoClinica.status, 200);
  assert.equal(confirmacaoClinica.body.data.itens[0].id, itemId);
  ConcessaoTiss.find.mock.mockImplementation(() => query([{ revogadoEm: null, capacidades: ['tiss.read', 'tiss.billing.manage'] }]));
  assert.equal((await gravar(app, caminho, entrada)).status, 403);
});

test('faturamento projeta cadastros mínimos e vincula itens confirmados com saldo e origem idempotentes', { timeout: 4000 }, async t => {
  const { docs, nota } = prepararExecucao(t);
  const app = makeApp(true, true);
  const autorizada = await gravar(app, AUTORIZACOES, autorizacao);
  const outra = await gravar(app, AUTORIZACOES, { ...autorizacao, numeroGuia: '000002', requestId: solicitacao(61) });
  const detalhe = AUTORIZACOES + '/' + autorizada.body.data.id;
  const detalheOutra = AUTORIZACOES + '/' + outra.body.data.id;
  const assistencial = '/sessoes/assistencial';
  assert.equal((await request(app, EXECUCOES + '/' + EVOLUCAO)).status, 404);
  const confirmada = await gravar(app, confirmar(EVOLUCAO), execucao);
  assert.equal(confirmada.status, 201);
  const [item, item2] = confirmada.body.data.itens;

  const fila = (await request(app, EXECUCOES + '?pacienteId=' + PACIENTE + '&data=2026-11-25')).body.data;
  assert.equal(fila.itens[0].origemAtiva, true);
  assert.equal(fila.itens[0].evolucaoId, EVOLUCAO);
  const contexto = (await request(app, EXECUCOES + '/' + EVOLUCAO)).body.data;
  assert.deepEqual(contexto.beneficiario, { id: PACIENTE, nome: 'Beneficiário Sintético' });
  assert.equal(contexto.clinica.id, CLINICA_A);
  assert.equal(contexto.executante.numeroConselho, '00001');
  assert.equal(contexto.agendamentoId, AGENDA);
  assert.equal(contexto.itens[0].tabela, '22');
  assert.equal(/reservad[ao]|00000000000"|evolutionText/.test(JSON.stringify(contexto)), false);

  const vincular = { evolucaoId: EVOLUCAO, itemId: item.id, requestId: solicitacao(62) };
  assert.equal((await gravar(app, detalhe + assistencial, { ...vincular, codigoTuss: '00000000' })).status, 400);
  assert.equal((await gravar(app, detalhe + assistencial, { ...vincular, itemId: OUTRA_EVOLUCAO })).body.code, 'TISS_EXECUCAO_ITEM_NAO_ENCONTRADO');
  docs[0].pacienteId = OUTRA_EVOLUCAO;
  assert.equal((await gravar(app, detalhe + assistencial, vincular)).body.code, 'TISS_EXECUCAO_PACIENTE_DIVERGENTE');
  docs[0].pacienteId = PACIENTE;
  const registros = await Promise.all([gravar(app, detalhe + assistencial, vincular), gravar(app, detalhe + assistencial, vincular)]);
  assert.deepEqual(registros.map(res => res.status).sort(), [200, 201]);
  assert.deepEqual(registros[0].body, registros[1].body);
  const realizado = registros[0].body.data;
  assert.equal(realizado.origemAssistencial.horaInicial, '08:30:00');
  assert.equal(realizado.codigoTuss, CODIGO_TUSS);
  assert.equal(realizado.dataRealizacao, execucao.dataRealizacao);
  assert.equal((await gravar(app, detalheOutra + assistencial, { ...vincular, requestId: solicitacao(63) })).body.code, 'TISS_REFERENCIA_DUPLICADA');
  assert.equal((await gravar(app, detalheOutra + '/sessoes', { ...sessaoRealizada, referencia: realizado.referencia })).body.code, 'TISS_REFERENCIA_DUPLICADA');
  const segundaSessao = await gravar(app, detalhe + assistencial, { ...vincular, itemId: item2.id, requestId: solicitacao(64) });
  assert.equal(segundaSessao.status, 201);
  const primeiraSessaoPath = detalhe + '/sessoes/' + realizado.sessaoId;
  assert.equal((await gravar(app, primeiraSessaoPath + '/comprovacao', { referencia: 'comprovante-sim', requestId: solicitacao(65) })).status, 201);
  assert.equal((await request(app, detalhe)).body.data.sessoes[0].origem, 'assistencial');

  nota.canceled = true;
  assert.equal((await request(app, EXECUCOES + '/' + EVOLUCAO)).status, 409);
  const filaInativa = (await request(app, EXECUCOES)).body.data.itens;
  assert.deepEqual(filaInativa, [{ evolucaoId: EVOLUCAO, origemAtiva: false }]);
  assert.equal((await gravar(app, primeiraSessaoPath + '/faturamento', { referencia: 'cobranca-sim:1', requestId: solicitacao(66) })).body.code, 'TISS_EXECUCAO_ORIGEM_INATIVA');
  const segundaSessaoPath = detalhe + '/sessoes/' + segundaSessao.body.data.sessaoId;
  assert.equal((await gravar(app, segundaSessaoPath + '/comprovacao', { referencia: 'comprovante-sim', requestId: solicitacao(67) })).status, 409);
  assert.equal((await gravar(app, detalhe + assistencial, vincular)).status, 200);
  const historico = (await request(app, detalhe)).body.data;
  assert.equal(historico.sessoes[1].pendenciaOrigem, 'TISS_EXECUCAO_ORIGEM_INATIVA');
  assert.deepEqual(historico.contagem, { autorizadas: 3, realizadas: 2, comprovadas: 1, faturadas: 0, disponiveis: 1 });
});

test('projeção TISS evita dados de paciente fora do vínculo atual ou de outra clínica', { timeout: 4000 }, async t => {
  const { dadosClinicos, usuario } = prepararExecucao(t);
  const app = makeApp(true, true);
  assert.equal((await gravar(app, confirmar(EVOLUCAO), execucao)).status, 201);
  dadosClinicos.clinicaId = CLINICA_B;
  assert.equal((await request(app, EXECUCOES + '/' + EVOLUCAO)).status, 404);
  assert.deepEqual((await request(app, EXECUCOES)).body.data.itens, [{ evolucaoId: EVOLUCAO, origemAtiva: false }]);
  usuario.clinicaId = CLINICA_B;
  assert.equal((await request(app, EXECUCOES + '/' + EVOLUCAO)).status, 404);
  assert.deepEqual((await request(app, EXECUCOES)).body.data.itens, []);
});
