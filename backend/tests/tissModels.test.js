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

test('catálogo preserva o registro ANS como texto e aplica chave única', () => {
  const operadora = new OperadoraTiss({ registroAns: '001234', nome: 'Operadora Sintética', ativa: true });
  assert.equal(operadora.validateSync(), undefined);
  assert.equal(operadora.registroAns, '001234');
  operadora.registroAns = '1234';
  assert.ok(operadora.validateSync().errors.registroAns);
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

test('só capacidades presentes na fundação podem compor a concessão', () => {
  const base = { clinicaId, usuarioId: documentoId };
  assert.equal(new ConcessaoTiss({ ...base, capacidades: ['tiss.read', 'tiss.config.manage'] }).validateSync(), undefined);
  assert.ok(new ConcessaoTiss({ ...base, capacidades: [] }).validateSync());
  assert.ok(new ConcessaoTiss({ ...base, capacidades: ['tiss.export'] }).validateSync());
});

test('entidade faturadora e unidade executante têm identificações distintas por clínica', () => {
  const entidade = new EntidadeFaturadoraTiss({
    clinicaId, codigo: 'SIM-FAT', nome: 'Faturadora Sintética', documento: { tipo: 'cnpj', numero: 'A0123456789001' }
  });
  const unidade = new UnidadeExecutanteTiss({ clinicaId, codigo: 'SIM-UN', nome: 'Unidade Sintética', cnes: '0012345' });
  assert.equal(entidade.validateSync(), undefined);
  assert.equal(unidade.validateSync(), undefined);
  assert.equal(unidade.cnes, '0012345');
  entidade.documento.numero = '00000000000';
  unidade.cnes = '12345';
  assert.ok(entidade.validateSync().errors['documento.numero']);
  assert.ok(unidade.validateSync().errors.cnes);
});

test('cada revisão contratual exige período de calendário válido e limite oficial de lote', () => {
  const base = {
    clinicaId, codigo: 'SIM-C', versao: 1, operadoraId: documentoId, entidadeFaturadoraId: documentoId,
    unidadeExecutanteId: documentoId, codigoPrestador: 'SIM-P', comunicacao: '04.03.00', formatoRemessa: 'xml',
    limiteGuias: 80, vigencia: { inicio: '2026-12-01', fim: '2027-01-01' }
  };
  assert.equal(new ContratoTissVersao(base).validateSync(), undefined);
  const invalido = new ContratoTissVersao({
    ...base, limiteGuias: 101, versao: 1.5, vigencia: { inicio: '2026-12-02', fim: '2026-12-01' }
  });
  assert.ok(invalido.validateSync().errors.limiteGuias);
  assert.ok(invalido.validateSync().errors.versao);
  assert.ok(invalido.validateSync().errors['vigencia.fim']);
  assert.ok(new ContratoTissVersao({
    ...base, vigencia: { inicio: '2026-02-30' }
  }).validateSync().errors['vigencia.inicio']);
});

test('o mesmo paciente pode ter coberturas diferentes e a carteira fica fora das projeções padrão', () => {
  const base = { clinicaId, pacienteId: documentoId, vigencia: { inicio: '2026-11-27' } };
  for (const [codigoContrato, carteira] of [['SIM-C1', '000123'], ['SIM-C2', '000124']]) {
    assert.equal(new CoberturaPacienteTiss({ ...base, codigoContrato, carteira }).validateSync(), undefined);
  }
  assert.equal(CoberturaPacienteTiss.schema.path('carteira').options.select, false);
  assert.equal(CoberturaPacienteTiss.schema.indexes().some(([key, options]) => key.pacienteId && options.unique), false);
});

