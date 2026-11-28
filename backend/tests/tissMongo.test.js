const { test } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { execFileSync, spawn } = require('node:child_process');
const { mkdtemp, realpath, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const mongoose = require('mongoose');
const User = require('../src/modules/users/user.model.js');
const Patient = require('../src/modules/patients/patient.model.js');
const Evolution = require('../src/modules/patients/evolution.model.js');
const Appointment = require('../src/modules/appointments/appointment.model.js');
const Clinica = require('../src/modules/clinics/clinic.model.js');
const { ExecucaoAssistencial } = require('../src/modules/patients/execucao.model.js');
const { confirmarExecucao, listarExecucoesConvenio } = require('../src/modules/patients/execucao.service.js');
const { AutorizacaoTiss } = require('../src/modules/tiss/tiss.autorizacao.model.js');
const { consultarAutorizacao, criarAutorizacao, registrarSessao, registrarSessaoAssistencial } = require('../src/modules/tiss/tiss.autorizacao.service.js');
const {
  OperadoraTiss, ConcessaoTiss, ConvenioOperadora, EntidadeFaturadoraTiss, UnidadeExecutanteTiss,
  ContratoTissVersao, CoberturaPacienteTiss, CatalogoTussTiss, TermoTussTiss
} = require('../src/modules/tiss/tiss.models.js');
const { criarCadastro, salvarContrato, salvarCobertura, consultarContrato, consultarTermo } = require('../src/modules/tiss/tiss.config.service.js');
const { verificarIndicesUnicos } = require('../src/modules/tiss/tiss.service.js');
const { EmissaoTiss, SequenciaEmissaoTiss, GuardaEmissaoTiss } = require('../src/modules/tiss/tiss.emissao.model.js');
const { preverEmissao, fecharEmissao, baixarLote } = require('../src/modules/tiss/tiss.emissao.service.js');
const { sha256 } = require('../src/modules/tiss/tiss.arquivo.js');

const zipTuss = process.env.TISS_TEST_TUSS_ZIP;
const zipXsd = process.env.TISS_TEST_XSD_ZIP;
const replicaSet = process.env.TISS_TEST_MONGOD_RS === '1';
let pacoteOficial;

function carregarPacoteOficial() {
  pacoteOficial ??= JSON.parse(execFileSync('python3', [join(__dirname, '../scripts/preparar-tuss22.py'), zipTuss], {
    encoding: 'utf8', maxBuffer: 8 * 1024 * 1024
  }));
  return pacoteOficial;
}

async function importarEConsultar({ catalogo, termos }) {
  const filtro = { versao: catalogo.versao, tabela: catalogo.tabela };
  await TermoTussTiss.insertMany(termos, { limit: 100 });
  assert.equal(await TermoTussTiss.countDocuments(filtro), catalogo.totalTermos);
  const termo = termos.find(item => item.fimVigencia) ?? termos[0];
  const data = termo.fimVigencia ?? termo.inicioVigencia;
  await assert.rejects(consultarTermo(catalogo.versao, data, termo.codigo), { code: 'TISS_CATALOGO_NAO_ENCONTRADO' });
  await CatalogoTussTiss.create(catalogo);
  const consultado = await consultarTermo(catalogo.versao, data, termo.codigo);
  assert.equal(consultado.codigo, termo.codigo);
  assert.equal(consultado.termo, termo.termo);
  assert.equal(consultado.sha256, catalogo.sha256);
  assert.equal(consultado.fonte, catalogo.fonte);
}

test('pacote ANS 202609 passa pela importação e consulta com transporte Mongoose simulado', {
  skip: !zipTuss ? 'Informe TISS_TEST_TUSS_ZIP com o ZIP oficial local.' : false,
  timeout: 20_000
}, async t => {
  const { catalogo, termos } = carregarPacoteOficial();
  assert.equal(catalogo.totalTermos, 5969);
  assert.equal(new Set(termos.map(item => item.codigo)).size, catalogo.totalTermos);
  for (const model of [CatalogoTussTiss, TermoTussTiss]) {
    t.mock.method(model, 'listIndexes', async () => model.schema.indexes().map(([key, options]) => ({ key, ...options })));
  }
  const registros = new Map();
  let manifesto;
  t.mock.method(TermoTussTiss.collection, 'insertMany', async docs => {
    for (const doc of docs) registros.set(doc.codigo, doc);
    return { acknowledged: true, insertedCount: registros.size };
  });
  t.mock.method(TermoTussTiss.collection, 'countDocuments', async filtro => [...registros.values()]
    .filter(termo => termo.versao === filtro.versao && termo.tabela === filtro.tabela).length);
  t.mock.method(TermoTussTiss.collection, 'findOne', async filtro => {
    const termo = registros.get(filtro.codigo);
    assert.equal(filtro.inicioVigencia.$lte, filtro.$or[1].fimVigencia.$gte);
    const data = filtro.inicioVigencia.$lte;
    return termo && termo.versao === filtro.versao && termo.tabela === filtro.tabela &&
      termo.inicioVigencia <= data && (!termo.fimVigencia || termo.fimVigencia >= data) ? termo : null;
  });
  t.mock.method(CatalogoTussTiss.collection, 'insertOne', async doc => {
    manifesto = doc;
    return { acknowledged: true, insertedId: doc._id };
  });
  t.mock.method(CatalogoTussTiss.collection, 'findOne', async filtro =>
    manifesto?.versao === filtro.versao && manifesto.tabela === filtro.tabela ? manifesto : null);
  await importarEConsultar({ catalogo, termos });
});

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
  const args = [
    '--dbpath', pasta, '--bind_ip', '127.0.0.1', '--port', String(porta), '--nounixsocket', '--quiet'
  ];
  if (replicaSet) args.push('--replSet', 'med1TissFixture', '--oplogSize', '64');
  const child = spawn('mongod', args, { stdio: 'ignore' });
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
    const admin = mongoose.connection.db.admin();
    const opts = await admin.command({ getCmdLineOpts: 1 });
    assert.equal(await realpath(opts.parsed.storage.dbPath), pasta);
    assert.equal(opts.parsed.net.bindIp, '127.0.0.1');
    assert.equal(opts.parsed.net.port, porta);
    assert.equal(mongoose.connection.name, 'med1_tiss_fixture');
    if (replicaSet) {
      assert.equal(opts.parsed.replication.replSetName ?? opts.parsed.replication.replSet, 'med1TissFixture');
      await admin.command({ replSetInitiate: { _id: 'med1TissFixture', members: [{ _id: 0, host: '127.0.0.1:' + porta }] } });
      for (let tentativa = 0; tentativa < 60; tentativa += 1) {
        if ((await admin.command({ hello: 1 })).isWritablePrimary) return;
        await sleep(150);
      }
      throw new Error('O replica set descartável não elegeu um primário.');
    }
    return;
  }
  throw new Error('A instância descartável não ficou disponível.');
}

test('MongoDB descartável impõe unicidade por clínica e preserva cadastros legados', {
  skip: process.env.TISS_TEST_MONGOD !== '1' ? 'Opte com TISS_TEST_MONGOD=1 para iniciar um mongod próprio.' : false,
  timeout: 50_000
}, async t => {
  await instanciarMongo(t);
  if (replicaSet) await GuardaEmissaoTiss.createCollection();
  const modelos = [
    OperadoraTiss, ConcessaoTiss, ConvenioOperadora, EntidadeFaturadoraTiss, UnidadeExecutanteTiss,
    ContratoTissVersao, CoberturaPacienteTiss, CatalogoTussTiss, TermoTussTiss, AutorizacaoTiss, ExecucaoAssistencial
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
    versao: '209912', tabela: '22', codigo: '00123456', termo: 'Procedimento sintético', inicioVigencia: '2026-09-01', fimVigencia: '2026-12-31'
  };
  const catalogo = {
    versao: termoTuss.versao, tabela: termoTuss.tabela, fonte: 'https://med1-fixture.invalid/tuss.zip',
    sha256: 'a'.repeat(64), totalTermos: 1
  };
  await importarEConsultar({ catalogo, termos: [termoTuss] });
  await assert.rejects(TermoTussTiss.create(termoTuss), { code: 11000 });
  await TermoTussTiss.create({ ...termoTuss, versao: '209911' });
  await assert.rejects(consultarTermo(termoTuss.versao, '2027-01-01', termoTuss.codigo), { code: 'TISS_TERMO_NAO_VIGENTE' });
  await t.test('importa e consulta a edição oficial ANS 202609', { skip: !zipTuss }, async () => {
    await importarEConsultar(carregarPacoteOficial());
  });
  const [um, dois] = await Promise.all([criarCadastro('entidade', a, entrada), criarCadastro('entidade', a, entrada)]);
  assert.deepEqual(um.dados, dois.dados);
  assert.equal(Number(um.criado) + Number(dois.criado), 1);
  assert.notEqual((await criarCadastro('entidade', b, entrada)).dados.id, um.dados.id);

  const operadora = await OperadoraTiss.create({ registroAns: '001234', nome: 'Operadora Sintética', ativa: true });
  const unidade = await UnidadeExecutanteTiss.create({ clinicaId: a.clinicaId, codigo: 'SIM-U', nome: 'Unidade Sintética' });
  const contrato = {
    codigo: 'SIM-C', operadoraId: String(operadora._id), entidadeFaturadoraId: um.dados.id,
    unidadeExecutanteId: String(unidade._id), codigoPrestador: 'SIM-01', comunicacao: '04.03.00',
    formatoRemessa: 'xml', limiteGuias: 50, ativo: true, tarifas: [], catalogoTussVersao: termoTuss.versao,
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
  assert.equal(reason.status, 409,
    `Rejeição da revisão: ${reason.name} (${reason.code ?? 'sem código'}) ${reason.message}`);
  assert.match(reason.code, /^TISS_(REVISAO_DESATUALIZADA|CONFIGURACAO_CONCORRENTE)$/);
  assert.equal(await ContratoTissVersao.countDocuments({ clinicaId: a.clinicaId, codigo: contrato.codigo }), 2);
  if (replicaSet) {
    const guarda = await GuardaEmissaoTiss.findById(a.clinicaId).lean();
    assert.equal(guarda?.revisao, 2);
  }
  assert.equal((await consultarContrato(a.clinicaId, contrato.codigo, { data: '2026-11-30' })).versao, 1);
  assert.equal((await consultarContrato(a.clinicaId, contrato.codigo, { data: '2026-12-01' })).versao, 2);
  await assert.rejects(consultarContrato(a.clinicaId, contrato.codigo, { data: '2027-01-01' }), { status: 404 });
  await assert.rejects(consultarContrato(b.clinicaId, contrato.codigo, { data: '2026-12-01' }), { status: 404 });

  await t.test('autorizações e sessões disputam a última sessão sem exceder saldo ou repetir referência', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-27T15:00:00.000Z') });
    const objetoId = valor => new mongoose.Types.ObjectId(valor);
    await Patient.collection.insertOne({ _id: objetoId(cobertura.pacienteId), clinicaId: objetoId(a.clinicaId), name: 'Paciente sintético' });
    await User.collection.insertOne({ _id: objetoId(a.usuarioId), clinicaId: objetoId(a.clinicaId), role: 'fisioterapeuta', isActive: true, name: 'Executante sintético' });
    const pedido = numero => '00000000-0000-4000-8000-' + String(numero).padStart(12, '0');
    const dados = {
      pacienteId: cobertura.pacienteId, solicitanteId: a.usuarioId, codigoCobertura: atual.codigo, codigoContrato: contrato.codigo,
      numeroGuia: 'SIM-001', dataAutorizacao: '2026-11-01', vigencia: { inicio: '2026-11-01', fim: '2026-11-27' },
      procedimentos: [{ codigoTuss: termoTuss.codigo, quantidadeAutorizada: 1 }], requestId: pedido(11)
    };
    const aoMesmoTempo = await Promise.all([criarAutorizacao(a, dados), criarAutorizacao(a, dados)]);
    assert.equal(aoMesmoTempo.filter(item => item.criado).length, 1);
    const { id } = aoMesmoTempo[0].dados;
    assert.equal(aoMesmoTempo[1].dados.id, id);
    await assert.rejects(criarAutorizacao(a, { ...dados, requestId: pedido(12) }), { code: 'TISS_GUIA_DUPLICADA' });
    await assert.rejects(consultarAutorizacao(b.clinicaId, id, {}), { code: 'TISS_AUTORIZACAO_NAO_ENCONTRADA' });
    const sessao = { codigoTuss: termoTuss.codigo, dataRealizacao: '2026-11-27', referencia: 'sim:item-13', requestId: pedido(13) };
    const corrida = await Promise.allSettled([
      registrarSessao(a, id, 'realizacao', sessao),
      registrarSessao(a, id, 'realizacao', { ...sessao, referencia: 'sim:item-14', requestId: pedido(14) })
    ]);
    const sucesso = corrida.find(item => item.status === 'fulfilled');
    const falha = corrida.find(item => item.status === 'rejected');
    assert.equal(sucesso.value.criado, true);
    assert.equal(falha.reason.code, 'TISS_SESSOES_ESGOTADAS');
    const outra = await criarAutorizacao(a, { ...dados, numeroGuia: 'SIM-002', requestId: pedido(15) });
    await assert.rejects(registrarSessao(a, outra.dados.id, 'realizacao', {
      ...sessao, referencia: sucesso.value.dados.referencia, requestId: pedido(16)
    }), { code: 'TISS_REFERENCIA_DUPLICADA' });
    const { sessaoId } = sucesso.value.dados;
    await registrarSessao(a, id, 'comprovacao', { sessaoId, referencia: 'sim:comprovante', requestId: pedido(17) });
    await registrarSessao(a, id, 'faturamento', { sessaoId, referencia: 'sim:cobranca:item-1', requestId: pedido(18) });
    const registrada = await consultarAutorizacao(a.clinicaId, id, {});
    assert.deepEqual(registrada.contagem, { autorizadas: 1, realizadas: 1, comprovadas: 1, faturadas: 1, disponiveis: 0 });
  });

  await t.test('agenda tem uma execução por vínculo e o TISS preserva a sessão quando a origem é cancelada', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-27T15:00:00.000Z') });
    await Clinica.create({ _id: a.clinicaId, name: 'Clínica sintética', donoId: a.usuarioId });
    const agenda = await Appointment.create({
      patientId: cobertura.pacienteId, profissionalId: a.usuarioId, clinicaId: a.clinicaId,
      appointmentDate: new Date('2026-11-27T11:30:00Z'), status: 'confirmado'
    });
    const origem = { patientId: cobertura.pacienteId, belongsTo: a.usuarioId, clinicaId: a.clinicaId,
      signingRecord: { completed: true, completedAt: new Date('2026-11-27T14:00:00Z') } };
    const evolucoes = await Evolution.create([origem, origem]);
    const execucao = {
      modalidade: 'convenio', dataRealizacao: '2026-11-27', agendamentoId: String(agenda._id),
      itens: [{ codigoTuss: termoTuss.codigo, horaInicial: '08:30:00', horaFinal: '09:00:00' }]
    };
    const execucoes = await Promise.allSettled(evolucoes.map(evolucao => confirmarExecucao(
      { clinicaId: a.clinicaId, executanteId: a.usuarioId }, { pacienteId: cobertura.pacienteId, evolucaoId: String(evolucao._id) }, execucao
    )));
    assert.equal(execucoes.filter(item => item.status === 'fulfilled').length, 1);
    assert.equal(execucoes.find(item => item.status === 'rejected').reason.code, 'EXECUCAO_AGENDAMENTO_JA_VINCULADO');
    const { dados } = execucoes.find(item => item.status === 'fulfilled').value;
    const autorizacao = await criarAutorizacao(a, {
      pacienteId: cobertura.pacienteId, solicitanteId: a.usuarioId, codigoCobertura: atual.codigo, codigoContrato: contrato.codigo,
      numeroGuia: 'SIM-003', dataAutorizacao: '2026-11-01', vigencia: { inicio: '2026-11-01', fim: '2026-11-27' },
      procedimentos: [{ codigoTuss: termoTuss.codigo, quantidadeAutorizada: 1 }], requestId: '00000000-0000-4000-8000-000000000019'
    });
    const sessao = await registrarSessaoAssistencial(a, autorizacao.dados.id, {
      evolucaoId: dados.evolucaoId, itemId: dados.itens[0].id, requestId: '00000000-0000-4000-8000-000000000020'
    });
    assert.equal(sessao.criado, true);
    assert.equal(sessao.dados.origemAssistencial.agendamentoId, String(agenda._id));
    await Evolution.updateOne({ _id: dados.evolucaoId, clinicaId: a.clinicaId }, { $set: { canceled: true } });
    await assert.rejects(registrarSessao(a, autorizacao.dados.id, 'comprovacao', {
      sessaoId: sessao.dados.sessaoId, referencia: 'sim:comprovante', requestId: '00000000-0000-4000-8000-000000000021'
    }), { code: 'TISS_EXECUCAO_ORIGEM_INATIVA' });
    const historico = await consultarAutorizacao(a.clinicaId, autorizacao.dados.id, {});
    assert.equal(historico.sessoes[0].pendenciaOrigem, 'TISS_EXECUCAO_ORIGEM_INATIVA');
    assert.deepEqual((await listarExecucoesConvenio(a.clinicaId, { limite: 25 })).itens, [
      { evolucaoId: dados.evolucaoId, origemAtiva: false }
    ]);
  });

  await t.test('replica set publica apenas um fechamento e arquiva o XML validado na mesma transação', {
    skip: !replicaSet || !zipXsd ? 'Informe TISS_TEST_MONGOD_RS=1 e TISS_TEST_XSD_ZIP.' : false
  }, async t => {
    const agora = new Date('2026-11-27T15:00:00Z');
    t.mock.timers.enable({ apis: ['Date'], now: agora });
    const pasta = await mkdtemp(join(tmpdir(), 'med1-tiss-mongo-xsd-'));
    t.after(() => rm(pasta, { recursive: true, force: true }));
    process.env.TISS_ARQUIVO_KEY = Buffer.alloc(32, 19).toString('base64');
    process.env.TISS_XSD_DIR = join(pasta, 'schema');
    t.after(() => { delete process.env.TISS_ARQUIVO_KEY; delete process.env.TISS_XSD_DIR; });
    execFileSync('python3', [join(__dirname, '../scripts/preparar-xsd-tiss.py'), zipXsd, process.env.TISS_XSD_DIR]);
    await SequenciaEmissaoTiss.createCollection();
    await EmissaoTiss.createIndexes();
    await verificarIndicesUnicos(EmissaoTiss);
    await User.updateOne({ _id: a.usuarioId, clinicaId: a.clinicaId }, { $set: {
      conselhoProfissional: 'CREFITO', numeroRegistroProfissional: '00001', conselhoUf: 'PE'
    } });
    const pedido = numero => '00000000-0000-4000-8000-' + String(numero).padStart(12, '0');
    const unidadeEmissora = await UnidadeExecutanteTiss.create({
      clinicaId: a.clinicaId, codigo: 'SIM-UE', nome: 'Unidade sintética emissora', cnes: '0000001'
    });
    const vinculo = {
      ...contrato, codigo: 'SIM-EMISSAO', unidadeExecutanteId: String(unidadeEmissora._id),
      tarifas: [{ codigoTuss: termoTuss.codigo, valorCentavos: 1250 }], requestId: pedido(22)
    };
    await salvarContrato(a, vinculo);
    const novaCobertura = { ...cobertura, ativo: true, codigo: 'SIM-COB-EMISSAO', codigoContrato: vinculo.codigo, requestId: pedido(23) };
    const { clinicaId, ...coberturaEntrada } = novaCobertura;
    await salvarCobertura(a, coberturaEntrada);
    const autorizada = await criarAutorizacao(a, {
      pacienteId: cobertura.pacienteId, solicitanteId: a.usuarioId, codigoCobertura: novaCobertura.codigo, codigoContrato: vinculo.codigo,
      numeroGuia: 'SIM-004', dataAutorizacao: '2026-11-01', vigencia: { inicio: '2026-11-01', fim: '2026-11-27' },
      procedimentos: [{ codigoTuss: termoTuss.codigo, quantidadeAutorizada: 1 }], requestId: pedido(24)
    });
    const evolucao = await Evolution.create({
      patientId: cobertura.pacienteId, belongsTo: a.usuarioId, clinicaId,
      signingRecord: { completed: true, completedAt: new Date('2026-11-27T14:00:00Z') }
    });
    const confirmada = await confirmarExecucao({ clinicaId, executanteId: a.usuarioId }, {
      pacienteId: cobertura.pacienteId, evolucaoId: String(evolucao._id)
    }, { modalidade: 'convenio', dataRealizacao: '2026-11-27', itens: [{ codigoTuss: termoTuss.codigo }] });
    const realizada = await registrarSessaoAssistencial(a, autorizada.dados.id, {
      evolucaoId: String(evolucao._id), itemId: confirmada.dados.itens[0].id, requestId: pedido(25)
    });
    const selecao = [{
      autorizacaoId: autorizada.dados.id, sessoesIds: [realizada.dados.sessaoId], dados: {
        atendimentoRN: 'N', solicitanteDoContrato: true, cboSolicitante: '223605', dataSolicitacao: '2026-11-01',
        caraterAtendimento: '1', indicacaoClinica: 'Sessão sintética', tipoAtendimento: '03',
        indicacaoAcidente: '9', regimeAtendimento: '01'
      }
    }];
    const previa = await preverEmissao(a, selecao, agora);
    assert.equal(previa.valida, true, JSON.stringify(previa.pendencias));
    const entrada = { selecao, previewToken: previa.previewToken, requestId: pedido(26) };
    const concorrentes = await Promise.allSettled([
      fecharEmissao(a, entrada, agora), fecharEmissao(a, { ...entrada, requestId: pedido(27) }, agora)
    ]);
    const vencedor = concorrentes.find(item => item.status === 'fulfilled');
    assert.equal(concorrentes.filter(item => item.status === 'fulfilled').length, 1);
    assert.equal(concorrentes.find(item => item.status === 'rejected').reason.status, 409);
    const { id: emitida, lotes: [lote] } = vencedor.value.dados;
    assert.equal(await EmissaoTiss.countDocuments({ clinicaId }), 1);
    assert.equal(sha256((await baixarLote(clinicaId, emitida, lote.numero)).bytes), lote.sha256);
    const fonte = await Evolution.findById(evolucao._id).select('+tissEmissaoGuard').lean();
    assert.equal(String(fonte.tissEmissaoGuard), emitida);
    const salvo = await consultarAutorizacao(clinicaId, autorizada.dados.id, {});
    assert.equal(salvo.sessoes[0].emissao.id, emitida);
  });
});
