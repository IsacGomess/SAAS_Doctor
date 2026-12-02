const { test } = require('node:test');
const assert = require('node:assert/strict');
const { AutorizacaoTiss } = require('../src/modules/tiss/tiss.autorizacao.model.js');
const { listarAutorizacoes } = require('../src/modules/tiss/tiss.autorizacao.service.js');

const {
  OperadoraTiss,
  ConcessaoTiss,
  ConvenioOperadora,
  EntidadeFaturadoraTiss,
  UnidadeExecutanteTiss,
  ContratoTissVersao,
  CoberturaPacienteTiss,
  CatalogoTussTiss,
  TermoTussTiss
} = require('../src/modules/tiss/tiss.models.js');

const clinicaId = '000000000000000000000001';
const documentoId = '000000000000000000000002';

test('schemas TISS declaram índices sem criá-los ao conectar o MED1', () => {
  for (const model of [OperadoraTiss, ConcessaoTiss, ConvenioOperadora, EntidadeFaturadoraTiss,
    UnidadeExecutanteTiss, ContratoTissVersao, CoberturaPacienteTiss, CatalogoTussTiss, TermoTussTiss, AutorizacaoTiss]) {
    assert.equal(model.schema.options.autoCreate, false);
    assert.equal(model.schema.options.autoIndex, false);
  }
});

test('catálogo preserva o registro ANS como texto e aplica chave única', async () => {
  const operadora = new OperadoraTiss({ registroAns: '001234', nome: 'Operadora Sintética', ativa: true });
  await operadora.validate();
  assert.equal(operadora.registroAns, '001234');
  operadora.registroAns = '1234';
  await assert.rejects(operadora.validate(), error => Boolean(error.errors.registroAns));
  assert.ok(OperadoraTiss.schema.indexes().some(([key, options]) => key.registroAns === 1 && options.unique));
});

test('vínculos são únicos por convênio da clínica e por solicitação do ator', () => {
  const indexes = ConvenioOperadora.schema.indexes();
  assert.ok(indexes.some(([key, options]) => options.unique &&
    JSON.stringify(key) === JSON.stringify({ clinicaId: 1, convenioId: 1 })));
  assert.ok(indexes.some(([key, options]) => options.unique &&
    JSON.stringify(key) === JSON.stringify({ clinicaId: 1, criadoPor: 1, requestId: 1 })));
  for (const campo of ['clinicaId', 'convenioId', 'operadoraId', 'criadoPor', 'requestId']) {
    assert.equal(ConvenioOperadora.schema.path(campo).options.immutable, true);
  }
});

test('somente capacidades explícitas podem compor a concessão TISS', async () => {
  const base = { clinicaId, usuarioId: documentoId };
  await new ConcessaoTiss({ ...base, capacidades: ['tiss.read', 'tiss.config.manage'] }).validate();
  await new ConcessaoTiss({ ...base, capacidades: ['tiss.read', 'tiss.auth.manage'] }).validate();
  await assert.rejects(new ConcessaoTiss({ ...base, capacidades: [] }).validate(), { name: 'ValidationError' });
  await assert.rejects(new ConcessaoTiss({ ...base, capacidades: ['tiss.export'] }).validate(), { name: 'ValidationError' });
});

test('entidade faturadora e unidade executante têm identificações distintas por clínica', async () => {
  const entidade = new EntidadeFaturadoraTiss({
    clinicaId, codigo: 'SIM-FAT', nome: 'Faturadora Sintética', documento: { tipo: 'cnpj', numero: 'A0123456789001' }
  });
  const unidade = new UnidadeExecutanteTiss({ clinicaId, codigo: 'SIM-UN', nome: 'Unidade Sintética', cnes: '0012345' });
  await entidade.validate();
  await unidade.validate();
  assert.equal(unidade.cnes, '0012345');
  entidade.documento.numero = '00000000000';
  unidade.cnes = '12345';
  await assert.rejects(entidade.validate(), error => Boolean(error.errors['documento.numero']));
  await assert.rejects(unidade.validate(), error => Boolean(error.errors.cnes));
});

test('cada revisão contratual exige período de calendário válido e limite oficial de lote', async () => {
  const base = {
    clinicaId, codigo: 'SIM-C', versao: 1, operadoraId: documentoId, entidadeFaturadoraId: documentoId,
    unidadeExecutanteId: documentoId, codigoPrestador: 'SIM-P', comunicacao: '04.03.00', formatoRemessa: 'xml',
    limiteGuias: 80, vigencia: { inicio: '2026-12-01', fim: '2027-01-01' }
  };
  await new ContratoTissVersao(base).validate();
  const invalido = new ContratoTissVersao({
    ...base, limiteGuias: 101, versao: 1.5, vigencia: { inicio: '2026-12-02', fim: '2026-12-01' }
  });
  await assert.rejects(invalido.validate(), error => {
    assert.deepEqual(Object.keys(error.errors).sort(), ['limiteGuias', 'versao', 'vigencia.fim']);
    return true;
  });
  await assert.rejects(new ContratoTissVersao({
    ...base, vigencia: { inicio: '2026-02-30' }
  }).validate(), error => Boolean(error.errors['vigencia.inicio']));
});

test('o mesmo paciente pode ter coberturas diferentes e a carteira fica fora das projeções padrão', async () => {
  const base = { clinicaId, pacienteId: documentoId, vigencia: { inicio: '2026-11-27' } };
  for (const [codigoContrato, carteira] of [['SIM-C1', '000123'], ['SIM-C2', '000124']]) {
    await new CoberturaPacienteTiss({ ...base, codigoContrato, carteira }).validate();
  }
  assert.equal(CoberturaPacienteTiss.schema.path('carteira').options.select, false);
  assert.equal(CoberturaPacienteTiss.schema.indexes().some(([key, options]) => Object.keys(key).length === 1 && key.pacienteId && options.unique), false);
});

test('código e versão são obrigatórios em conjunto para coberturas novas', async () => {
  const base = { clinicaId, pacienteId: documentoId, codigoContrato: 'SIM-C', carteira: '000123', vigencia: { inicio: '2026-11-27' } };
  await new CoberturaPacienteTiss(base).validate();
  await new CoberturaPacienteTiss({ ...base, codigo: 'SIM-COB', versao: 1 }).validate();
  await assert.rejects(new CoberturaPacienteTiss({ ...base, codigo: 'SIM-COB' }).validate(), error => Boolean(error.errors.versao));
  await assert.rejects(new CoberturaPacienteTiss({ ...base, versao: 1 }).validate(), error => Boolean(error.errors.codigo));
  const index = CoberturaPacienteTiss.schema.indexes().find(([key]) => key.codigo === 1);
  assert.deepEqual(index[0], { clinicaId: 1, pacienteId: 1, codigo: 1, versao: 1 });
  assert.equal(index[1].unique, true);
  assert.deepEqual(index[1].partialFilterExpression, { codigo: { $type: 'string' } });
});

test('TUSS preserva código textual, data de fim inclusiva e identidade por edição e tabela', async () => {
  const base = { versao: '202609', tabela: '22', codigo: '00123456', termo: 'Procedimento sintético', inicioVigencia: '2026-09-01' };
  await new TermoTussTiss({ ...base, fimVigencia: base.inicioVigencia }).validate();
  await assert.rejects(new TermoTussTiss({ ...base, fimVigencia: '2026-08-31' }).validate(), error => Boolean(error.errors.fimVigencia));
  await assert.rejects(new TermoTussTiss({ ...base, codigo: '123456', versao: '202613' }).validate(), error => {
    assert.deepEqual(Object.keys(error.errors).sort(), ['codigo', 'versao']);
    return true;
  });
  const [key, spec] = TermoTussTiss.schema.indexes()[0];
  assert.deepEqual(key, { versao: 1, tabela: 1, codigo: 1 });
  assert.equal(spec.unique, true);
});

test('autorização usa unicidade por guia e chaves multikey da clínica', () => {
  const indices = AutorizacaoTiss.schema.indexes().filter(([, opcoes]) => opcoes.unique);
  assert.deepEqual(indices.map(([key]) => key), [
    { clinicaId: 1, operadoraId: 1, codigoPrestador: 1, numeroGuia: 1 },
    { clinicaId: 1, chavesUnicas: 1 }
  ]);
  for (const campo of ['senhaCifrada', 'auditoria', 'chavesUnicas', 'eventos']) {
    assert.equal(AutorizacaoTiss.schema.path(campo).options.select, false);
  }
});

test('Mongoose valida o append de evento no mesmo update que reserva as chaves', async t => {
  const gravar = t.mock.method(AutorizacaoTiss.collection, 'updateOne', async () => ({ modifiedCount: 1 }));
  const filtro = { _id: documentoId, clinicaId, revisao: 0, chavesUnicas: { $nin: ['execucao:manual:sim-1'] } };
  const evento = {
    tipo: 'realizacao', sessaoId: documentoId, codigoTuss: '00123456', dataRealizacao: '2026-11-27',
    coberturaVersao: 1, contratoVersao: 2, catalogoTussVersao: '202609', referencia: 'sim-1',
    origemAssistencial: { evolucaoId: documentoId, itemId: documentoId, executanteId: documentoId,
      assinadaEm: new Date('2026-11-27T11:00:00Z'), horaInicial: '07:00:00', horaFinal: '07:30:00' },
    auditoria: { atorId: documentoId, chave: 'solicitacao:sim-1', hash: 'a'.repeat(64), registradoEm: new Date('2026-11-27T12:00:00Z') }
  };
  const salvar = evento => AutorizacaoTiss.updateOne(filtro, {
    $inc: { revisao: 1 }, $push: { eventos: evento, chavesUnicas: { $each: ['execucao:manual:sim-1'] } }
  }, { runValidators: true });
  await assert.rejects(salvar({ ...evento, catalogoTussVersao: undefined }), { name: 'ValidationError' });
  assert.equal(gravar.mock.callCount(), 0);
  assert.equal((await salvar(evento)).modifiedCount, 1);
  const [escopo, atualizacao] = gravar.mock.calls[0].arguments;
  assert.equal(String(escopo.clinicaId), clinicaId);
  assert.equal(escopo.revisao, 0);
  assert.equal(atualizacao.$inc.revisao, 1);
  assert.equal(atualizacao.$push.eventos.catalogoTussVersao, '202609');
  assert.equal(String(atualizacao.$push.eventos.origemAssistencial.evolucaoId), documentoId);
  assert.equal(atualizacao.$push.eventos.origemAssistencial.horaFinal, '07:30:00');
  assert.deepEqual(atualizacao.$push.chavesUnicas.$each, ['execucao:manual:sim-1']);
});

test('listagem usa a projeção mínima de Mongo para calcular saldos sem carregar credenciais ou referências', async t => {
  const ler = t.mock.method(AutorizacaoTiss.collection, 'find', () => ({ toArray: async () => [] }));
  assert.deepEqual(await listarAutorizacoes(clinicaId, { limite: 25 }), { itens: [], proximoCursor: null });
  const [filtro, opcoes] = ler.mock.calls[0].arguments;
  assert.equal(String(filtro.clinicaId), clinicaId);
  assert.equal(opcoes.limit, 26);
  assert.deepEqual(Object.keys(opcoes.projection).filter(campo => campo.startsWith('eventos.')).sort(), [
    'eventos.codigoTuss', 'eventos.sessaoId', 'eventos.tipo'
  ]);
  assert.deepEqual(Object.keys(opcoes.projection).filter(campo => campo.startsWith('emissoes')), ['emissoes.sessaoId']);
  assert.equal(opcoes.projection.senhaCifrada, undefined);
  assert.equal(opcoes.projection['auditoria.hash'], undefined);
});
