const assert = require('node:assert/strict');
const { test } = require('node:test');
const { CatalogoTussTiss, TermoTussTiss } = require('../src/modules/tiss/tiss.models.js');
const { pesquisarTermosTuss } = require('../src/modules/tiss/tiss.busca-tuss.js');

const data = '2026-10-31';
const catalogos = ['202609', '202610', '202611'].map(versao => ({ versao, tabela: '22' }));
const termo = {
  codigo: '00123456', termo: 'Sessão individual de Fisioterapia', inicioVigencia: '2014-01-01', fimVigencia: data
};

function repositorios(t, { edicoes = catalogos, vigentes = [], existente } = {}) {
  for (const modelo of [CatalogoTussTiss, TermoTussTiss]) {
    t.mock.method(modelo, 'listIndexes', async () => modelo.schema.indexes().map(([key, options]) => ({ key, ...options })));
  }
  const procurarEdicao = t.mock.method(CatalogoTussTiss, 'findOne', filtro => {
    let ordem = 1;
    return {
      read(preferencia) { assert.equal(preferencia, 'primary'); return this; },
      sort({ versao }) { ordem = versao; return this; },
      async lean() {
        return edicoes.filter(item => item.tabela === filtro.tabela &&
          (!filtro.versao || item.versao === filtro.versao || item.versao <= filtro.versao.$lte))
          .sort((a, b) => ordem * a.versao.localeCompare(b.versao))[0];
      }
    };
  });
  const procurar = t.mock.method(TermoTussTiss, 'find', () => ({
    read(preferencia) { assert.equal(preferencia, 'primary'); return this; },
    select(campos) { assert.equal(campos, 'codigo termo inicioVigencia fimVigencia -_id'); return this; },
    sort(ordem) { assert.deepEqual(ordem, { codigo: 1 }); return this; },
    limit(tamanho) { assert.ok(tamanho > 0 && tamanho <= 25); return this; },
    maxTimeMS(prazo) { assert.ok(prazo > 0); return this; },
    async lean() { return vigentes; }
  }));
  const procurarCodigo = t.mock.method(TermoTussTiss, 'findOne', () => ({
    read() { return this; }, select() { return this; }, async lean() { return existente; }
  }));
  return { procurarEdicao, procurar, procurarCodigo };
}

test('busca TUSS resolve a edição publicada aplicável e mantém o histórico por termo', async t => {
  const { procurar } = repositorios(t);
  assert.deepEqual(await pesquisarTermosTuss({ data }), { versao: '202610', itens: [] });
  assert.deepEqual(await pesquisarTermosTuss({ data: '2025-01-01' }), { versao: '202609', itens: [] });
  assert.deepEqual(await pesquisarTermosTuss({ data, versao: '202609' }), { versao: '202609', itens: [] });
  assert.equal(procurar.mock.callCount(), 0);
});

test('busca TUSS por nome ignora acentos, aceita várias palavras e trata texto como literal', async t => {
  const { procurar } = repositorios(t, { vigentes: [termo] });
  const resultado = await pesquisarTermosTuss({ data, q: 'sessao fisioterapia' });
  assert.deepEqual(resultado, { versao: '202610', itens: [termo] });
  const [filtro] = procurar.mock.calls[0].arguments;
  assert.deepEqual(filtro.inicioVigencia, { $lte: data });
  assert.deepEqual(filtro.$or, [{ fimVigencia: null }, { fimVigencia: { $gte: data } }]);
  assert.ok(filtro.$and.every(({ termo: regex }) => regex.test(termo.termo.toUpperCase())));

  await pesquisarTermosTuss({ data, q: '.* [ex]' });
  const [literal] = procurar.mock.calls[1].arguments;
  assert.ok(literal.$and.every(({ termo: regex }) => regex.test('literal .* [ex]')));
  assert.ok(literal.$and.every(({ termo: regex }) => !regex.test('extra')));
});

test('busca TUSS preserva zeros do código e distingue edição de código completo', async t => {
  const { procurar, procurarCodigo } = repositorios(t, { vigentes: [termo] });
  await pesquisarTermosTuss({ data, q: termo.codigo });
  assert.equal(procurar.mock.calls[0].arguments[0].codigo, '00123456');
  await pesquisarTermosTuss({ data, q: '0012' });
  const codigo = procurar.mock.calls[1].arguments[0].codigo;
  assert.ok(codigo.test('00123456'));
  assert.ok(!codigo.test('99001234'));
  await pesquisarTermosTuss({ data, q: '202609' });
  assert.ok(procurar.mock.calls[2].arguments[0].codigo instanceof RegExp);
  assert.equal(procurarCodigo.mock.callCount(), 0);
});

test('busca TUSS distingue falta de código, falta de vigência e falta de publicação', async t => {
  const mocks = repositorios(t, { existente: { _id: 'presente' } });
  assert.equal((await pesquisarTermosTuss({ data, q: termo.codigo })).motivo, 'codigo_fora_da_vigencia');
  assert.deepEqual(mocks.procurarCodigo.mock.calls[0].arguments[0], { tabela: '22', versao: '202610', codigo: termo.codigo });
  mocks.procurarCodigo.mock.mockImplementation(() => ({ read() { return this; }, select() { return this; }, async lean() { return null; } }));
  assert.equal((await pesquisarTermosTuss({ data, q: termo.codigo })).motivo, 'codigo_ausente');
  await assert.rejects(pesquisarTermosTuss({ data, q: termo.codigo, versao: '202612' }), {
    code: 'TISS_CATALOGO_NAO_ENCONTRADO'
  });
  assert.equal(mocks.procurar.mock.callCount(), 2);
});
