const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const mongoose = require('mongoose');
const Patient = require('../src/modules/patients/patient.model.js');
const User = require('../src/modules/users/user.model.js');
const Evolution = require('../src/modules/patients/evolution.model.js');
const { ExecucaoAssistencial } = require('../src/modules/patients/execucao.model.js');
const { SolicitanteExternoTiss } = require('../src/modules/tiss/tiss.solicitantes.js');
const { validarXmls } = require('../src/modules/tiss/tiss.xsd.js');
const { AutorizacaoTiss } = require('../src/modules/tiss/tiss.autorizacao.model.js');
const {
  CoberturaPacienteTiss, ContratoTissVersao, OperadoraTiss, EntidadeFaturadoraTiss, UnidadeExecutanteTiss,
  CatalogoTussTiss, TermoTussTiss
} = require('../src/modules/tiss/tiss.models.js');
const { EmissaoTiss, SequenciaEmissaoTiss, GuardaEmissaoTiss } = require('../src/modules/tiss/tiss.emissao.model.js');
const { prepararGuias, dataHoraEmissao } = require('../src/modules/tiss/tiss.preparo.js');
const { dividirLotes } = require('../src/modules/tiss/tiss.lote.js');
const { preverEmissao, fecharEmissao, baixarLote, listarEmissoes } = require('../src/modules/tiss/tiss.emissao.service.js');
const { gravarRevisaoParaEmissao } = require('../src/modules/tiss/tiss.emissao.guarda.js');
const { registrarSessao } = require('../src/modules/tiss/tiss.autorizacao.service.js');
const { criarTokenPrevia, validarTokenPrevia, abrirArquivo, sha256 } = require('../src/modules/tiss/tiss.arquivo.js');

const id = numero => numero.toString(16).padStart(24, '0');
const pedido = numero => '00000000-0000-4000-8000-' + String(numero).padStart(12, '0');
const contexto = { clinicaId: id(1), usuarioId: id(2) };
const agora = new Date('2026-11-27T15:30:00Z');
const codigoTuss = '00123456';
const dados = {
  atendimentoRN: 'N', solicitanteDoContrato: true, cboSolicitante: '223605', dataSolicitacao: '2026-09-30',
  caraterAtendimento: '1', indicacaoClinica: 'Sessão sintética', tipoAtendimento: '03',
  indicacaoAcidente: '9', regimeAtendimento: '01', seriado: true
};
const selecao = [{ autorizacaoId: id(7), dados }];

function consulta(ler) {
  let executada = false;
  return {
    select() { return this; }, sort() { return this; }, read() { return this; }, lean() { return this; }, session() { return this; },
    then(resolve, reject) {
      if (executada) return reject(new Error('A mesma consulta foi executada novamente.'));
      executada = true;
      return Promise.resolve().then(ler).then(resolve, reject);
    }
  };
}

function executarLeitura(t, model, registro) {
  return t.mock.method(model, 'findOne', filtro => consulta(() =>
    filtro.clinicaId && filtro.clinicaId !== contexto.clinicaId ? null : registro));
}

function preparar(t) {
  process.env.TISS_ARQUIVO_KEY = Buffer.alloc(32, 19).toString('base64');
  t.after(() => { delete process.env.TISS_ARQUIVO_KEY; });
  const auditoria = { atorId: contexto.usuarioId, registradoEm: agora };
  const eventos = [id(11), id(12)].flatMap((sessaoId, posicao) => [
    { tipo: 'realizacao', sessaoId, codigoTuss, dataRealizacao: posicao ? '2026-11-01' : '2026-10-17',
      referencia: 'sim:realizacao:' + sessaoId, auditoria },
    { tipo: 'comprovacao', sessaoId, referencia: 'sim:comprovante', auditoria }
  ]);
  const autorizacao = {
    _id: id(7), ...contexto, pacienteId: id(3), solicitanteId: id(4), operadoraId: id(5),
    codigoPrestador: '000007', codigoContrato: 'SIM-C', codigoCobertura: 'SIM-COB', numeroGuia: '00000123',
    dataAutorizacao: '2026-10-01', vigencia: { inicio: '2026-10-01', fim: '2026-11-27' },
    procedimentos: [{ codigoTuss, quantidadeAutorizada: 2 }], revisao: 4, eventos
  };
  const contrato = {
    codigo: 'SIM-C', versao: 1, operadoraId: id(5), entidadeFaturadoraId: id(6), unidadeExecutanteId: id(8), codigoPrestador: '000007',
    vigencia: { inicio: '2026-10-01', fim: null }, comunicacao: '04.03.00', formatoRemessa: 'xml', limiteGuias: 50, ativo: true,
    catalogoTussVersao: '202609', tarifas: [{ codigoTuss, valorCentavos: 1250 }],
    regras: { autorizacao: 'sempre', agruparPorCompetencia: false, separarSeriados: true }
  };
  executarLeitura(t, AutorizacaoTiss, autorizacao);
  executarLeitura(t, Patient, { _id: id(3), name: 'Pessoa Sintética' });
  executarLeitura(t, User, { _id: id(4), name: 'Profissional Sintética', conselhoProfissional: 'CREFITO',
    numeroRegistroProfissional: '00001', conselhoUf: 'PE' });
  executarLeitura(t, CoberturaPacienteTiss, { codigo: 'SIM-COB', codigoContrato: 'SIM-C', versao: 1,
    carteira: '000012345', vigencia: { inicio: '2026-10-01', fim: null } });
  executarLeitura(t, ContratoTissVersao, contrato);
  executarLeitura(t, OperadoraTiss, { registroAns: '001234' });
  executarLeitura(t, EntidadeFaturadoraTiss, { _id: id(6), nome: 'Clínica A & B' });
  executarLeitura(t, UnidadeExecutanteTiss, { _id: id(8), cnes: '0000001' });
  executarLeitura(t, CatalogoTussTiss, { sha256: 'a'.repeat(64) });
  executarLeitura(t, TermoTussTiss, { termo: 'Sessão sintética' });
  return { autorizacao, contrato };
}

test('prévia prioriza o CBO real do solicitante interno sobre um complemento avulso', async t => {
  const { autorizacao } = preparar(t);
  User.findOne.mock.mockImplementation(() => consulta(() => ({
    name: 'Profissional sintética', conselhoProfissional: 'CREFITO', conselhoUf: 'PE',
    numeroRegistroProfissional: '00001', cboTiss: '223605'
  })));
  autorizacao.solicitante = { nome: 'Nome preservado' };
  const plano = await prepararGuias(contexto, [{ ...selecao[0], dados: { ...dados, cboSolicitante: '225125' } }], agora);
  assert.equal(plano.guias[0].solicitante.cbo, '223605');
});

test('prévia agrupa sessões de competências diferentes conforme a revisão e valida regras de série', async t => {
  const { autorizacao, contrato } = preparar(t);
  let plano = await prepararGuias(contexto, selecao, agora);
  assert.deepEqual(plano.pendencias, []);
  assert.equal(plano.guias.length, 1);
  assert.equal(plano.guias[0].totalCentavos, 2500);
  assert.deepEqual(dividirLotes(plano.guias, dataHoraEmissao(agora))[0].metadados.competencias, ['2026-10', '2026-11']);
  assert.equal(OperadoraTiss.findOne.mock.callCount(), 1);

  contrato.regras.agruparPorCompetencia = true;
  plano = await prepararGuias(contexto, selecao, agora);
  assert.deepEqual(plano.guias.map(guia => guia.competencia), ['2026-10', '2026-11']);
  assert.equal(dividirLotes(plano.guias, dataHoraEmissao(agora)).length, 2);
  contrato.regras.exigirSeriadoCompleto = true;
  assert.ok((await prepararGuias(contexto, selecao, agora)).pendencias.some(p => p.code === 'TISS_GUIA_UNICA_INCOMPATIVEL'));

  contrato.regras.agruparPorCompetencia = false;
  autorizacao.procedimentos[0].quantidadeAutorizada = 3;
  assert.ok((await prepararGuias(contexto, selecao, agora)).pendencias.some(p => p.code === 'TISS_AUTORIZACAO_INCOMPLETA'));
  autorizacao.procedimentos[0].quantidadeAutorizada = 2;
  const parcial = [{ ...selecao[0], sessoesIds: [id(11)] }];
  assert.ok((await prepararGuias(contexto, parcial, agora)).pendencias.some(p => p.code === 'TISS_AUTORIZACAO_INCOMPLETA'));
});

test('preparação lista dados ausentes, tarifa e sessão já faturada sem emitir token', async t => {
  const { autorizacao, contrato } = preparar(t);
  const incompleta = [{ ...selecao[0], dados: {} }];
  const prev = await preverEmissao(contexto, incompleta, agora);
  assert.equal(prev.valida, false);
  assert.equal(prev.previewToken, null);
  assert.ok(prev.pendencias.some(p => p.campo === 'atendimentoRN'));
  contrato.regras.exigirAssinaturaDigital = true;
  assert.ok((await preverEmissao(contexto, selecao, agora)).pendencias.some(p => p.code === 'TISS_ASSINATURA_DIGITAL_NECESSARIA'));
  contrato.regras.exigirAssinaturaDigital = false;
  contrato.tarifas = [];
  assert.ok((await preverEmissao(contexto, selecao, agora)).pendencias.some(p => p.code === 'TISS_TARIFA_INDISPONIVEL'));
  autorizacao.eventos.push({ ...autorizacao.eventos[1], tipo: 'faturamento' });
  const explicita = [{ ...selecao[0], sessoesIds: [id(11)] }];
  assert.ok((await preverEmissao(contexto, explicita, agora)).pendencias.some(p => p.code === 'TISS_SESSAO_JA_COBRADA'));
});

test('divisão respeita teto de 50, limite em bytes e formato ZIP com o XML entregue intacto', async t => {
  preparar(t);
  const { guias: [guia] } = await prepararGuias(contexto, selecao, agora);
  // A camada de agrupamento recebe guias já validadas e ordenadas.
  const horario = dataHoraEmissao(agora);
  const copiadas = Array.from({ length: 51 }, () => guia);
  assert.deepEqual(dividirLotes(copiadas, horario).map(lote => lote.metadados.quantidadeGuias), [50, 1]);
  const xmlUnico = dividirLotes([guia], horario)[0];
  const limitadas = [guia, guia].map(g => ({ ...g, perfil: { ...g.perfil, limiteArquivoBytes: xmlUnico.xml.length } }));
  assert.deepEqual(dividirLotes(limitadas, horario).map(lote => lote.metadados.quantidadeGuias), [1, 1]);
  const seriadas = [guia, { ...guia, seriado: !guia.seriado }];
  assert.deepEqual(dividirLotes(seriadas, horario).map(lote => lote.metadados.quantidadeGuias), [1, 1]);

  const zip = dividirLotes([{ ...guia, perfil: { ...guia.perfil, formatoRemessa: 'zip' } }], horario)[0];
  const inicioXml = 30 + zip.arquivo.readUInt16LE(26) + zip.arquivo.readUInt16LE(28);
  assert.equal(zip.arquivo.readUInt32LE(0), 0x04034b50);
  assert.deepEqual(zip.arquivo.subarray(inicioXml, inicioXml + zip.arquivo.readUInt32LE(18)), zip.xml);
  assert.throws(() => dividirLotes([{
    ...guia, perfil: { ...guia.perfil, limiteArquivoBytes: 1 }
  }], horario), { code: 'TISS_GUIA_EXCEDE_LIMITE_ARQUIVO' });
});

test('dados de equipe e técnica ficam por linha e a origem dos horários permanece explícita', async t => {
  preparar(t);
  const grupo = { ...selecao[0], dados: { ...dados, caraterAtendimento: '2' }, linhas: [id(11), id(12)].map(sessaoId => ({
    sessaoId, horaInicial: '08:30:00', horaFinal: '09:00:00', tecnicaUtilizada: '1',
    equipe: [{ profissionalId: id(4), codigoPrestador: '000007', cbo: '223605', grauPart: '12' }]
  })) };
  const { guias, pendencias } = await prepararGuias(contexto, [grupo], agora);
  assert.deepEqual(pendencias, []);
  const xml = dividirLotes(guias, dataHoraEmissao(agora))[0].xml.toString('latin1');
  assert.match(xml, /<ans:horaInicial>08:30:00<\/ans:horaInicial>/);
  assert.match(xml, /<ans:tecnicaUtilizada>1<\/ans:tecnicaUtilizada>/);
  assert.match(xml, /<ans:equipeSadt>/);
  const invalido = { ...grupo, linhas: [{ ...grupo.linhas[0], sessaoId: id(100) }] };
  assert.ok((await prepararGuias(contexto, [invalido], agora)).pendencias.some(p => p.code === 'TISS_LINHA_FORA_DA_SELECAO'));
});

test('token de previsão é vinculado à clínica, ao ator e à validade', t => {
  preparar(t);
  const digest = 'a'.repeat(64);
  const token = criarTokenPrevia(contexto, digest, agora);
  assert.equal(validarTokenPrevia(contexto, token, agora), digest);
  assert.throws(() => validarTokenPrevia({ ...contexto, usuarioId: id(9) }, token, agora), { code: 'TISS_PREVIA_INVALIDA' });
  assert.throws(() => validarTokenPrevia(contexto, token, new Date(agora.getTime() + 900_001)), { code: 'TISS_PREVIA_EXPIRADA' });
});

function persistenciaEmissao(t, autorizacao) {
  const emissoes = [];
  const estado = { falhar: false, contador: 0, transacoes: 0 };
  let fila = Promise.resolve();
  t.mock.method(EmissaoTiss, 'listIndexes', async () => EmissaoTiss.schema.indexes().map(([key, spec]) => ({ key, ...spec })));
  t.mock.method(EmissaoTiss, 'findOne', filtro => consulta(() => emissoes.find(doc =>
    doc.clinicaId === filtro.clinicaId && (filtro._id ? String(doc._id) === filtro._id : doc.requestId === filtro.requestId))));
  t.mock.method(EmissaoTiss, 'create', async ([doc], { session }) => {
    if (estado.falhar) throw new Error('falha sintética de armazenamento');
    session.ops.push(() => emissoes.push(doc));
    return [doc];
  });
  t.mock.method(SequenciaEmissaoTiss, 'findOneAndUpdate', (_filtro, op, opcoes) => consulta(() => {
    assert.equal(opcoes.returnDocument, 'after');
    assert.equal(Object.hasOwn(opcoes, 'new'), false);
    estado.contador += op.$inc.valor;
    return { valor: estado.contador };
  }));
  t.mock.method(GuardaEmissaoTiss, 'updateOne', async () => ({ matchedCount: 1 }));
  t.mock.method(AutorizacaoTiss, 'updateOne', async (filtro, op, { session }) => {
    if (filtro.clinicaId !== contexto.clinicaId || filtro.revisao !== autorizacao.revisao) return { modifiedCount: 0 };
    session.ops.push(() => {
      autorizacao.revisao += op.$inc.revisao;
      autorizacao.emissoes = [...(autorizacao.emissoes ?? []), ...op.$push.emissoes.$each];
    });
    return { modifiedCount: 1 };
  });
  t.mock.method(mongoose.connection, 'startSession', async () => {
    const sessaoMongo = {
      ops: [],
      withTransaction(fn) {
        const executar = fila.then(async () => {
          estado.transacoes += 1;
          const resposta = await fn(sessaoMongo);
          for (const aplicar of sessaoMongo.ops) aplicar();
          return resposta;
        });
        fila = executar.catch(() => {});
        return executar;
      },
      async endSession() {}
    };
    return sessaoMongo;
  });
  return { emissoes, estado };
}

const pacote = process.env.TISS_TEST_XSD_ZIP;
test('dez sessões da mesma autorização preservam cinco execuções por profissional na mesma guia', async t => {
  const { autorizacao } = preparar(t);
  autorizacao.procedimentos[0].quantidadeAutorizada = 10;
  const execucoes = new Map();
  const linhas = [];
  autorizacao.eventos = Array.from({ length: 10 }, (_, i) => {
    const origem = {
      execucaoId: id(100 + i), itemId: id(200 + i), agendamentoId: id(300 + i), executanteId: i < 5 ? id(4) : id(5),
      confirmadaPor: id(2), confirmadaEm: agora, horaInicial: '08:00:00', horaFinal: '08:30:00'
    };
    execucoes.set(origem.execucaoId, {
      _id: origem.execucaoId, ...origem, pacienteId: autorizacao.pacienteId, modalidade: 'convenio',
      credencialExecutante: { name: i < 5 ? 'Executante Alfa' : 'Executante Beta',
        numeroRegistroProfissional: i < 5 ? '10000' : '20000' },
      dataRealizacao: '2026-10-17', itens: [{ ...origem, _id: origem.itemId, codigoTuss }]
    });
    const sessaoId = id(400 + i);
    linhas.push({ sessaoId, equipe: [{ profissionalId: origem.executanteId, codigoPrestador: '000007', grauPart: '12' }] });
    return { tipo: 'realizacao', sessaoId, codigoTuss, dataRealizacao: '2026-10-17', referencia: 'sim:' + i,
      origemAssistencial: origem, auditoria: { atorId: id(2), registradoEm: agora } };
  });
  t.mock.method(ExecucaoAssistencial, 'findOne', filtro => consulta(() => execucoes.get(filtro._id)));
  User.findOne.mock.mockImplementation(() => consulta(() => ({
    name: 'Nome após revisão cadastral', cboTiss: '223605', conselhoProfissional: 'CREFITO',
    conselhoUf: 'PE', numeroRegistroProfissional: '30000'
  })));
  const incompleto = await prepararGuias(contexto, selecao, agora);
  assert.equal(incompleto.pendencias.filter(item => item.code === 'TISS_EXECUTANTE_NA_EQUIPE').length, 10);
  const plano = await prepararGuias(contexto, [{ ...selecao[0], linhas }], agora);
  assert.deepEqual(plano.pendencias, []);
  assert.equal(plano.guias.length, 1);
  assert.equal(plano.guias[0].itens.length, 10);
  const [lote] = dividirLotes(plano.guias, dataHoraEmissao(agora), 1);
  const xml = lote.xml.toString('latin1');
  for (const nome of ['Executante Alfa', 'Executante Beta']) assert.equal(xml.split(`<ans:nomeProf>${nome}</ans:nomeProf>`).length - 1, 5);
  for (const registro of ['10000', '20000']) assert.equal(xml.split(`<ans:numeroConselhoProfissional>${registro}</ans:numeroConselhoProfissional>`).length - 1, 5);
  if (pacote) {
    const pasta = await mkdtemp(join(tmpdir(), 'med1-tiss-xsd-executantes-'));
    t.after(() => rm(pasta, { recursive: true, force: true }));
    const esquema = join(pasta, 'schema');
    execFileSync('python3', [join(__dirname, '../scripts/preparar-xsd-tiss.py'), pacote, esquema]);
    await validarXmls('04.03.00', [lote.xml], esquema);
  }
});

test('execução da agenda entra no XML somente com a comprovação exigida e sem consultar evolução', async t => {
  const { autorizacao, contrato } = preparar(t);
  contrato.regras.exigirComprovacao = true;
  const [realizacao, comprovacao] = autorizacao.eventos;
  autorizacao.eventos = [realizacao];
  const origem = {
    execucaoId: id(35), itemId: id(36), agendamentoId: id(37), executanteId: id(4), confirmadaPor: id(2),
    confirmadaEm: agora, horaInicial: '08:40:00', horaFinal: '09:10:00'
  };
  realizacao.origemAssistencial = origem;
  const execucao = {
    _id: origem.execucaoId, agendamentoId: origem.agendamentoId, pacienteId: autorizacao.pacienteId,
    executanteId: origem.executanteId, confirmadaPor: origem.confirmadaPor, confirmadaEm: agora, modalidade: 'convenio',
    dataRealizacao: realizacao.dataRealizacao, itens: [{ _id: origem.itemId, codigoTuss, horaInicial: origem.horaInicial, horaFinal: origem.horaFinal }]
  };
  executarLeitura(t, ExecucaoAssistencial, execucao);
  const consultarEvolucao = t.mock.method(Evolution, 'findOne', () => assert.fail('Execução da agenda não depende de evolução'));
  const conferir = () => prepararGuias(contexto, selecao, agora);
  assert.equal((await conferir()).pendencias[0].code, 'TISS_COMPROVACAO_NECESSARIA');
  autorizacao.eventos.push(comprovacao);
  const plano = await conferir();
  assert.deepEqual(plano.pendencias, []);
  assert.equal(plano.guias[0].itens[0].origem.execucaoId, origem.execucaoId);
  assert.equal(consultarEvolucao.mock.callCount(), 0);
  const [lote] = dividirLotes(plano.guias, dataHoraEmissao(agora), 1);
  assert.match(lote.xml.toString('latin1'), /<ans:horaInicial>08:40:00<\/ans:horaInicial><ans:horaFinal>09:10:00<\/ans:horaFinal>/);
  if (pacote) {
    const pasta = await mkdtemp(join(tmpdir(), 'med1-tiss-xsd-agenda-'));
    t.after(() => rm(pasta, { recursive: true, force: true }));
    process.env.TISS_XSD_DIR = join(pasta, 'schema');
    t.after(() => { delete process.env.TISS_XSD_DIR; });
    execFileSync('python3', [join(__dirname, '../scripts/preparar-xsd-tiss.py'), pacote, process.env.TISS_XSD_DIR]);
    await validarXmls('04.03.00', [lote.xml]);
  }
  execucao.estorno = { em: agora };
  assert.equal((await conferir()).pendencias[0].code, 'TISS_EXECUCAO_ORIGEM_INATIVA');
});

test('SP/SADT usa o solicitante externo preservado e separa o contratado executante', {
  skip: !pacote ? 'Informe TISS_TEST_XSD_ZIP com o pacote ANS de Comunicação 202511.' : false
}, async t => {
  const { autorizacao } = preparar(t);
  const pasta = await mkdtemp(join(tmpdir(), 'med1-tiss-solicitante-'));
  t.after(() => rm(pasta, { recursive: true, force: true }));
  process.env.TISS_XSD_DIR = join(pasta, 'schema');
  t.after(() => { delete process.env.TISS_XSD_DIR; });
  execFileSync('python3', [join(__dirname, '../scripts/preparar-xsd-tiss.py'), pacote, process.env.TISS_XSD_DIR]);
  autorizacao.solicitanteExternoId = id(40);
  delete autorizacao.solicitanteId;
  autorizacao.solicitante = { nome: 'Solicitante preservado' };
  autorizacao.contratadoSolicitante = { nome: 'Contratado solicitante', codigoNaoInformado: true };
  const cadastro = { dados: { nome: 'Solicitante atual', conselho: 'CRM', registro: '0042' } };
  executarLeitura(t, SolicitanteExternoTiss, cadastro);

  let plano = await prepararGuias(contexto, selecao, agora);
  assert.ok(plano.pendencias.some(p => p.campo === 'ufSolicitante'));
  assert.ok(plano.pendencias.some(p => p.campo === 'cboSolicitante'));
  assert.equal(plano.guias.length, 0);
  cadastro.dados.uf = 'PE';
  autorizacao.motivoCboDesconhecido = 'CBO indisponível no documento e não obtido no contato.';
  plano = await prepararGuias(contexto, selecao, agora);
  assert.deepEqual(plano.pendencias, []);
  const [lote] = dividirLotes(plano.guias, dataHoraEmissao(agora), 1);
  const xml = lote.xml.toString('latin1');
  assert.match(xml, /<ans:nomeProfissional>Solicitante preservado<\/ans:nomeProfissional>/);
  assert.match(xml, /<ans:contratadoSolicitante><ans:codigoPrestadorNaOperadora>99999999999999</);
  assert.match(xml, /<ans:contratadoExecutante><ans:codigoPrestadorNaOperadora>000007</);
  assert.match(xml, /<ans:CBOS>999999<\/ans:CBOS>/);
  await validarXmls('04.03.00', [lote.xml]);
  cadastro.dados.cbo = '225125';
  const atualizado = await prepararGuias(contexto, selecao, agora);
  assert.equal(atualizado.guias[0].solicitante.cbo, '225125');
  assert.equal(plano.guias[0].solicitante.cbo, '999999');
});

test('fechamento atômico preserva XML e snapshot, recupera idempotência e rejeita duplicidade', {
  skip: !pacote ? 'Informe TISS_TEST_XSD_ZIP com o pacote ANS de Comunicação 202511.' : false
}, async t => {
  const { autorizacao, contrato } = preparar(t);
  const { estado, emissoes } = persistenciaEmissao(t, autorizacao);
  const origem = { evolucaoId: id(35), itemId: id(36), executanteId: id(4), assinadaEm: new Date('2026-10-17T15:00:00Z') };
  autorizacao.eventos[0].origemAssistencial = origem;
  executarLeitura(t, ExecucaoAssistencial, {
    _id: origem.evolucaoId, pacienteId: autorizacao.pacienteId, executanteId: origem.executanteId,
    modalidade: 'convenio', dataRealizacao: '2026-10-17', assinadaEm: origem.assinadaEm,
    itens: [{ _id: origem.itemId, codigoTuss }]
  });
  executarLeitura(t, Evolution, { _id: origem.evolucaoId });
  let cancelamentoConcorrente = true;
  const protegerOrigem = t.mock.method(Evolution, 'updateOne', async () => ({ matchedCount: cancelamentoConcorrente ? 0 : 1 }));
  const pasta = await mkdtemp(join(tmpdir(), 'med1-tiss-emissao-'));
  t.after(() => rm(pasta, { recursive: true, force: true }));
  process.env.TISS_XSD_DIR = join(pasta, 'schema');
  t.after(() => { delete process.env.TISS_XSD_DIR; });
  execFileSync('python3', [join(__dirname, '../scripts/preparar-xsd-tiss.py'), pacote, process.env.TISS_XSD_DIR]);

  const prev = await preverEmissao(contexto, selecao, agora);
  assert.equal(prev.valida, true);
  assert.equal(JSON.stringify(prev).includes('000012345'), false);
  const entrada = { selecao, previewToken: prev.previewToken, requestId: pedido(1) };
  contrato.tarifas[0].valorCentavos = 1251;
  await assert.rejects(fecharEmissao(contexto, entrada, agora), { code: 'TISS_PREVIA_DESATUALIZADA' });
  contrato.tarifas[0].valorCentavos = 1250;

  await assert.rejects(fecharEmissao(contexto, entrada, agora), { code: 'TISS_EXECUCAO_ORIGEM_INATIVA' });
  assert.equal(autorizacao.emissoes, undefined);
  assert.equal(emissoes.length, 0);
  const [filtroOrigem, marcaOrigem, opcoesOrigem] = protegerOrigem.mock.calls[0].arguments;
  assert.deepEqual(filtroOrigem.canceled, { $ne: true });
  assert.equal(String(filtroOrigem.clinicaId), contexto.clinicaId);
  assert.equal(opcoesOrigem.timestamps, false);
  assert.deepEqual(Object.keys(marcaOrigem.$set), ['tissEmissaoGuard']);
  cancelamentoConcorrente = false;

  estado.falhar = true;
  await assert.rejects(fecharEmissao(contexto, entrada, agora), /falha sintética de armazenamento/);
  assert.equal(autorizacao.emissoes, undefined);
  assert.equal(emissoes.length, 0);
  estado.falhar = false;
  const tentativas = await Promise.allSettled([
    fecharEmissao(contexto, entrada, agora), fecharEmissao(contexto, { ...entrada, requestId: pedido(2) }, agora)
  ]);
  const vencedora = tentativas.findIndex(item => item.status === 'fulfilled');
  const derrota = tentativas.find(item => item.status === 'rejected');
  assert.equal(tentativas.filter(item => item.status === 'fulfilled').length, 1);
  assert.ok(['TISS_PREVIA_DESATUALIZADA', 'TISS_SESSAO_JA_RESERVADA'].includes(derrota.reason.code));
  const emitida = tentativas[vencedora].value;
  assert.equal(emitida.criado, true);
  assert.equal(autorizacao.emissoes.length, 2);
  assert.equal(emissoes.length, 1);

  const listar = t.mock.method(EmissaoTiss, 'find', filtro => ({
    ...consulta(() => emissoes.filter(doc => String(doc.clinicaId) === filtro.clinicaId)),
    limit() { return this; }
  }));
  assert.equal((await listarEmissoes(contexto.clinicaId, { limite: 25 })).itens.length, 1);
  const outraClinica = id(99);
  assert.deepEqual(await listarEmissoes(outraClinica, { limite: 25 }), { itens: [], proximoCursor: null });
  assert.deepEqual(listar.mock.calls.at(-1).arguments[0], { clinicaId: outraClinica });

  const pedidoVencedor = { ...entrada, requestId: pedido(vencedora + 1) };
  EmissaoTiss.findOne.mock.mockImplementationOnce(() => consulta(() => null));
  const repetidaEmCorrida = await fecharEmissao(contexto, pedidoVencedor, agora);
  assert.equal(repetidaEmCorrida.criado, false);
  assert.deepEqual(repetidaEmCorrida.dados, emitida.dados);
  const repetidaAposExpirar = await fecharEmissao(contexto, pedidoVencedor, new Date(agora.getTime() + 1_000_000));
  assert.equal(repetidaAposExpirar.criado, false);
  await assert.rejects(fecharEmissao(contexto, { ...pedidoVencedor, selecao: [{ ...selecao[0], dados: {} }] }, agora), {
    code: 'TISS_SOLICITACAO_DIVERGENTE'
  });

  const { id: emissaoId, lotes: [lote] } = emitida.dados;
  const arquivada = abrirArquivo(emissoes[0]).lotes[0];
  const primeira = await baixarLote(contexto.clinicaId, emissaoId, lote.numero);
  assert.deepEqual(primeira.bytes, Buffer.from(arquivada.xml, 'base64'));
  assert.equal(sha256(primeira.bytes), lote.sha256);
  assert.equal(arquivada.guias[0].totalCentavos, 2500);
  contrato.tarifas[0].valorCentavos = 700;
  assert.deepEqual((await baixarLote(contexto.clinicaId, emissaoId, lote.numero)).bytes, primeira.bytes);
  await assert.rejects(baixarLote(id(30), emissaoId, lote.numero), { code: 'TISS_LOTE_NAO_ENCONTRADO' });
  assert.throws(() => abrirArquivo({ ...emissoes[0], clinicaId: id(30) }), { code: 'TISS_ARQUIVO_INDISPONIVEL' });
});

test('revisões de configuração gravam a guarda transacional mesmo sem a chave local de exportação', async t => {
  const { autorizacao } = preparar(t);
  delete process.env.TISS_ARQUIVO_KEY;
  persistenciaEmissao(t, autorizacao);
  const gravar = t.mock.method(ContratoTissVersao, 'create', async (docs, opcoes) => {
    assert.ok(opcoes.session);
    return docs;
  });
  const dadosRevisao = { clinicaId: contexto.clinicaId, codigo: 'SIM-C', versao: 2 };
  assert.deepEqual(await gravarRevisaoParaEmissao(ContratoTissVersao, dadosRevisao), dadosRevisao);
  const [filtro, _op, opcoes] = GuardaEmissaoTiss.updateOne.mock.calls[0].arguments;
  assert.equal(filtro._id, contexto.clinicaId);
  assert.equal(opcoes.session, gravar.mock.calls[0].arguments[1].session);
});

test('transação de revisão preserva E11000 e repete conflito de escrita transitório', async t => {
  const { contrato } = preparar(t);
  const cliente = new mongoose.mongo.MongoClient('mongodb://127.0.0.1:1/med1_tiss_fixture');
  t.after(() => cliente.close());
  const sessoes = [];
  t.mock.method(mongoose.connection, 'startSession', async () => {
    const sessao = cliente.startSession();
    sessoes.push(sessao);
    return sessao;
  });
  const tocar = t.mock.method(GuardaEmissaoTiss, 'updateOne', async () => ({ matchedCount: 1 }));
  // Exercita Mongoose e a sessão do driver sem abrir conexão. Só a escrita no servidor é simulada.
  const inserir = t.mock.method(ContratoTissVersao.collection, 'insertOne', async () => {
    throw new mongoose.mongo.MongoServerError({ code: 11000, errmsg: 'Chave duplicada sintética' });
  });
  const revisao = { ...contrato, clinicaId: contexto.clinicaId, versao: 2 };
  await assert.rejects(gravarRevisaoParaEmissao(ContratoTissVersao, revisao), { name: 'MongoServerError', code: 11000 });
  assert.equal(inserir.mock.callCount(), 1);

  inserir.mock.mockImplementationOnce(async () => {
    throw new mongoose.mongo.MongoServerError({
      code: 112, errmsg: 'Conflito de escrita sintético', errorLabels: ['TransientTransactionError']
    });
  });
  inserir.mock.mockImplementation(async () => ({ acknowledged: true }));
  assert.equal((await gravarRevisaoParaEmissao(ContratoTissVersao, revisao)).versao, 2);
  assert.equal(inserir.mock.callCount(), 3);
  assert.equal(tocar.mock.callCount(), 3);
  assert.deepEqual(sessoes.map(sessao => sessao.hasEnded), [true, true]);
});

test('revisões de configuração só dispensam a transação em standalone confirmado pelo MongoDB', async t => {
  t.mock.method(mongoose.connection, 'startSession', async () => ({
    async withTransaction() {
      throw Object.assign(new Error('Transação indisponível'), { code: 20 });
    },
    async endSession() {}
  }));
  let topologia = { isWritablePrimary: true, setName: 'med1-test' };
  const conexao = mongoose.connection;
  const dbAnterior = Object.getOwnPropertyDescriptor(conexao, 'db');
  Object.defineProperty(conexao, 'db', { configurable: true, value: {
    admin: () => ({ command: async () => topologia })
  } });
  t.after(() => {
    if (dbAnterior) Object.defineProperty(conexao, 'db', dbAnterior);
    else delete conexao.db;
  });
  const modelo = { create: async dados => dados };
  const gravar = t.mock.method(modelo, 'create');
  const dados = { clinicaId: contexto.clinicaId, codigo: 'SIM-C', versao: 2 };
  await assert.rejects(gravarRevisaoParaEmissao(modelo, dados), { code: 'TISS_TRANSACAO_INDISPONIVEL' });
  topologia = { isWritablePrimary: true, msg: 'isdbgrid' };
  await assert.rejects(gravarRevisaoParaEmissao(modelo, dados), { code: 'TISS_TRANSACAO_INDISPONIVEL' });
  assert.equal(gravar.mock.callCount(), 0);
  topologia = { isWritablePrimary: true };
  assert.equal(await gravarRevisaoParaEmissao(modelo, dados), dados);
  assert.equal(gravar.mock.callCount(), 1);
});

test('registro manual de cobrança cede à reserva de emissão já confirmada', async t => {
  const { autorizacao } = preparar(t);
  autorizacao.emissoes = [{ sessaoId: id(11), emissaoId: id(50), numeroGuia: '00000000000000000001' }];
  persistenciaEmissao(t, autorizacao);
  t.mock.method(AutorizacaoTiss, 'listIndexes', async () => AutorizacaoTiss.schema.indexes().map(([key, spec]) => ({ key, ...spec })));
  AutorizacaoTiss.findOne.mock.mockImplementation(filtro => consulta(() => filtro.chavesUnicas ? null : autorizacao));
  await assert.rejects(registrarSessao(contexto, id(7), 'faturamento', {
    sessaoId: id(11), referencia: 'sim:externo', requestId: pedido(8)
  }), { code: 'TISS_SESSAO_EMITIDA' });
  assert.equal(GuardaEmissaoTiss.updateOne.mock.callCount(), 1);
});
