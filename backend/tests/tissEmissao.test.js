const test = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararXsd } = require('./fixtures/xsdTiss.cjs');
const mongoose = require('mongoose');
const Patient = require('../src/modules/patients/patient.model.js');
const Clinica = require('../src/modules/clinics/clinic.model.js');
const Convenio = require('../src/modules/convenios/convenio.model.js');
const User = require('../src/modules/users/user.model.js');
const Evolution = require('../src/modules/patients/evolution.model.js');
const { ExecucaoAssistencial } = require('../src/modules/patients/execucao.model.js');
const { SolicitanteExternoTiss } = require('../src/modules/tiss/tiss.solicitantes.js');
const { validarXmls } = require('../src/modules/tiss/tiss.xsd.js');
const { AutorizacaoTiss } = require('../src/modules/tiss/tiss.autorizacao.model.js');
const {
  CoberturaPacienteTiss, ContratoTissVersao, OperadoraTiss, EntidadeFaturadoraTiss, UnidadeExecutanteTiss,
  CatalogoTussTiss, TermoTussTiss, ConvenioOperadora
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
  const cobertura = { codigo: 'SIM-COB', codigoContrato: 'SIM-C', versao: 1,
    carteira: '000012345', vigencia: { inicio: '2026-10-01', fim: null } };
  executarLeitura(t, CoberturaPacienteTiss, cobertura);
  const clinica = {};
  t.mock.method(Clinica, 'findOne', filtro => consulta(() => filtro._id === contexto.clinicaId ? clinica : null));
  executarLeitura(t, ContratoTissVersao, contrato);
  executarLeitura(t, OperadoraTiss, { registroAns: '001234' });
  executarLeitura(t, EntidadeFaturadoraTiss, { _id: id(6), nome: 'Clínica A & B' });
  executarLeitura(t, UnidadeExecutanteTiss, { _id: id(8), cnes: '0000001' });
  executarLeitura(t, CatalogoTussTiss, { sha256: 'a'.repeat(64) });
  executarLeitura(t, TermoTussTiss, { termo: 'Sessão sintética' });
  return { autorizacao, contrato, cobertura, clinica };
}

test('modelos completam campos por vigência e escopo, preservando complementos da guia', async t => {
  const { clinica, contrato, cobertura } = preparar(t);
  cobertura.convenioId = id(40);
  executarLeitura(t, Convenio, { _id: cobertura.convenioId });
  executarLeitura(t, ConvenioOperadora, { operadoraId: id(5), modeloFaturamento: { regimeAtendimento: '02', seriado: true } });
  OperadoraTiss.findOne.mock.mockImplementation(() => consulta(() => ({ _id: id(5), registroAns: '001234' })));
  clinica.tissModeloFaturamento = { tipoAtendimento: '03', regimeAtendimento: '03', caraterAtendimento: '1',
    atendimentoRN: 'S', indicacaoAcidente: '0', viaAcesso: '1', cboSolicitante: '999999' };
  contrato.regras.modeloFaturamento = { regimeAtendimento: '01' };
  const { tipoAtendimento, caraterAtendimento, regimeAtendimento, seriado, ...individuais } = dados;
  const selecaoComModelo = [{ ...selecao[0], dados: { ...individuais, seriado: false } }];
  const plano = await prepararGuias(contexto, selecaoComModelo, agora);
  assert.deepEqual(plano.pendencias, []);
  const [guia] = plano.guias;
  assert.equal(guia.seriado, false);
  assert.equal(guia.contexto.atendimentoRN, 'N');
  assert.equal(guia.contexto.indicacaoAcidente, '9');
  assert.equal(guia.contexto.dataSolicitacao, dados.dataSolicitacao);
  assert.equal(guia.itens[0].viaAcesso, undefined);
  assert.equal(guia.solicitante.cbo, '223605');
  assert.deepEqual(guia.camposDoModelo, {
    regimeAtendimento: { valor: '01', origem: 'contrato' },
    tipoAtendimento: { valor: '03', origem: 'global' },
    caraterAtendimento: { valor: '1', origem: 'global' }
  });
  delete contrato.regras.modeloFaturamento;
  const porConvenio = await prepararGuias(contexto, selecaoComModelo, agora);
  assert.equal(porConvenio.guias[0].contexto.regimeAtendimento, '02');
  assert.equal(porConvenio.modelosAplicados[0].campos.regimeAtendimento.origem, 'convenio');
  const cirurgia = await prepararGuias(contexto, [{ ...selecaoComModelo[0],
    dados: { ...selecaoComModelo[0].dados, tipoAtendimento: '02' } }], agora);
  assert.ok(cirurgia.pendencias.some(item => item.code === 'TISS_DADOS_CIRURGICOS_NECESSARIOS'));
});

test('modelo global completa os quatro seletores sem separar séries e respeita decisões individuais', async t => {
  const { clinica, contrato, autorizacao } = preparar(t);
  const global = { tipoAtendimento: '03', caraterAtendimento: '1', regimeAtendimento: '01', seriado: true };
  clinica.tissModeloFaturamento = global;
  contrato.regras.separarSeriados = false;
  contrato.regras.modeloFaturamento = { tipoAtendimento: '', regimeAtendimento: null, solicitanteDoContrato: true };
  const entrada = { atendimentoRN: 'N', indicacaoAcidente: '9', dataSolicitacao: dados.dataSolicitacao,
    indicacaoClinica: dados.indicacaoClinica, cboSolicitante: dados.cboSolicitante };
  const conferir = ajustes => prepararGuias(contexto, [{ autorizacaoId: id(7), dados: { ...entrada, ...ajustes } }], agora);
  const plano = await conferir({});
  assert.deepEqual(plano.pendencias, []);
  for (const [campo, valor] of Object.entries(global)) {
    assert.equal(plano.guias[0].contexto[campo], valor);
    assert.deepEqual(plano.modelosAplicados[0].campos[campo], { valor, origem: 'global' });
  }
  assert.equal(plano.guias[0].solicitante.codigoPrestador, contrato.codigoPrestador);
  autorizacao.contratadoSolicitante = { codigo: 'OUTRO', nome: 'Prestador sintético' };
  const ajustado = await conferir({ seriado: false, regimeAtendimento: '02' });
  assert.equal(ajustado.guias[0].seriado, false);
  assert.equal(ajustado.guias[0].contexto.regimeAtendimento, '02');
  assert.equal(ajustado.guias[0].solicitante.codigoPrestador, 'OUTRO');
});

test('prévia prioriza o CBO real do solicitante interno sobre um complemento avulso', async t => {
  const { autorizacao } = preparar(t);
  User.findOne.mock.mockImplementation(() => consulta(() => ({
    name: 'Profissional sintética', conselhoProfissional: 'CREFITO', conselhoUf: 'PE',
    numeroRegistroProfissional: '00001', cboTiss: '223605'
  })));
  autorizacao.solicitante = { nome: 'Nome preservado', cbo: '000000' };
  const plano = await prepararGuias(contexto, [{ ...selecao[0], dados: { ...dados, cboSolicitante: '225125' } }], agora);
  assert.equal(plano.guias[0].solicitante.cbo, '223605');
  assert.equal(plano.guias[0].solicitante.origemCbo, 'cadastro_interno');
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

test('validade da senha documentada prevalece sobre o complemento e bloqueia sessão posterior', async t => {
  const { autorizacao } = preparar(t);
  autorizacao.solicitacaoOriginal = { validadeSenha: '2026-10-16' };
  const previa = await preverEmissao(contexto, [{ ...selecao[0], dados: { ...dados, validadeSenha: '2026-11-25' } }], agora);
  assert.equal(previa.valida, false);
  assert.equal(previa.previewToken, null);
  assert.equal(previa.pendencias.filter(item => item.code === 'TISS_SENHA_FORA_DA_VALIDADE').length, 2);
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

test('prévia localiza a autorização e distingue limite de remessa de erro XSD', async t => {
  const { contrato } = preparar(t);
  contrato.regras.limiteArquivoBytes = 50;
  for (const formato of ['xml', 'zip']) {
    contrato.formatoRemessa = formato;
    const previa = await preverEmissao(contexto, selecao, agora);
    assert.equal(previa.valida, false);
    assert.equal(previa.previewToken, null);
    const [erro] = previa.pendencias;
    assert.equal(erro.code, 'TISS_GUIA_EXCEDE_LIMITE_ARQUIVO');
    assert.equal(erro.campo, 'limiteArquivoBytes');
    assert.equal(erro.autorizacaoId, selecao[0].autorizacaoId);
    assert.equal(erro.codigoContrato, contrato.codigo);
    assert.equal(erro.formato, formato);
    assert.equal(erro.limiteBytes, 50);
    assert.ok(erro.arquivoBytes > erro.limiteBytes);
  }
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

test('dez sessões da mesma autorização preservam cinco execuções por profissional na mesma guia', async t => {
  const { autorizacao, clinica, contrato, cobertura } = preparar(t);
  cobertura.convenioId = id(40);
  executarLeitura(t, Convenio, { _id: cobertura.convenioId });
  const vinculo = { operadoraId: id(5), credenciamentosExecutantes: [] };
  executarLeitura(t, ConvenioOperadora, vinculo);
  OperadoraTiss.findOne.mock.mockImplementation(() => consulta(() => ({ _id: id(5), registroAns: '001234' })));
  clinica.tissModeloFaturamento = { regimeAtendimento: '01' };
  autorizacao.procedimentos[0].quantidadeAutorizada = 10;
  autorizacao.solicitanteId = id(9);
  autorizacao.solicitante = { nome: 'Solicitante interno', cbo: '000000' };
  let corrigido = false;
  const execucoes = new Map();
  autorizacao.eventos = Array.from({ length: 10 }, (_, i) => {
    const origem = {
      execucaoId: id(100 + i), itemId: id(200 + i), agendamentoId: id(300 + i), executanteId: i < 5 ? id(4) : id(5),
      confirmadaPor: id(2), confirmadaEm: agora, horaInicial: (19 - i) + ':00:00', horaFinal: (19 - i) + ':30:00'
    };
    execucoes.set(origem.execucaoId, {
      _id: origem.execucaoId, ...origem, pacienteId: autorizacao.pacienteId, modalidade: 'convenio',
      credencialExecutante: { cboTiss: '000000', name: i < 5 ? 'Executante Alfa' : 'Executante Beta',
        numeroRegistroProfissional: i < 5 ? '10000' : '20000' },
      dataRealizacao: '2026-10-17', itens: [{ ...origem, _id: origem.itemId, codigoTuss }]
    });
    const sessaoId = id(400 + i);
    return { tipo: 'realizacao', sessaoId, codigoTuss, dataRealizacao: '2026-10-17', referencia: 'sim:' + i,
      origemAssistencial: origem, auditoria: { atorId: id(2), registradoEm: agora } };
  });
  t.mock.method(ExecucaoAssistencial, 'findOne', filtro => consulta(() => execucoes.get(filtro._id)));
  User.findOne.mock.mockImplementation(filtro => consulta(() => {
    assert.equal(filtro.clinicaId, contexto.clinicaId);
    if (String(filtro._id) === id(9)) return {
      name: 'Solicitante interno', cboTiss: '225125', conselhoProfissional: 'CRM',
      conselhoUf: 'PE', numeroRegistroProfissional: '30000'
    };
    return { name: 'Nome após revisão cadastral', cboTiss: String(filtro._id) === id(5) && !corrigido ? '000000' : '223605',
      conselhoProfissional: 'CREFITO', conselhoUf: 'PE', numeroRegistroProfissional: '30000' };
  }));
  const ambulatorial = await prepararGuias(contexto, selecao, agora);
  assert.deepEqual(ambulatorial.pendencias, []);
  assert.equal(ambulatorial.guias[0].itens.filter(item => item.origem.executanteId === id(4)).length, 5);
  assert.equal(ambulatorial.guias[0].itens.filter(item => item.origem.executanteId === id(5)).length, 5);
  assert.deepEqual(ambulatorial.guias[0].itens.map(item => item.horaInicial),
    Array.from({ length: 10 }, (_, i) => (10 + i) + ':00:00'));
  assert.equal(ambulatorial.credenciaisDasSessoes.filter(item => item.executante.semIdentificacaoNaTarifa).length, 10);
  const [semHonorarios] = dividirLotes(ambulatorial.guias, dataHoraEmissao(agora), 1);
  assert.doesNotMatch(semHonorarios.xml.toString('latin1'), /<ans:equipeSadt>/);
  assert.doesNotMatch(semHonorarios.xml.toString('latin1'), /<ans:(viaAcesso|tecnicaUtilizada)>/);
  contrato.tarifas[0].honorarios = 'equipe';
  const incompleto = await prepararGuias(contexto, selecao, agora);
  assert.equal(incompleto.pendencias.filter(item => item.code === 'TISS_CREDENCIAMENTO_EXECUTANTE_NECESSARIO').length, 2);
  assert.equal(incompleto.pendencias.filter(item => item.code === 'TISS_GRAU_PARTICIPACAO_NECESSARIO').length, 2);
  assert.ok(incompleto.pendencias.every(item => !item.sessaoId));
  assert.deepEqual(incompleto.pendencias.filter(p => p.code === 'TISS_CBO_EXECUTANTE_INCOMPATIVEL').map(p => p.profissionalId), [id(5)]);
  corrigido = true;
  vinculo.credenciamentosExecutantes.push({ profissionalId: id(4), codigoPrestador: '004040' },
    { profissionalId: id(5), codigoPrestador: '002020' });
  contrato.regras.credenciamentosExecutantes = [
    { profissionalId: id(4), codigoPrestador: '001010' },
    { profissionalId: id(4), codigoTuss, grauPart: '12' }, { profissionalId: id(5), codigoTuss, grauPart: '11' }
  ];
  const dadosSemRegime = { ...dados };
  delete dadosSemRegime.regimeAtendimento;
  const plano = await prepararGuias(contexto, [{ ...selecao[0], dados: dadosSemRegime }], agora);
  assert.deepEqual(plano.pendencias, []);
  assert.equal(plano.guias.length, 1);
  assert.equal(plano.guias[0].itens.length, 10);
  const [lote] = dividirLotes(plano.guias, dataHoraEmissao(agora), 1);
  const xml = lote.xml.toString('latin1');
  assert.match(xml, /<ans:regimeAtendimento>01<\/ans:regimeAtendimento>/);
  for (const nome of ['Executante Alfa', 'Executante Beta']) assert.equal(xml.split(`<ans:nomeProf>${nome}</ans:nomeProf>`).length - 1, 5);
  for (const registro of ['10000', '20000']) assert.equal(xml.split(`<ans:numeroConselhoProfissional>${registro}</ans:numeroConselhoProfissional>`).length - 1, 5);
  for (const codigo of ['001010', '002020']) assert.equal(xml.split(`<ans:codigoPrestadorNaOperadora>${codigo}</ans:codigoPrestadorNaOperadora>`).length - 1, 5);
  for (const grau of ['12', '11']) assert.equal(xml.split(`<ans:grauPart>${grau}</ans:grauPart>`).length - 1, 5);
  vinculo.modeloFaturamento = { identificacaoExecutante: 'cpf' };
  const semCpf = await prepararGuias(contexto, selecao, agora);
  assert.equal(semCpf.pendencias.filter(p => p.code === 'TISS_CPF_EXECUTANTE_NECESSARIO').length, 2);
  assert.ok(semCpf.pendencias.every(p => p.convenioId === cobertura.convenioId));
  vinculo.credenciamentosExecutantes[0].cpf = '52998224725';
  vinculo.credenciamentosExecutantes[1].cpf = '11144477735';
  Object.assign(clinica.tissModeloFaturamento, { tipoAtendimento: '03', caraterAtendimento: '1', seriado: true });
  autorizacao.contratadoSolicitante = { proprio: true };
  autorizacao.solicitacaoOriginal = {
    guiaPrincipal: '12345', tipoIdent: '03', dataSolicitacao: '2026-09-30',
    atendimentoRN: 'N', indicacaoAcidente: '9', indicacaoClinica: 'Terapia sintética'
  };
  delete vinculo.credenciamentosExecutantes[1].codigoPrestador;
  const porCpf = await prepararGuias(contexto, [{ autorizacaoId: id(7) }], agora);
  assert.deepEqual(porCpf.pendencias, []);
  assert.equal(porCpf.guias[0].solicitante.codigoPrestador, contrato.codigoPrestador);
  assert.equal(porCpf.guias[0].solicitante.nomeContratado, 'Clínica A & B');
  assert.equal(porCpf.guias[0].solicitante.cbo, '225125');
  assert.equal(porCpf.guias[0].solicitante.nome, 'Solicitante interno');
  assert.equal(autorizacao.solicitante.cbo, '000000');
  assert.ok([...execucoes.values()].every(item => item.credencialExecutante.cboTiss === '000000'));
  assert.doesNotMatch(JSON.stringify(porCpf.credenciaisDasSessoes), /52998224725|11144477735/);
  assert.equal(porCpf.guias[0].camposDoModelo.identificacaoExecutante.origem, 'convenio');
  const [loteCpf] = dividirLotes(porCpf.guias, dataHoraEmissao(agora), 1);
  const conteudo = loteCpf.xml.toString('latin1');
  assert.match(conteudo, /<ans:guiaPrincipal>12345</);
  assert.match(conteudo, /<ans:tipoIdent>03</);
  assert.deepEqual([...conteudo.matchAll(/<ans:cpfContratado>([0-9]+)</g)].map(m => m[1]),
    [...Array(5).fill('11144477735'), ...Array(5).fill('52998224725')]);
  contrato.regras.modeloFaturamento = { identificacaoExecutante: 'codigo' };
  const semCodigo = await prepararGuias(contexto, selecao, agora);
  assert.deepEqual(semCodigo.pendencias.filter(p => p.code === 'TISS_CREDENCIAMENTO_EXECUTANTE_NECESSARIO')
    .map(p => p.profissionalId), [id(5)]);
  vinculo.credenciamentosExecutantes[1].codigoPrestador = '002020';
  contrato.tarifas[0].honorarios = 'individual';
  contrato.tarifas[0].grauPart = '12';
  contrato.regras.credenciamentosExecutantes.splice(1, 1);
  const comGrau = await prepararGuias(contexto, selecao, agora);
  assert.deepEqual(comGrau.pendencias, []);
  assert.deepEqual(comGrau.guias[0].itens.map(item => item.equipe[0].grauPart),
    [...Array(5).fill('11'), ...Array(5).fill('12')]);
  contrato.regras.credenciamentosExecutantes.splice(1);
  delete contrato.tarifas[0].grauPart;
  const semGrau = await prepararGuias(contexto, selecao, agora);
  assert.equal(semGrau.pendencias.filter(p => p.code === 'TISS_GRAU_PARTICIPACAO_NECESSARIO').length, 2);
  contrato.tarifas[0].honorarios = 'identificacao';
  const individual = await prepararGuias(contexto, selecao, agora);
  assert.deepEqual(individual.pendencias, []);
  const [comIdentificacao] = dividirLotes(individual.guias, dataHoraEmissao(agora), 1);
  assert.equal(comIdentificacao.xml.toString('latin1').split('<ans:equipeSadt>').length - 1, 10);
  assert.doesNotMatch(comIdentificacao.xml.toString('latin1'), /<ans:(grauPart|cpfContratado)>/);
  const [lotePadrao] = dividirLotes(comGrau.guias, dataHoraEmissao(agora), 1);
  const documentos = [semHonorarios.xml, lote.xml, loteCpf.xml, comIdentificacao.xml, lotePadrao.xml];
  if (disponivel) await validarXmls('04.03.00', documentos, await prepararXsd(t));
});

test('execução da agenda entra no XML somente com a comprovação exigida e sem consultar evolução', async t => {
  const { autorizacao, contrato } = preparar(t);
  contrato.regras.exigirComprovacao = true;
  contrato.tarifas[0].honorarios = 'identificacao';
  contrato.regras.credenciamentosExecutantes = [{ profissionalId: id(4), codigoPrestador: '000099' }];
  const [realizacao, comprovacao] = autorizacao.eventos;
  autorizacao.eventos = [realizacao];
  const origem = {
    execucaoId: id(35), itemId: id(36), agendamentoId: id(37), executanteId: id(4), confirmadaPor: id(2),
    confirmadaEm: agora, horaInicial: '08:40:00', horaFinal: '09:10:00'
  };
  realizacao.origemAssistencial = origem;
  const execucao = {
    _id: origem.execucaoId, agendamentoId: origem.agendamentoId, pacienteId: autorizacao.pacienteId,
    credencialExecutante: { name: 'Executante da agenda', cboTiss: '223605', numeroRegistroProfissional: '00981' },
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
  assert.equal(plano.guias[0].itens[0].equipe[0].nome, 'Executante da agenda');
  const [lote] = dividirLotes(plano.guias, dataHoraEmissao(agora), 1);
  const xml = lote.xml.toString('latin1');
  assert.match(xml, /<ans:equipeSadt><ans:codProfissional><ans:codigoPrestadorNaOperadora>000099</);
  assert.doesNotMatch(xml, /<ans:(grauPart|viaAcesso|tecnicaUtilizada|outrasDespesas)>/);
  assert.match(xml, /<ans:horaInicial>08:40:00<\/ans:horaInicial><ans:horaFinal>09:10:00<\/ans:horaFinal>/);
  if (disponivel) await validarXmls('04.03.00', [lote.xml], await prepararXsd(t));
  execucao.estorno = { em: agora };
  assert.equal((await conferir()).pendencias[0].code, 'TISS_EXECUCAO_ORIGEM_INATIVA');
});

test('SP/SADT usa o solicitante externo preservado e separa o contratado executante', {
  skip: !disponivel ? 'Informe TISS_TEST_XSD_ZIP com o pacote ANS de Comunicação 202511.' : false
}, async t => {
  const { autorizacao } = preparar(t);
  process.env.TISS_XSD_DIR = await prepararXsd(t);
  t.after(() => { delete process.env.TISS_XSD_DIR; });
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
  assert.equal(atualizado.guias[0].solicitante.origemCbo, 'cadastro_externo');
  autorizacao.solicitante.cbo = '225125';
  autorizacao.ajusteSolicitante = { cbo: '225142' };
  const corrigido = await prepararGuias(contexto, selecao, agora);
  assert.deepEqual(corrigido.pendencias, []);
  assert.equal(corrigido.guias[0].solicitante.origemCbo, 'ajuste_autorizacao');
  const [loteCorrigido] = dividirLotes(corrigido.guias, dataHoraEmissao(agora), 1);
  assert.match(loteCorrigido.xml.toString('latin1'), /<ans:CBOS>225142<\/ans:CBOS>/);
  await validarXmls('04.03.00', [loteCorrigido.xml]);
  assert.equal(plano.guias[0].solicitante.cbo, '999999');
  assert.equal(plano.guias[0].solicitante.origemCbo, 'excecao_justificada');
});

test('fechamento atômico preserva XML e snapshot, recupera idempotência e rejeita duplicidade', {
  skip: !disponivel ? 'Informe TISS_TEST_XSD_ZIP com o pacote ANS de Comunicação 202511.' : false
}, async t => {
  const { autorizacao, contrato, clinica } = preparar(t);
  clinica.tissModeloFaturamento = { tipoAtendimento: '03' };
  const dadosSemTipo = { ...dados };
  delete dadosSemTipo.tipoAtendimento;
  const selecao = [{ autorizacaoId: id(7), dados: dadosSemTipo }];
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
  process.env.TISS_XSD_DIR = await prepararXsd(t);
  t.after(() => { delete process.env.TISS_XSD_DIR; });

  const prev = await preverEmissao(contexto, selecao, agora);
  assert.equal(prev.valida, true);
  assert.equal(JSON.stringify(prev).includes('000012345'), false);
  const entrada = { selecao, previewToken: prev.previewToken, requestId: pedido(1) };
  clinica.tissModeloFaturamento.tipoAtendimento = '23';
  await assert.rejects(fecharEmissao(contexto, entrada, agora), { code: 'TISS_PREVIA_DESATUALIZADA' });
  clinica.tissModeloFaturamento.tipoAtendimento = '03';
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
  clinica.tissModeloFaturamento.tipoAtendimento = '23';
  const snapshot = abrirArquivo(emissoes[0]).lotes[0].guias[0];
  assert.equal(snapshot.contexto.tipoAtendimento, '03');
  assert.deepEqual(snapshot.camposDoModelo.tipoAtendimento, { origem: 'global', valor: '03' });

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
