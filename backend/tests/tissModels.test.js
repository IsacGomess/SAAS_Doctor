const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  OperadoraTiss,
  ConcessaoTiss,
  ConvenioOperadora,
  EntidadeFaturadoraTiss,
  UnidadeExecutanteTiss,
  ContratoTissVersao,
  CoberturaPacienteTiss
} = require('../src/modules/tiss/tiss.models.js');

const clinicaId = '000000000000000000000001';
const documentoId = '000000000000000000000002';

test('schemas TISS declaram índices sem criá-los ao conectar o MED1', () => {
  for (const model of [OperadoraTiss, ConcessaoTiss, ConvenioOperadora, EntidadeFaturadoraTiss,
    UnidadeExecutanteTiss, ContratoTissVersao, CoberturaPacienteTiss]) {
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

test('só capacidades presentes na fundação podem compor a concessão', async () => {
  const base = { clinicaId, usuarioId: documentoId };
  await new ConcessaoTiss({ ...base, capacidades: ['tiss.read', 'tiss.config.manage'] }).validate();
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
  assert.equal(CoberturaPacienteTiss.schema.indexes().some(([key, options]) => key.pacienteId && options.unique), false);
});

