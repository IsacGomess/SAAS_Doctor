const { join } = require('node:path');
const dotenv = require('dotenv');
const { lerPerfilTissDev, prepararTissDev, ErroTissDev } = require('./modules/tiss/tiss.dev.js');

dotenv.config({ quiet: true });

async function iniciar() {
  const perfil = lerPerfilTissDev(join(__dirname, '../.env.tiss.local'));
  let clienteMongo;
  if (perfil) {
    process.env.NODE_ENV ??= 'development';
    const { prepararRecursosTissDev } = require('./modules/tiss/tiss.dev-recursos.js');
    clienteMongo = await prepararTissDev(perfil, process.env, prepararRecursosTissDev);
    process.env.TISS_ENABLED = 'true';
    console.log('[TISS dev] Habilitado para a conta de teste configurada.');
  }
  return require('./server.js').startServer({ clienteMongo });
}

iniciar().catch(erro => {
  const mensagem = erro instanceof ErroTissDev ? erro.message : 'Falha ao iniciar o ambiente de desenvolvimento.';
  console.error('[TISS dev]', mensagem);
  process.exitCode = 1;
});
