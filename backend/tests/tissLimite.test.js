const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { lerConsumoLimite, observarLimitador } = require('./fixtures/limiteTiss.cjs');
const { generalLimiter } = require('../src/middlewares/rate-limit.js');

test('duas sessões no mesmo IP compartilham o contador geral real até o primeiro 429', async t => {
  const medidas = [];
  const observar = observarLimitador(generalLimiter, linha => medidas.push(linha));
  for (let numero = 1; numero <= 501; numero++) {
    const req = {
      method: numero % 2 ? 'GET' : 'POST', ip: '127.0.0.1', headers: {}, app: { get: () => 1 },
      baseUrl: '/api', path: numero % 2 ? '/tiss/lotes' : '/users/login',
      cookies: { accessToken: numero % 2 ? 'sessao-sintetica-1' : 'sessao-sintetica-2' }
    };
    const res = {
      statusCode: 200, setHeader() {}, status(codigo) { this.statusCode = codigo; return this; }, send() {}
    };
    await observar(req, res, () => {
      // O limitador de login, quando executado a seguir, pode sobrescrever este campo.
      req.rateLimit = { limit: 20 };
    });
    assert.equal(res.statusCode, numero <= 500 ? 200 : 429);
  }
  assert.equal(medidas.length, 501);
  assert.deepEqual(medidas.slice(-2).map(({ chave, usadas, restantes, bloqueada, limite }) =>
    [chave, usadas, restantes, bloqueada, limite]), [
    ['127.0.0.1', 500, 0, false, 500],
    ['127.0.0.1', 501, 0, true, 500]
  ]);
  assert.equal(new Set(medidas.map(item => item.reiniciaEm)).size, 1);
  assert.equal(medidas[0].endpoint, 'GET /api/tiss/lotes');

  const pasta = await mkdtemp(join(tmpdir(), 'med1-contador-'));
  t.after(() => rm(pasta, { recursive: true, force: true }));
  const arquivo = join(pasta, 'contador.ndjson');
  // Respostas bloqueadas e chamadas aceitas podem ser registradas em ordem diferente.
  const foraDeOrdem = [medidas[0], ...medidas.slice(1).toReversed()];
  await writeFile(arquivo, foraDeOrdem.map(linha => JSON.stringify(linha)).join('\n'));
  assert.deepEqual(await lerConsumoLimite(arquivo), {
    registros: 501, usadas: 501, limite: 500, restantes: 0,
    chaves: ['127.0.0.1'], janelas: 1, bloqueadas: 1,
    porEndpoint: { 'GET /api/tiss/lotes': 251, 'POST /api/users/login': 250 }
  });
});

test('o resumo rejeita métricas ausentes e uma coleta vazia', async t => {
  const pasta = await mkdtemp(join(tmpdir(), 'med1-contador-invalido-'));
  t.after(() => rm(pasta, { recursive: true, force: true }));
  const arquivo = join(pasta, 'contador.ndjson');
  const medida = { endpoint: 'GET /api/tiss/lotes', usadas: 1, limite: 500, restantes: 499 };
  for (const campo of ['usadas', 'limite', 'restantes']) {
    await writeFile(arquivo, JSON.stringify({ ...medida, [campo]: undefined }) + '\n');
    await assert.rejects(lerConsumoLimite(arquivo), { message: new RegExp('linha 1: ' + campo) });
  }
  await writeFile(arquivo, JSON.stringify({ ...medida, restantes: 498 }) + '\n');
  await assert.rejects(lerConsumoLimite(arquivo), /Margem do rate limit inconsistente/);
  await writeFile(arquivo, '');
  await assert.rejects(lerConsumoLimite(arquivo), /não registrou nenhuma requisição/);
});
