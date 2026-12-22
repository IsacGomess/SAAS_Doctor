const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const EventEmitter = require('node:events');
const { mkdtemp, readdir, rm, stat } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const Convenio = require('../src/modules/convenios/convenio.model.js');
const { ConvenioOperadora, OperadoraTiss } = require('../src/modules/tiss/tiss.models.js');
const { FONTE_CADOP, lerCatalogoAns, baixarCatalogoAns, atualizarOperadorasAns } =
  require('../src/modules/tiss/tiss.catalogo-ans.js');
const { prepararRecursosTissDev } = require('../src/modules/tiss/tiss.dev-recursos.js');
const { listarOperadoras, listarVinculos } = require('../src/modules/tiss/tiss.service.js');
const edicao = require('../src/modules/tiss/tiss.tuss.json');

const cabecalho = 'Registro_ANS;CNPJ;Razão_Social;Nome_Fantasia';
const csv = (linhas, codificacao = 'utf8') => Buffer.from([cabecalho, ...linhas].join('\r\n'), codificacao);

test('CADOP mantém zeros e nomes com aspas, ponto e vírgula, acentos e fantasia ausente', () => {
  const bytes = csv([
    '1234;00000000000000;Clínica Sintética;"Saúde ""Exemplo""; Recife"',
    '"000001";00000000000000;"Razão\r\nSintética";""'
  ], 'latin1');
  assert.deepEqual(lerCatalogoAns(bytes), [
    { registroAns: '001234', nome: 'Saúde "Exemplo"; Recife', nomeBusca: 'saude "exemplo"; recife clinica sintetica' },
    { registroAns: '000001', nome: 'Razão Sintética', nomeBusca: 'razao sintetica' }
  ]);
});

test('CADOP rejeita cabeçalhos incorretos, linhas incompletas e duplicatas após completar zeros', () => {
  assert.throws(() => lerCatalogoAns(Buffer.from('operadora;registro\r\nnome;1')), /Cabeçalho/);
  assert.throws(() => lerCatalogoAns(csv(['001234;documento;Nome'])), /incompleta/);
  assert.throws(() => lerCatalogoAns(csv(['001234;;Nome;"Nome'])), /incompleto/);
  assert.throws(() => lerCatalogoAns(csv(['000000;;Nome;'])), /Identificação/);
  assert.throws(() => lerCatalogoAns(csv(['001234;;Nome;', '1234;;Outra;'])), /repetido/);
});

test('CADOP aceita REGISTRO_OPERADORA no cabeçalho oficial', () => {
  const bytes = Buffer.from('REGISTRO_OPERADORA;CNPJ;RAZAO_SOCIAL;NOME_FANTASIA;DATA_REGISTRO_ANS\r\n' +
    '1234;;Operadora sintética;;2026-09-01');
  assert.deepEqual(lerCatalogoAns(bytes), [
    { registroAns: '001234', nome: 'Operadora sintética', nomeBusca: 'operadora sintetica' }
  ]);
});

test('CADOP só faz solicitação TLS à origem fixa e recusa redirecionamento', async () => {
  const bytes = csv(['1234;;Operadora sintética;']);
  const simular = codigo => (url, opcoes, responder) => {
    assert.equal(url, FONTE_CADOP);
    assert.equal(opcoes.rejectUnauthorized, true);
    assert.equal(opcoes.signal.aborted, false);
    const requisicao = new EventEmitter();
    queueMicrotask(() => {
      const resposta = new EventEmitter();
      resposta.statusCode = codigo;
      resposta.headers = { 'content-type': 'text/csv', location: 'http://127.0.0.1/teste' };
      resposta.destroy = () => {};
      responder(resposta);
      resposta.emit('data', bytes);
      resposta.emit('end');
    });
    return requisicao;
  };
  assert.deepEqual(await baixarCatalogoAns(simular(200)), bytes);
  await assert.rejects(baixarCatalogoAns(simular(302)), /Resposta inesperada/);
});

function consulta(retorno) {
  return { sort() { return this; }, limit() { return this; }, select() { return this; }, read() { return this; },
    async lean() { return retorno; } };
}

test('busca limita a ativos, normaliza nomes, preserva zeros e trata expressões como texto', async t => {
  t.mock.method(OperadoraTiss, 'listIndexes', async () => [{ unique: true, key: { registroAns: 1 } }]);
  const localizar = t.mock.method(OperadoraTiss, 'find', () => consulta([
    { _id: 'op', registroAns: '001234', nome: 'Saúde Sintética', origem: 'ANS_CADOP' }
  ]));
  const resultado = await listarOperadoras({ q: 'Saúde (Grupo)*', cursor: '000100', limite: 1 });
  const filtro = localizar.mock.calls[0].arguments[0];
  assert.equal(filtro.ativa, true);
  assert.deepEqual(filtro.registroAns, { $gt: '000100' });
  assert.equal(filtro.$or[1].nomeBusca.test('saude (grupo)*'), true);
  assert.equal(filtro.$or[1].nomeBusca.test('saude grupooo'), false);
  assert.deepEqual(resultado, {
    itens: [{ id: 'op', registroAns: '001234', nome: 'Saúde Sintética' }], proximoCursor: null
  });
  await listarOperadoras({ q: '1234' });
  assert.deepEqual(localizar.mock.calls[1].arguments[0].$or.at(-1), { registroAns: '001234' });
});

test('vínculos paginam pela clínica e nunca expõem nome de convênio cruzado ou pendente', async t => {
  const criado = new Date('2026-11-29T14:00:00Z');
  t.mock.method(ConvenioOperadora, 'find', filtro => {
    assert.deepEqual(filtro, { clinicaId: 'c1', _id: { $gt: 'anterior' } });
    return consulta([
      { _id: 'v1', convenioId: 'conv1', operadoraId: 'op1', createdAt: criado, modeloFaturamento: { caraterAtendimento: '1' } },
      { _id: 'v2', convenioId: 'conv2', operadoraId: 'op2', createdAt: criado },
      { _id: 'v3', convenioId: 'conv3', operadoraId: 'op3', createdAt: criado }
    ]);
  });
  t.mock.method(Convenio, 'find', filtro => {
    assert.deepEqual(filtro, { clinicaId: 'c1', _id: { $in: ['conv1', 'conv2'] } });
    return consulta([{ _id: 'conv1', nome: 'Convênio legítimo', ativo: true }]);
  });
  t.mock.method(OperadoraTiss, 'find', filtro => {
    assert.deepEqual(filtro, { _id: { $in: ['op1', 'op2'] } });
    return consulta([{ _id: 'op1', registroAns: '000007', nome: 'Operadora inativa', ativa: false }]);
  });
  const usados = await listarVinculos('c1', { cursor: 'anterior', limite: 2 });
  assert.deepEqual(usados, {
    itens: [
      {
        id: 'v1', convenioId: 'conv1', operadoraId: 'op1', criadoEm: criado, convenioNome: 'Convênio legítimo',
        modeloFaturamento: { caraterAtendimento: '1' },
        convenioAtivo: true, operadoraNome: 'Operadora inativa', operadoraAtiva: false, registroAns: '000007'
      },
      {
        id: 'v2', convenioId: 'conv2', operadoraId: 'op2', criadoEm: criado, convenioNome: null,
        modeloFaturamento: {},
        convenioAtivo: false, operadoraNome: null, operadoraAtiva: false, registroAns: null
      }
    ],
    proximoCursor: 'v2'
  });
});

test('publicação CADOP idempotente preserva legados, desativa ausentes e não publica relatório parcial', async () => {
  const antiga = { _id: 'original', registroAns: '000001', ativa: true, origem: 'ANS_CADOP' };
  const ausente = { _id: 'ausente', registroAns: '999998', ativa: true, origem: 'ANS_CADOP' };
  const legado = { _id: 'legado', registroAns: '999999', ativa: true };
  const operadoras = new Map([antiga, ausente, legado].map(doc => [doc.registroAns, doc]));
  const metadados = { _id: 'cadop-ativas' };
  let publicacoes = 0;
  let baixadas = 0;
  const banco = { collection(nome) {
    if (nome === 'tiss_catalogo_ans') return {
      async findOne() { return { ...metadados }; },
      async findOneAndUpdate(_filtro, { $set }) {
        if (metadados.bloqueio) throw Object.assign(new Error('Bloqueio concorrente'), { code: 11000 });
        return { ...Object.assign(metadados, $set) };
      },
      async updateOne(filtro, { $set, $unset }) {
        assert.equal(filtro.bloqueio, metadados.bloqueio);
        if ($set) Object.assign(metadados, $set);
        if ($unset) for (const campo of Object.keys($unset)) delete metadados[campo];
      }
    };
    assert.equal(nome, 'tiss_operadoras');
    return {
      async bulkWrite(escritas, opcoes) {
        assert.equal(opcoes.writeConcern.w, 'majority');
        publicacoes += 1;
        for (const { updateOne } of escritas) {
          const { registroAns } = updateOne.filter;
          operadoras.set(registroAns, Object.assign(operadoras.get(registroAns) ?? { registroAns }, updateOne.update.$set));
        }
      },
      async updateMany(filtro, { $set }) {
        for (const doc of operadoras.values()) {
          if (doc.origem === filtro.origem && doc.ativa === filtro.ativa && !filtro.registroAns.$nin.includes(doc.registroAns)) {
            Object.assign(doc, $set);
          }
        }
      }
    };
  } };
  const conteudo = csv(Array.from({ length: 500 }, (_, i) => (i + 1) + ';;Operadora sintética;'));
  const baixar = async () => {
    baixadas += 1;
    return conteudo;
  };
  const agora = new Date('2026-11-29T10:00:00Z');
  const concorrentes = await Promise.all([
    atualizarOperadorasAns(banco, { baixar, agora }), atualizarOperadorasAns(banco, { baixar, agora })
  ]);
  assert.deepEqual(concorrentes.sort(), [false, true]);
  assert.equal(await atualizarOperadorasAns(banco, { baixar, agora }), false);
  assert.equal(await atualizarOperadorasAns(banco, { baixar, agora, forcar: true }), true);
  assert.equal(publicacoes, 1);
  assert.equal(baixadas, 2);
  assert.equal(operadoras.get('000001')._id, 'original');
  assert.equal(ausente.ativa, false);
  assert.equal(legado.ativa, true);
  assert.equal(metadados.total, 500);
  assert.equal(metadados.sha256, createHash('sha256').update(conteudo).digest('hex'));
  await assert.rejects(atualizarOperadorasAns(banco, {
    baixar: async () => csv(['1234;;Amostra;']), agora, forcar: true
  }), /incompleto/);
  assert.equal(metadados.bloqueio, undefined);
  assert.equal(publicacoes, 1);
});

test('recursos dev mantêm chave explícita, persistem a nova com modo 0600 e preservam arquivo cifrado anterior', async t => {
  const pasta = await mkdtemp(join(tmpdir(), 'med1-tiss-recursos-'));
  t.after(() => rm(pasta, { recursive: true, force: true }));
  const warn = t.mock.method(console, 'warn', () => {});
  let temArquivoCifrado = false;
  const banco = {
    databaseName: 'med1_fixture_recursos',
    collection(nome) {
      if (nome === 'tiss_catalogo_ans') return { findOne: async () => ({ atualizadoEm: new Date() }) };
      if (nome === 'tiss_catalogos_tuss') return { findOne: async () => edicao };
      if (nome === 'tiss_termos_tuss') return { countDocuments: async () => edicao.totalTermos };
      assert.equal(nome, 'tiss_emissoes');
      return { findOne: async () => temArquivoCifrado ? { _id: 'cifrado-sintetico' } : null };
    }
  };
  const perfil = { TISS_DEV_MONGO_HOST: 'teste.invalid', TISS_DEV_XSD_ZIP: join(pasta, 'ausente.zip') };
  const inicial = { PATH: process.env.PATH, TISS_AUTORIZACAO_KEY: Buffer.alloc(32, 13).toString('base64') };
  await prepararRecursosTissDev(banco, perfil, inicial, pasta);
  assert.equal(Buffer.from(inicial.TISS_ARQUIVO_KEY, 'base64').length, 32);
  const [escopo] = await readdir(pasta);
  const arquivo = join(pasta, escopo, 'tiss_arquivo_key');
  assert.deepEqual(await readdir(join(pasta, escopo)), ['tiss_arquivo_key']);
  assert.equal((await stat(arquivo)).mode & 0o777, 0o600);
  const reinicio = { ...inicial, TISS_ARQUIVO_KEY: undefined };
  await prepararRecursosTissDev(banco, perfil, reinicio, pasta);
  assert.equal(reinicio.TISS_ARQUIVO_KEY, inicial.TISS_ARQUIVO_KEY);
  temArquivoCifrado = true;
  const novoDestino = { ...banco, databaseName: 'med1_fixture_recursos_legado' };
  const semChave = { ...inicial, TISS_ARQUIVO_KEY: undefined };
  await prepararRecursosTissDev(novoDestino, perfil, semChave, pasta);
  assert.equal(semChave.TISS_ARQUIVO_KEY, undefined);
  assert.ok(warn.mock.calls.some(({ arguments: args }) => args.join(' ').includes('chave de teste original')));
  assert.ok(warn.mock.calls.every(({ arguments: args }) => !args.join(' ').includes(inicial.TISS_ARQUIVO_KEY)));
});
