const assert = require('node:assert/strict');
const { test } = require('node:test');
const Clinica = require('../src/modules/clinics/clinic.model.js');
const ClinicService = require('../src/modules/clinics/clinic.service.js');
const Convenio = require('../src/modules/convenios/convenio.model.js');
const ConvenioService = require('../src/modules/convenios/convenio.service.js');
const { toggleConvenioStatus } = require('../src/modules/convenios/convenio.controller.js');
const { ConvenioOperadora, OperadoraTiss } = require('../src/modules/tiss/tiss.models.js');
const { criarVinculo } = require('../src/modules/tiss/tiss.service.js');

const clinicaA = '000000000000000000000001';
const clinicaB = '000000000000000000000002';
const usuarioA = '000000000000000000000003';
const a = { clinicaId: clinicaA, usuarioId: usuarioA };
const b = { clinicaId: clinicaB, usuarioId: '000000000000000000000004' };
const operadora = { _id: 'operadora', registroAns: '000001', nome: 'Saúde Sintética', ativa: true };
const homonima = { ...operadora, _id: 'operadora2', registroAns: '000002' };
const pedido = (n, op = operadora) => ({
  operadoraId: op._id, requestId: '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
});

function consultar(resultados) {
  return {
    select() { return this; }, read() { return this; },
    sort() { return this; }, collation() { return this; },
    lean: async () => resultados
  };
}

function simularPersistencia(t, convenios = [], vinculos = []) {
  function coincide(doc, filtro, nomeLocal) {
    return Object.entries(filtro).every(([chave, valor]) => {
      if (valor?.$in) return valor.$in.includes(doc[chave]);
      if (nomeLocal && chave === 'nome') {
        return new Intl.Collator('pt', { sensitivity: 'base' }).compare(valor, doc.nome) === 0;
      }
      return valor === doc[chave];
    });
  }

  for (const model of [Convenio, OperadoraTiss, ConvenioOperadora]) {
    t.mock.method(model, 'listIndexes', async () => model.schema.indexes().map(([key, options]) => ({ key, ...options })));
  }
  t.mock.method(OperadoraTiss, 'findOne', filtro =>
    consultar([operadora, homonima].find(item => coincide(item, filtro))));
  t.mock.method(Convenio, 'findOne', filtro => consultar(convenios.find(item => coincide(item, filtro, true))));
  t.mock.method(Convenio, 'create', async dados => {
    if (convenios.some(item => coincide(item, { nome: dados.nome, clinicaId: dados.clinicaId }))) {
      throw Object.assign(new Error('Nome duplicado'), { code: 11000 });
    }
    const novo = { ...dados, _id: 'conv-' + convenios.length };
    convenios.push(novo);
    return novo;
  });
  t.mock.method(ConvenioOperadora, 'find', filtro => consultar(vinculos.filter(item => coincide(item, filtro))));
  t.mock.method(ConvenioOperadora, 'findOne', filtro => consultar(vinculos.find(item => coincide(item, filtro))));
  t.mock.method(ConvenioOperadora, 'create', async dados => {
    if (vinculos.some(item => item.clinicaId === dados.clinicaId &&
        (item.convenioId === dados.convenioId ||
          (item.criadoPor === dados.criadoPor && item.requestId === dados.requestId)))) {
      throw Object.assign(new Error('Vínculo duplicado'), { code: 11000 });
    }
    const novo = { ...dados, _id: 'vinc-' + vinculos.length, createdAt: new Date('2026-12-01') };
    vinculos.push(novo);
    return novo;
  });
  return { convenios, vinculos };
}

test('clínica nova começa sem convênios e a listagem conserva os registros da clínica antiga', async t => {
  const clinica = { _id: clinicaB, nome: 'Clínica nova' };
  const antigo = { _id: 'conv-antigo', nome: 'Convênio legado', clinicaId: clinicaA, ativo: true };
  const criar = t.mock.method(Clinica, 'create', async entrada => {
    assert.deepEqual(entrada, { nome: clinica.nome, donoId: b.usuarioId });
    return clinica;
  });
  const inserir = t.mock.method(Convenio, 'insertMany', async () => {});
  t.mock.method(Convenio, 'find', filtro => {
    assert.equal(filtro.ativo, true);
    return { sort: async () => filtro.clinicaId === clinicaA ? [antigo] : [] };
  });

  assert.equal(await ClinicService.create({ nome: clinica.nome }, b.usuarioId), clinica);
  assert.equal(criar.mock.callCount(), 1);
  assert.equal(inserir.mock.callCount(), 0);
  assert.deepEqual(await ConvenioService.getConveniosByClinica(clinicaB), []);
  assert.deepEqual(await ConvenioService.getConveniosByClinica(clinicaA), [antigo]);
});

test('vínculo direto reaproveita nome legado e permanece idempotente com dois usuários concorrentes', async t => {
  const legado = { _id: 'legado-da-clinica', nome: 'SAUDE SINTETICA', clinicaId: clinicaA, ativo: true };
  const { convenios, vinculos } = simularPersistencia(t, [legado]);
  const outroUsuario = { ...a, usuarioId: b.usuarioId };
  const resultados = await Promise.all([criarVinculo(a, pedido(1)), criarVinculo(outroUsuario, pedido(2))]);
  assert.deepEqual(resultados.map(item => item.criado).sort(), [false, true]);
  assert.equal(vinculos.length, 1);
  assert.deepEqual(convenios, [legado]);
  for (const resultado of resultados) assert.equal(resultado.dados.convenioId, legado._id);
  assert.equal((await criarVinculo(a, pedido(3))).criado, false);

  const daOutraClinica = await criarVinculo(b, pedido(1));
  assert.equal(daOutraClinica.criado, true);
  assert.notEqual(daOutraClinica.dados.convenioId, legado._id);
  assert.equal(convenios.find(item => item._id === daOutraClinica.dados.convenioId).clinicaId, clinicaB);
  assert.equal(vinculos.length, 2);
});

test('vínculo direto de operadoras homônimas preserva o registro ANS e deduplica a criação sob repetição', async t => {
  const { convenios, vinculos } = simularPersistencia(t);
  const [primeiro, repetido] = await Promise.all([criarVinculo(a, pedido(1)), criarVinculo(a, pedido(2))]);
  assert.equal(primeiro.dados.convenioId, repetido.dados.convenioId);
  assert.equal(convenios.length, 1);
  const segundo = await criarVinculo(a, pedido(3, homonima));
  assert.notEqual(segundo.dados.convenioId, primeiro.dados.convenioId);
  assert.deepEqual(convenios.map(item => item.nome), ['Saúde Sintética', 'Saúde Sintética · ANS 000002']);
  assert.equal((await criarVinculo(a, pedido(4, homonima))).dados.convenioId, segundo.dados.convenioId);
  assert.equal(vinculos.length, 2);
});

test('vínculo direto preserva convênio inativo e protege o escopo mesmo em vínculo inconsistente', async t => {
  const legado = { _id: 'inativo', nome: operadora.nome, clinicaId: clinicaA, ativo: false };
  const externo = { _id: 'externo', nome: homonima.nome, clinicaId: clinicaB, ativo: true };
  const vinculoInconsistente = { clinicaId: clinicaA, convenioId: externo._id, operadoraId: homonima._id };
  const { convenios, vinculos } = simularPersistencia(t, [legado, externo], [vinculoInconsistente]);

  await assert.rejects(criarVinculo(a, pedido(1)), { code: 'TISS_CONVENIO_INATIVO' });
  await assert.rejects(criarVinculo(a, pedido(2, homonima)), { code: 'TISS_CONVENIO_INATIVO' });
  assert.deepEqual(convenios, [legado, externo]);
  assert.deepEqual(vinculos, [vinculoInconsistente]);
});

test('alterar o estado do convênio legado restringe leitura e escrita à clínica autenticada', async t => {
  const id = '000000000000000000000005';
  const buscar = t.mock.method(Convenio, 'findOne', async filtro =>
    filtro.clinicaId === clinicaB ? { _id: id, ativo: true } : null);
  const atualizar = t.mock.method(Convenio, 'findOneAndUpdate', async () => ({ _id: id, ativo: false }));
  function resposta() {
    return { codigo: 0, status(codigo) { this.codigo = codigo; return this; }, json() {} };
  }

  const acessoCruzado = resposta();
  await toggleConvenioStatus({ clinicaId: clinicaA, params: { convenioId: id } }, acessoCruzado);
  assert.equal(acessoCruzado.codigo, 404);
  assert.equal(atualizar.mock.callCount(), 0);
  assert.deepEqual(buscar.mock.calls[0].arguments[0], { _id: id, clinicaId: clinicaA });

  const acessoLegitimo = resposta();
  await toggleConvenioStatus({ clinicaId: clinicaB, params: { convenioId: id } }, acessoLegitimo);
  assert.equal(acessoLegitimo.codigo, 200);
  assert.deepEqual(atualizar.mock.calls[0].arguments, [{ _id: id, clinicaId: clinicaB }, { ativo: false }, { returnDocument: 'after' }]);
});
