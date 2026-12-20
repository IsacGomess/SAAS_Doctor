const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { instanciarMongo } = require('./fixtures/mongoDescartavel.cjs');
const mongoose = require('mongoose');
const User = require('../src/modules/users/user.model.js');
const Patient = require('../src/modules/patients/patient.model.js');
const Evolution = require('../src/modules/patients/evolution.model.js');
const Appointment = require('../src/modules/appointments/appointment.model.js');
const atualizarRealizacao = require('../src/modules/appointments/appointment.realizacao.js');
const Clinica = require('../src/modules/clinics/clinic.model.js');
const Convenio = require('../src/modules/convenios/convenio.model.js');
const { ExecucaoAssistencial } = require('../src/modules/patients/execucao.model.js');
const { confirmarExecucao, listarExecucoesConvenio } = require('../src/modules/patients/execucao.service.js');
const { AutorizacaoTiss } = require('../src/modules/tiss/tiss.autorizacao.model.js');
const { consultarAutorizacao, criarAutorizacao, revisarAutorizacao, registrarSessao, registrarSessaoAssistencial } = require('../src/modules/tiss/tiss.autorizacao.service.js');
const {
  OperadoraTiss, ConcessaoTiss, ConvenioOperadora, EntidadeFaturadoraTiss, UnidadeExecutanteTiss,
  ContratoTissVersao, CoberturaPacienteTiss, CatalogoTussTiss, TermoTussTiss
} = require('../src/modules/tiss/tiss.models.js');
const { criarCadastro, salvarContrato, salvarCobertura, consultarContrato, consultarTermo,
  salvarModeloFaturamento, consultarModeloGlobal, salvarCredenciamentosConvenio } = require('../src/modules/tiss/tiss.config.service.js');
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

test('MongoDB descartável impõe unicidade por clínica e preserva cadastros legados', {
  skip: process.env.TISS_TEST_MONGOD !== '1' ? 'Opte com TISS_TEST_MONGOD=1 para iniciar um mongod próprio.' : false,
  timeout: 50_000
}, async t => {
  await instanciarMongo(t, { replicaSet });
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
  const convenioLocal = await Convenio.create({ clinicaId: a.clinicaId, nome: 'Convênio sintético', ativo: true });
  await ConvenioOperadora.create({
    clinicaId: a.clinicaId, convenioId: convenioLocal._id, operadoraId: operadora._id, criadoPor: a.usuarioId,
    requestId: '00000000-0000-4000-8000-000000000030'
  });
  const unidade = await UnidadeExecutanteTiss.create({ clinicaId: a.clinicaId, codigo: 'SIM-U', nome: 'Unidade Sintética' });
  const contrato = {
    codigo: 'SIM-C', operadoraId: String(operadora._id), entidadeFaturadoraId: um.dados.id,
    unidadeExecutanteId: String(unidade._id), codigoPrestador: 'SIM-01', comunicacao: '04.03.00',
    formatoRemessa: 'xml', limiteGuias: 50, ativo: true,
    tarifas: [{ codigoTuss: termoTuss.codigo, valorCentavos: 1250 }], catalogoTussVersao: termoTuss.versao,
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
    const revisada = await revisarAutorizacao(a, autorizada.dados.id, {
      requestId: pedido(30), expectedRevision: salvo.revisao, vigencia: salvo.vigencia,
      procedimentos: [{ codigoTuss: termoTuss.codigo, quantidadeAutorizada: 2 }],
      ajusteSolicitante: { cbo: '223605' }, motivoCboDesconhecido: null
    });
    assert.equal(revisada.contagem.disponiveis, 1);
    assert.equal(revisada.sessoes[0].emissao.id, emitida);
    assert.equal(sha256((await baixarLote(clinicaId, emitida, lote.numero)).bytes), lote.sha256);

    await t.test('confirmações concorrentes pela agenda geram uma sessão e estorno concorre com o fechamento', async t => {
      process.env.TISS_ENABLED = 'true';
      t.after(() => { delete process.env.TISS_ENABLED; });
      const autorizacaoAgenda = await criarAutorizacao(a, {
        pacienteId: cobertura.pacienteId, solicitanteId: a.usuarioId, codigoCobertura: novaCobertura.codigo, codigoContrato: vinculo.codigo,
        numeroGuia: 'SIM-005', dataAutorizacao: '2026-11-01', vigencia: { inicio: '2026-11-01', fim: '2026-11-27' },
        procedimentos: [{ codigoTuss: termoTuss.codigo, quantidadeAutorizada: 10 }], requestId: pedido(28)
      });
      const agenda = await Appointment.create({
        patientId: cobertura.pacienteId, profissionalId: a.usuarioId, clinicaId,
        appointmentDate: new Date('2026-11-27T12:30:00Z'), status: 'confirmado',
        convenio: { codigoCobertura: novaCobertura.codigo, codigoTuss: termoTuss.codigo, autorizacaoId: autorizacaoAgenda.dados.id }
      });
      const filtro = { _id: agenda._id, clinicaId };
      const usuario = { id: a.usuarioId, role: 'fisioterapeuta', registroProf: '00001' };
      const evolucoesAntes = await Evolution.countDocuments({ clinicaId });
      const [primeira, segunda] = await Promise.all([atualizarRealizacao(filtro, usuario), atualizarRealizacao(filtro, usuario)]);
      const origem = String(primeira.appointment.execucaoAgendaId);
      assert.equal(String(segunda.appointment.execucaoAgendaId), origem);
      assert.equal(primeira.saldo.disponiveis, 9);
      assert.equal(segunda.saldo.disponiveis, 9);
      assert.equal(await Evolution.countDocuments({ clinicaId }), evolucoesAntes);
      assert.equal(await ExecucaoAssistencial.countDocuments({ clinicaId, agendamentoId: agenda._id }), 1);
      const autorizacaoId = autorizacaoAgenda.dados.id;
      const registro = await consultarAutorizacao(clinicaId, autorizacaoId, {});
      assert.equal(registro.sessoes.length, 1);
      assert.equal(registro.sessoes[0].realizacao.origemAssistencial.execucaoId, origem);
      const selecaoAgenda = [{ autorizacaoId, sessoesIds: [registro.sessoes[0].id], dados: selecao[0].dados }];
      const previaAgenda = await preverEmissao(a, selecaoAgenda, agora);
      assert.equal(previaAgenda.valida, true, JSON.stringify(previaAgenda.pendencias));
      const operacoes = await Promise.allSettled([
        fecharEmissao(a, { selecao: selecaoAgenda, previewToken: previaAgenda.previewToken, requestId: pedido(29) }, agora),
        atualizarRealizacao(filtro, usuario, origem)
      ]);
      assert.equal(operacoes.filter(item => item.status === 'fulfilled').length, 1);
      assert.equal(operacoes.find(item => item.status === 'rejected').reason.status, 409);
      const saldo = await consultarAutorizacao(clinicaId, autorizacaoId, {});
      if (operacoes[0].status === 'fulfilled') {
        assert.equal(saldo.contagem.faturadas, 1);
        assert.equal(saldo.contagem.disponiveis, 9);
        const { id, lotes: [loteAgenda] } = operacoes[0].value.dados;
        assert.equal(sha256((await baixarLote(clinicaId, id, loteAgenda.numero)).bytes), loteAgenda.sha256);
      } else {
        assert.equal(saldo.contagem.disponiveis, 10);
        assert.equal(await ExecucaoAssistencial.countDocuments({ clinicaId, agendamentoId: agenda._id }), 0);
      }
    });

    async function autorizarParaAgenda(codigoContrato, dadosCobertura, numero, quantidade) {
      return (await criarAutorizacao(a, {
        pacienteId: dadosCobertura.pacienteId, solicitanteId: a.usuarioId, codigoCobertura: dadosCobertura.codigo, codigoContrato,
        numeroGuia: 'TESTE-' + numero, dataAutorizacao: '2026-11-01', vigencia: { inicio: '2026-11-01', fim: '2026-11-27' },
        contratadoSolicitante: { proprio: true }, solicitacaoOriginal: {
          dataSolicitacao: '2026-11-01', indicacaoClinica: 'Indicação sintética documentada', atendimentoRN: 'N', indicacaoAcidente: '9'
        },
        procedimentos: [{ codigoTuss: termoTuss.codigo, quantidadeAutorizada: quantidade }], requestId: pedido(numero)
      })).dados.id;
    }

    async function confirmarNaAgenda({ pacienteId, codigo }, autorizacaoId, idExecutante, indice) {
      const agenda = await Appointment.create({
        patientId: pacienteId, profissionalId: idExecutante, clinicaId,
        appointmentDate: new Date(Date.UTC(2026, 10, 27, 13, indice * 2)), durationMinutes: 2, status: 'confirmado',
        convenio: { codigoCobertura: codigo, codigoTuss: termoTuss.codigo, autorizacaoId }
      });
      const resultado = await atualizarRealizacao({ _id: agenda._id, clinicaId },
        { id: idExecutante, role: 'fisioterapeuta', registroProf: '00001' });
      assert.deepEqual(resultado.pendencias, []);
    }

    const modelo = { tipoAtendimento: '03', regimeAtendimento: '01', caraterAtendimento: '1' };
    await t.test('dez sessões da agenda reutilizam credenciamentos e recuperam o CBO corrigido sem intervenção na guia', async t => {
      process.env.TISS_ENABLED = 'true';
      t.after(() => { delete process.env.TISS_ENABLED; });
      const segundo = new mongoose.Types.ObjectId();
      await User.collection.insertOne({ _id: segundo, clinicaId: new mongoose.Types.ObjectId(clinicaId),
        role: 'fisioterapeuta', isActive: true, name: 'Segundo executante sintético', email: 'executante-2@med1-fixture.invalid',
        conselhoProfissional: 'CREFITO', conselhoUf: 'PE', numeroRegistroProfissional: '00002', cboTiss: '000000' });
      await User.updateOne({ _id: a.usuarioId, clinicaId }, { $set: { cboTiss: '223605' } });
      const contratoHonorarios = {
        ...vinculo, codigo: 'SIM-HONORARIOS', requestId: pedido(110),
        tarifas: [{ ...vinculo.tarifas[0], honorarios: 'individual', grauPart: '12' }],
        regras: { ...vinculo.regras, credenciamentosExecutantes: [
          // Papéis declarados na fixture, nunca inferidos do CBO.
          { profissionalId: a.usuarioId, codigoPrestador: '001010', codigoTuss: termoTuss.codigo, grauPart: '11' }
        ] }
      };
      await salvarContrato(a, contratoHonorarios);
      const convenioId = String(convenioLocal._id);
      await salvarCredenciamentosConvenio(clinicaId, convenioId, [{ profissionalId: String(segundo), codigoPrestador: '002020' }]);
      const coberturaHonorarios = { ...coberturaEntrada, convenioId,
        codigo: 'SIM-COB-HONOR', codigoContrato: contratoHonorarios.codigo, requestId: pedido(111) };
      await salvarCobertura(a, coberturaHonorarios);
      assert.deepEqual(await salvarModeloFaturamento(clinicaId, { valores: modelo }), modelo);
      assert.deepEqual(await consultarModeloGlobal(clinicaId), modelo);
      assert.deepEqual(await consultarModeloGlobal(b.clinicaId), {});
      const autorizacaoId = await autorizarParaAgenda(contratoHonorarios.codigo, coberturaHonorarios, 112, 10);
      for (let i = 0; i < 10; i++) await confirmarNaAgenda(coberturaHonorarios, autorizacaoId, i < 5 ? a.usuarioId : String(segundo), i);
      const selecao = [{ autorizacaoId, dados: {} }];
      const incompleta = await preverEmissao(a, selecao, agora);
      assert.deepEqual(incompleta.pendencias.map(p => [p.code, p.profissionalId]), [
        ['TISS_CBO_EXECUTANTE_INCOMPATIVEL', String(segundo)]
      ]);
      await User.updateOne({ _id: segundo, clinicaId }, { $set: { cboTiss: '223605' } });
      const previa = await preverEmissao(a, selecao, agora);
      assert.equal(previa.valida, true, JSON.stringify(previa.pendencias));
      await salvarModeloFaturamento(clinicaId, { valores: { ...modelo, regimeAtendimento: '02' } });
      await assert.rejects(fecharEmissao(a, { selecao, previewToken: previa.previewToken, requestId: pedido(113) }, agora),
        { code: 'TISS_PREVIA_DESATUALIZADA' });
      const atual = await preverEmissao(a, selecao, agora);
      const emissao = await fecharEmissao(a, { selecao, previewToken: atual.previewToken, requestId: pedido(114) }, agora);
      const [lote] = emissao.dados.lotes;
      const xml = await baixarLote(clinicaId, emissao.dados.id, lote.numero);
      assert.equal(lote.quantidadeGuias, 1);
      assert.equal(sha256(xml.bytes), lote.arquivoSha256);
      for (const grau of ['11', '12']) {
        assert.equal(xml.bytes.toString('latin1').split(`<ans:grauPart>${grau}</ans:grauPart>`).length - 1, 5);
      }
      for (const codigo of ['001010', '002020']) {
        assert.equal(xml.bytes.toString('latin1').split(`<ans:codigoPrestadorNaOperadora>${codigo}</ans:codigoPrestadorNaOperadora>`).length - 1, 5);
      }
      await assert.rejects(baixarLote(b.clinicaId, emissao.dados.id, lote.numero), { status: 404 });
    });

    await t.test('mede a preparação e o fechamento de 50 guias sem complementos manuais', {
      skip: process.env.TISS_TEST_LOTE_50 !== '1' && 'Opte pela medição com TISS_TEST_LOTE_50=1.'
    }, async t => {
      process.env.TISS_ENABLED = 'true';
      t.after(() => { delete process.env.TISS_ENABLED; });
      await salvarModeloFaturamento(clinicaId, { valores: modelo });
      const selecao = [];
      for (let i = 0; i < 50; i++) {
        const paciente = await Patient.create({ clinicaId, name: 'Paciente sintético de carga ' + i,
          cpf: String(1000 + i).padStart(11, '0') });
        const dadosCobertura = { ...coberturaEntrada, pacienteId: String(paciente._id),
          carteira: 'BENCH-' + i, requestId: pedido(1000 + i) };
        await salvarCobertura(a, dadosCobertura);
        const autorizacaoId = await autorizarParaAgenda(vinculo.codigo, dadosCobertura, 2000 + i, 1);
        await confirmarNaAgenda(dadosCobertura, autorizacaoId, a.usuarioId, i);
        selecao.push({ autorizacaoId, dados: {} });
      }
      const inicio = performance.now();
      const previa = await preverEmissao(a, selecao, agora);
      const aposPrevia = performance.now();
      assert.equal(previa.valida, true, JSON.stringify(previa.pendencias));
      assert.equal(previa.guias.length, 50);
      const emitida = await fecharEmissao(a, { selecao, previewToken: previa.previewToken, requestId: pedido(3000) }, agora);
      const aposFechamento = performance.now();
      assert.equal(emitida.dados.lotes.reduce((total, lote) => total + lote.quantidadeGuias, 0), 50);
      for (const lote of emitida.dados.lotes) {
        assert.equal(sha256((await baixarLote(clinicaId, emitida.dados.id, lote.numero)).bytes), lote.arquivoSha256);
      }
      t.diagnostic(`50 guias · prévia ${(aposPrevia - inicio).toFixed(1)} ms · fechamento ${(aposFechamento - aposPrevia).toFixed(1)} ms · 0 complementos manuais na conferência`);
    });
  });
});
