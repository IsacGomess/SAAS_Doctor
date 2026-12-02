const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { execFileSync } = require('node:child_process');
const { mongo: { MongoClient, MongoServerError, ObjectId } } = require('mongoose');
const { lerPerfilTissDev, prepararTissDev, ErroTissDev } = require('../src/modules/tiss/tiss.dev.js');
const { CAPACIDADES_TISS } = require('../src/modules/tiss/tiss.models.js');

const email = 'faturista@med1-fixture.invalid';
const clinicaId = new ObjectId('000000000000000000000001');
const usuarioId = new ObjectId('000000000000000000000002');
const perfil = {
  TISS_DEV_ENABLED: 'true',
  TISS_DEV_MONGO_HOST: 'cluster-test.example.invalid',
  TISS_DEV_MONGO_DB: 'med1_tiss_fixture',
  TISS_DEV_ADMIN_EMAIL: email
};
const env = {
  NODE_ENV: 'development', STRIPE_SECRET_KEY: 'sk_test_fixture',
  MONGO_URI: 'mongodb+srv://fixture:secret-simulated@cluster-test.example.invalid/med1_tiss_fixture'
};
const usuario = { _id: usuarioId, clinicaId, role: 'administrador', isActive: true };
const escopo = { clinicaId, usuarioId };
const colecoesTeste = ['users', 'clinicas', 'subscriptions', 'processed_webhook_events'];

function simularMongo(t, {
  databaseName = perfil.TISS_DEV_MONGO_DB,
  nomes = colecoesTeste,
  usuarios = [usuario],
  clinica = { _id: clinicaId },
  registros = [],
  primeiraDisputa = false,
  revogacaoConcorrente = null
} = {}) {
  const escritas = [];
  let disputa = primeiraDisputa;
  const conectar = t.mock.method(MongoClient.prototype, 'connect', async function () { return this; });
  const encerrar = t.mock.method(MongoClient.prototype, 'close', async function () {});
  const db = {
    databaseName,
    listCollections(filtro, opcoes) {
      assert.deepEqual(opcoes, { nameOnly: true });
      return { toArray: async () => {
        if (filtro.name?.$in) {
          throw new MongoServerError({ code: 8000, errmsg: "can't get regex from filter doc not a regex" });
        }
        assert.deepEqual(filtro, {});
        return nomes.map(name => ({ name }));
      } };
    },
    collection(nome) {
      if (nome === 'users') return { find(filtro, opcoes) {
        assert.deepEqual(filtro, { email });
        assert.deepEqual(opcoes.projection, { _id: 1, clinicaId: 1, role: 1, isActive: 1 });
        assert.deepEqual(opcoes.collation, { locale: 'simple' });
        return { limit(limite) { return { toArray: async () => usuarios.slice(0, limite) }; } };
      } };
      if (nome === 'clinicas') return { findOne: async filtro => {
        assert.deepEqual(filtro, { _id: clinicaId });
        return clinica;
      } };
      const localizar = filtro => registros.find(doc => doc.clinicaId.equals(filtro.clinicaId) && doc.usuarioId.equals(filtro.usuarioId) &&
        (!Object.hasOwn(filtro, 'revogadoEm') || doc.revogadoEm == null));
      return {
        findOne: async filtro => localizar(filtro),
        async createIndexes(indices) { escritas.push({ nome, indices }); },
        async updateOne(filtro, valores, opcoes) {
          assert.equal(nome, 'tiss_concessoes');
          assert.deepEqual(filtro, { ...escopo, revogadoEm: null });
          assert.deepEqual(opcoes.writeConcern, { w: 'majority' });
          escritas.push({ nome, filtro, valores, opcoes });
          const doc = localizar(filtro);
          if (disputa && opcoes.upsert) {
            disputa = false;
            registros.push({ ...escopo, revogadoEm: revogacaoConcorrente, capacidades: [] });
            throw Object.assign(new Error('Colisão sintética por índice único'), { code: 11000 });
          }
          if (doc) Object.assign(doc, valores.$set);
          else if (opcoes.upsert) {
            if (localizar(escopo)) throw Object.assign(new Error('Colisão sintética por concessão revogada'), { code: 11000 });
            registros.push({ ...escopo, ...valores.$set });
          }
          return { acknowledged: true, matchedCount: doc ? 1 : 0 };
        }
      };
    },
    async createCollection(nome) { escritas.push({ nome }); }
  };
  const acessar = t.mock.method(MongoClient.prototype, 'db', (nome, opcoes) => {
    assert.equal(nome, undefined);
    assert.equal(opcoes.readPreference, 'primary');
    return db;
  });
  return { escritas, registros, conectar, encerrar, acessar };
}

test('perfil local é opt-in e a leitura não carrega variáveis no processo', async t => {
  const pasta = await mkdtemp(join(tmpdir(), 'med1-tiss-dev-profile-'));
  t.after(() => rm(pasta, { recursive: true, force: true }));
  const arquivo = join(pasta, '.env.tiss.local');
  assert.equal(lerPerfilTissDev(arquivo), null);
  await writeFile(arquivo, 'TISS_DEV_ENABLED=false\nTISS_DEV_ADMIN_EMAIL=conta-sintetica');
  assert.equal(lerPerfilTissDev(arquivo), null);
  const valorAnterior = process.env.TISS_DEV_ADMIN_EMAIL;
  await writeFile(arquivo, `TISS_DEV_ENABLED=true\nTISS_DEV_ADMIN_EMAIL=${email}\n`);
  assert.equal(lerPerfilTissDev(arquivo).TISS_DEV_ADMIN_EMAIL, email);
  assert.equal(process.env.TISS_DEV_ADMIN_EMAIL, valorAnterior);
});

test('produção, Stripe live e perfil incompleto encerram antes da conexão', async t => {
  const { conectar, acessar, escritas } = simularMongo(t);
  for (const invalido of [
    { ...env, NODE_ENV: 'production' },
    { ...env, NODE_ENV: 'test' },
    { ...env, STRIPE_SECRET_KEY: 'sk_live_fixture' },
    { ...env, STRIPE_SECRET_KEY: 'rk_live_fixture' },
    { ...env, STRIPE_SECRET_KEY: '' }
  ]) {
    await assert.rejects(prepararTissDev(perfil, invalido), /development e uma chave Stripe de teste/);
  }
  await assert.rejects(prepararTissDev({ ...perfil, TISS_DEV_ADMIN_EMAIL: '' }, env), /e-mail administrativo/);
  await assert.rejects(prepararTissDev({ ...perfil, TISS_DEV_ENABLED: 'false' }, env), /Ative o perfil/);
  assert.equal(conectar.mock.callCount(), 0);
  assert.equal(acessar.mock.callCount(), 0);
  assert.deepEqual(escritas, []);
});

test('host e banco precisam coincidir antes de conectar e TLS remoto não admite validação relaxada', async t => {
  const { conectar } = simularMongo(t);
  for (const MONGO_URI of [
    'mongodb+srv://cluster-production.example.invalid/med1_tiss_fixture',
    'mongodb+srv://cluster-test.example.invalid/med1_producao',
    'mongodb+srv://cluster-test.example.invalid.outro.invalid/med1_tiss_fixture'
  ]) await assert.rejects(prepararTissDev(perfil, { ...env, MONGO_URI }), /host ou o banco/);

  for (const opcao of ['tls=false', 'tlsInsecure=true', 'tlsAllowInvalidHostnames=true', 'tlsAllowInvalidCertificates=true', 'srvServiceName=outro']) {
    await assert.rejects(prepararTissDev(perfil, { ...env, MONGO_URI: env.MONGO_URI + '?' + opcao }), /TLS validada/, opcao);
  }
  await assert.rejects(prepararTissDev(perfil, { ...env, NODE_TLS_REJECT_UNAUTHORIZED: '0' }), /TLS validada/);
  await assert.rejects(prepararTissDev(perfil, { ...env, MONGO_URI: 'invalida://fixture:secret-simulated@exemplo' }),
    erro => erro instanceof ErroTissDev && !erro.message.includes('secret-simulated'));
  assert.equal(conectar.mock.callCount(), 0);
});

test('destino conectado divergente, sem evidência de teste ou com coleções live recebe zero gravações', async t => {
  for (const [dados, mensagem] of [
    [{ databaseName: 'fora-do-teste' }, /banco conectado/],
    [{ nomes: [] }, /já existente/],
    [{ nomes: ['users', 'clinicas', 'subscriptions'] }, /cobrança de teste/],
    [{ nomes: [...colecoesTeste, 'subscriptions_live'] }, /modo produção/],
    [{ nomes: [...colecoesTeste, 'processed_webhook_events_live'] }, /modo produção/]
  ]) await t.test(mensagem.source, async t => {
    const { escritas, conectar, encerrar } = simularMongo(t, dados);
    await assert.rejects(prepararTissDev(perfil, env), mensagem);
    assert.deepEqual(escritas, []);
    assert.equal(conectar.mock.callCount(), 1);
    assert.equal(encerrar.mock.callCount(), 1);
  });
});

test('conta ausente, ambígua, inativa ou sem vínculo válido recebe zero gravações', async t => {
  for (const [nome, dados] of [
    ['ausente', { usuarios: [] }],
    ['ambígua', { usuarios: [usuario, { ...usuario, _id: new ObjectId() }] }],
    ['inativa', { usuarios: [{ ...usuario, isActive: false }] }],
    ['sem função administrativa', { usuarios: [{ ...usuario, role: 'recepcionista' }] }],
    ['sem identificador de clínica', { usuarios: [{ ...usuario, clinicaId: null }] }],
    ['clínica ausente', { clinica: null }]
  ]) await t.test(nome, async t => {
    const { escritas } = simularMongo(t, dados);
    await assert.rejects(prepararTissDev(perfil, env), ErroTissDev);
    assert.deepEqual(escritas, []);
  });
});

test('perfil concede as cinco permissões uma vez por par de clínica e usuário e preserva outra clínica', async t => {
  const externa = { clinicaId: new ObjectId(), usuarioId, capacidades: ['tiss.read'], revogadoEm: null };
  const { registros, escritas, encerrar } = simularMongo(t, {
    nomes: ['appointments', ...colecoesTeste, 'tiss_concessoes'],
    registros: [externa],
    primeiraDisputa: true
  });
  const cliente = await prepararTissDev(perfil, env);
  assert.ok(cliente instanceof MongoClient);
  await prepararTissDev(perfil, env);
  assert.equal(registros.length, 2);
  assert.deepEqual(registros[1], { ...escopo, capacidades: Object.values(CAPACIDADES_TISS), revogadoEm: null });
  assert.deepEqual(externa.capacidades, ['tiss.read']);
  const indices = escritas.find(item => item.nome === 'tiss_concessoes' && item.indices).indices;
  assert.ok(indices.some(indice => indice.unique && indice.key.clinicaId === 1 && indice.key.usuarioId === 1));
  assert.ok(escritas.some(item => item.nome === 'tiss_emissoes' && item.indices?.some(indice => indice.unique)));
  assert.equal(encerrar.mock.callCount(), 0);
});

test('perfil suporta o MongoDB local que já existe em loopback', async t => {
  const { registros } = simularMongo(t);
  await prepararTissDev({ ...perfil, TISS_DEV_MONGO_HOST: '127.0.0.1:27018' }, {
    ...env, MONGO_URI: 'mongodb://127.0.0.1:27018/med1_tiss_fixture?directConnection=true'
  });
  assert.equal(registros.length, 1);
});

test('uma concessão revogada não é reativada no próximo npm run dev', async t => {
  const revogadoEm = new Date('2026-01-01T00:00:00Z');
  const { registros, escritas } = simularMongo(t, { registros: [{ ...escopo, revogadoEm, capacidades: ['tiss.read'] }] });
  await assert.rejects(prepararTissDev(perfil, env), /revogada/);
  assert.equal(registros[0].revogadoEm, revogadoEm);
  assert.deepEqual(escritas, []);
});

test('uma revogação entre a leitura e o upsert permanece efetiva', async t => {
  const revogadoEm = new Date('2026-01-01T00:00:00Z');
  const { registros } = simularMongo(t, { primeiraDisputa: true, revogacaoConcorrente: revogadoEm });
  await assert.rejects(prepararTissDev(perfil, env), /revogada/);
  assert.deepEqual(registros, [{ ...escopo, revogadoEm, capacidades: [] }]);
});

test('entrada normal do servidor não carrega o provisionador, mesmo com configuração de desenvolvimento presente', async t => {
  const pasta = await mkdtemp(join(tmpdir(), 'med1-tiss-dev-start-'));
  t.after(() => rm(pasta, { recursive: true, force: true }));
  await writeFile(join(pasta, '.env.tiss.local'), 'TISS_DEV_ENABLED=true\n');
  const codigo = `
    const assert = require('node:assert/strict');
    const servidor = require(${JSON.stringify(require.resolve('../src/server.js'))});
    assert.equal(typeof servidor.startServer, 'function');
    assert.equal(require.cache[${JSON.stringify(require.resolve('../src/modules/tiss/tiss.dev.js'))}], undefined);
  `;
  execFileSync(process.execPath, ['-e', codigo], {
    cwd: pasta, env: { PATH: process.env.PATH, NODE_ENV: 'development', RESEND_API_KEY: 'med1-fixture-only' }
  });
});

test('entrada dev habilita a flag só depois de provisionar e usa o cliente verificado', async t => {
  const pasta = await mkdtemp(join(tmpdir(), 'med1-tiss-dev-launch-'));
  t.after(() => rm(pasta, { recursive: true, force: true }));
  const codigo = `
    const assert = require('node:assert/strict');
    const provisionador = require(${JSON.stringify(require.resolve('../src/modules/tiss/tiss.dev.js'))});
    const cliente = {};
    let servidorIniciado = false;
    provisionador.lerPerfilTissDev = caminho => {
      assert.ok(caminho.endsWith('/backend/.env.tiss.local'));
      return { TISS_DEV_ENABLED: 'true' };
    };
    provisionador.prepararTissDev = async (_, env) => {
      assert.equal(env.NODE_ENV, 'development');
      assert.equal(env.TISS_ENABLED, undefined);
      return cliente;
    };
    require.cache[${JSON.stringify(require.resolve('../src/server.js'))}] = {
      loaded: true,
      exports: { startServer({ clienteMongo }) {
        assert.equal(clienteMongo, cliente);
        assert.equal(process.env.TISS_ENABLED, 'true');
        servidorIniciado = true;
      } }
    };
    process.on('beforeExit', () => assert.equal(servidorIniciado, true));
    require(${JSON.stringify(require.resolve('../src/dev.js'))});
  `;
  execFileSync(process.execPath, ['-e', codigo], { cwd: pasta, env: { PATH: process.env.PATH } });
});
