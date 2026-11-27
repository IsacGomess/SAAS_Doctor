const { test } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { mkdtemp, realpath, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const mongoose = require('mongoose');
const {
  OperadoraTiss, ConcessaoTiss, ConvenioOperadora, EntidadeFaturadoraTiss, UnidadeExecutanteTiss,
  ContratoTissVersao, CoberturaPacienteTiss, CatalogoTussTiss, TermoTussTiss
} = require('../src/modules/tiss/tiss.models.js');
const { criarCadastro, salvarContrato, consultarContrato } = require('../src/modules/tiss/tiss.config.service.js');
const { verificarIndicesUnicos } = require('../src/modules/tiss/tiss.service.js');

function portaLocal() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}

async function instanciarMongo(t) {
  const porta = await portaLocal();
  const pasta = await realpath(await mkdtemp(join(tmpdir(), 'med1-tiss-mongod-')));
  const child = spawn('mongod', [
    '--dbpath', pasta, '--bind_ip', '127.0.0.1', '--port', String(porta), '--nounixsocket', '--quiet'
  ], { stdio: 'ignore' });
  let erroProcesso;
  child.once('error', erro => { erroProcesso = erro; });
  const encerrado = new Promise(resolve => child.once('close', resolve));
  t.after(async () => {
    try {
      await mongoose.disconnect();
    } finally {
      if (child.pid && child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
      const prazo = setTimeout(() => child.kill('SIGKILL'), 5_000).unref();
      try {
        await encerrado;
      } finally {
        clearTimeout(prazo);
        await rm(pasta, { recursive: true, force: true });
      }
    }
  });

  const uri = 'mongodb://127.0.0.1:' + porta + '/med1_tiss_fixture?directConnection=true';
  const options = { serverSelectionTimeoutMS: 400, autoCreate: false, autoIndex: false };
  const limite = Date.now() + 12_000;
  while (Date.now() < limite) {
    if (erroProcesso) throw erroProcesso;
    if (child.exitCode !== null) throw new Error('mongod descartável saiu antes da verificação.');
    try {
      await mongoose.connect(uri, options);
    } catch (error) {
      if (error.name !== 'MongooseServerSelectionError') throw error;
      await sleep(150);
      continue;
    }
    const opts = await mongoose.connection.db.admin().command({ getCmdLineOpts: 1 });
    assert.equal(await realpath(opts.parsed.storage.dbPath), pasta);
    assert.equal(opts.parsed.net.bindIp, '127.0.0.1');
    assert.equal(opts.parsed.net.port, porta);
    assert.equal(mongoose.connection.name, 'med1_tiss_fixture');
    return;
  }
  throw new Error('A instância descartável não ficou disponível.');
}

test('MongoDB descartável impõe unicidade por clínica e preserva cadastros legados', {
  skip: process.env.TISS_TEST_MONGOD !== '1' ? 'Opte com TISS_TEST_MONGOD=1 para iniciar um mongod próprio.' : false,
  timeout: 40_000
}, async t => {
  await instanciarMongo(t);
  const modelos = [
    OperadoraTiss, ConcessaoTiss, ConvenioOperadora, EntidadeFaturadoraTiss, UnidadeExecutanteTiss,
    ContratoTissVersao, CoberturaPacienteTiss, CatalogoTussTiss, TermoTussTiss
  ];
  const a = { clinicaId: '000000000000000000000001', usuarioId: '000000000000000000000003' };
  const b = { ...a, clinicaId: '000000000000000000000002' };
  const cobertura = {
    clinicaId: a.clinicaId, pacienteId: '000000000000000000000004', codigoContrato: 'SIM-C',
    vigencia: { inicio: '2026-11-01', fim: null }, carteira: 'SIM-CART-001'
  };
  const entrada = {
    codigo: 'SIM-FAT', nome: 'Faturadora Sintética', documento: { tipo: 'cpf', numero: '00000000000' },
    requestId: '00000000-0000-4000-8000-000000000001'
  };
  await assert.rejects(criarCadastro('entidade', a, entrada), { status: 503 });
  await CoberturaPacienteTiss.create(cobertura);
  await CoberturaPacienteTiss.create({ ...cobertura, carteira: 'SIM-CART-002' });
  for (const model of modelos) {
    await model.createIndexes();
    await verificarIndicesUnicos(model);
  }
  assert.equal(await CoberturaPacienteTiss.countDocuments({}), 2);
  const atual = { ...cobertura, codigo: 'SIM-COB', versao: 1 };
  await CoberturaPacienteTiss.create(atual);
  await assert.rejects(CoberturaPacienteTiss.create(atual), { code: 11000 });
  await CoberturaPacienteTiss.create({ ...atual, clinicaId: b.clinicaId });

  const termoTuss = {
    versao: '202609', tabela: '22', codigo: '00123456', termo: 'Procedimento sintético', inicioVigencia: '2026-09-01'
  };
  await TermoTussTiss.create(termoTuss);
  await assert.rejects(TermoTussTiss.create(termoTuss), { code: 11000 });
  await TermoTussTiss.create({ ...termoTuss, versao: '202610' });
  const [um, dois] = await Promise.all([criarCadastro('entidade', a, entrada), criarCadastro('entidade', a, entrada)]);
  assert.deepEqual(um.dados, dois.dados);
  assert.equal(Number(um.criado) + Number(dois.criado), 1);
  assert.notEqual((await criarCadastro('entidade', b, entrada)).dados.id, um.dados.id);

  const operadora = await OperadoraTiss.create({ registroAns: '001234', nome: 'Operadora Sintética', ativa: true });
  const unidade = await UnidadeExecutanteTiss.create({ clinicaId: a.clinicaId, codigo: 'SIM-U', nome: 'Unidade Sintética' });
  const contrato = {
    codigo: 'SIM-C', operadoraId: String(operadora._id), entidadeFaturadoraId: um.dados.id,
    unidadeExecutanteId: String(unidade._id), codigoPrestador: 'SIM-01', comunicacao: '04.03.00',
    formatoRemessa: 'xml', limiteGuias: 50, ativo: true, tarifas: [],
    regras: { autorizacao: 'sempre', agruparPorCompetencia: false, separarSeriados: false },
    vigencia: { inicio: '2026-11-01', fim: null }, requestId: '00000000-0000-4000-8000-000000000002'
  };
  assert.equal((await salvarContrato(a, contrato)).dados.versao, 1);
  const revisao = {
    ...contrato, expectedRevision: 1, vigencia: { inicio: '2026-12-01', fim: '2027-01-01' },
    requestId: '00000000-0000-4000-8000-000000000003'
  };
  const corridas = await Promise.allSettled([
    salvarContrato(a, revisao),
    salvarContrato(a, { ...revisao, requestId: '00000000-0000-4000-8000-000000000004' })
  ]);
  assert.deepEqual(corridas.map(item => item.status).sort(), ['fulfilled', 'rejected']);
  const { reason } = corridas.find(item => item.status === 'rejected');
  assert.equal(reason.status, 409);
  assert.match(reason.code, /^TISS_(REVISAO_DESATUALIZADA|CONFIGURACAO_CONCORRENTE)$/);
  assert.equal(await ContratoTissVersao.countDocuments({ clinicaId: a.clinicaId, codigo: contrato.codigo }), 2);
  assert.equal((await consultarContrato(a.clinicaId, contrato.codigo, { data: '2026-11-30' })).versao, 1);
  assert.equal((await consultarContrato(a.clinicaId, contrato.codigo, { data: '2026-12-01' })).versao, 2);
  await assert.rejects(consultarContrato(a.clinicaId, contrato.codigo, { data: '2027-01-01' }), { status: 404 });
  await assert.rejects(consultarContrato(b.clinicaId, contrato.codigo, { data: '2026-12-01' }), { status: 404 });
});
