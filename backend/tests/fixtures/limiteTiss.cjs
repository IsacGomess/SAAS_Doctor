const { appendFileSync } = require('node:fs');
const { readFile } = require('node:fs/promises');
const assert = require('node:assert/strict');

function observarLimitador(limitador, registrar) {
  return async (req, res, next) => {
    let continuou = false;
    function medir(bloqueada) {
      if (!req.rateLimit) return;
      const { key, used, limit, remaining, resetTime } = req.rateLimit;
      registrar({
        chave: key === '127.0.0.1' ? key : 'fora-do-loopback-esperado',
        endpoint: req.method + ' ' + req.baseUrl + req.path.replace(
          /\/(?:[\da-f]{24}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}|\d{12})(?=\/|$)/gi, '/:id'
        ),
        usadas: used, limite: limit, restantes: remaining, reiniciaEm: resetTime?.toISOString(), bloqueada
      });
    }
    await limitador(req, res, (...args) => {
      continuou = true;
      // Outros limitadores, como o de login, podem substituir req.rateLimit depois do next.
      medir(false);
      return next(...args);
    });
    if (!continuou) medir(res.statusCode === 429);
  };
}

async function lerConsumoLimite(arquivo) {
  const linhas = (await readFile(arquivo, 'utf8')).trim().split('\n').filter(Boolean).map(linha => JSON.parse(linha));
  assert.ok(linhas.length, 'O coletor do rate limit não registrou nenhuma requisição.');
  const porEndpoint = {};
  for (const [indice, linha] of linhas.entries()) {
    for (const campo of ['usadas', 'limite', 'restantes']) {
      assert.ok(Number.isSafeInteger(linha[campo]) && linha[campo] >= (campo === 'restantes' ? 0 : 1),
        `Métrica do rate limit ausente ou inválida na linha ${indice + 1}: ${campo}.`);
    }
    assert.equal(linha.restantes, Math.max(linha.limite - linha.usadas, 0),
      `Margem do rate limit inconsistente na linha ${indice + 1}.`);
    porEndpoint[linha.endpoint] = (porEndpoint[linha.endpoint] ?? 0) + 1;
  }
  const { usadas, limite, restantes } = linhas.reduce((maior, linha) => linha.usadas > maior.usadas ? linha : maior);
  return {
    registros: linhas.length, usadas, limite, restantes,
    chaves: [...new Set(linhas.map(linha => linha.chave))],
    janelas: new Set(linhas.map(linha => linha.reiniciaEm)).size,
    bloqueadas: linhas.filter(linha => linha.bloqueada).length,
    porEndpoint
  };
}

const arquivo = process.env.TISS_E2E_CONTADOR_ARQUIVO;
if (arquivo) {
  const middleware = require('../../src/middlewares/rate-limit.js');
  middleware.generalLimiter = observarLimitador(middleware.generalLimiter, linha => {
    appendFileSync(arquivo, JSON.stringify(linha) + '\n', { mode: 0o600 });
  });
}

module.exports = { lerConsumoLimite, observarLimitador };
