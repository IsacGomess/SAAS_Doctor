const mongoose = require('mongoose');
const { GuardaEmissaoTiss } = require('./tiss.emissao.model.js');
const { ErroTiss } = require('./tiss.service.js');

const opcoesTransacao = {
  readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, readPreference: 'primary'
};

async function executarTransacaoEmissao(executar) {
  const sessaoMongo = await mongoose.connection.startSession();
  try {
    // Cada tentativa cria documentos novos. O driver preserva o erro do servidor sem restaurar
    // o __v de subdocumentos estritos, operação que pode mascarar o erro no rollback do Mongoose.
    return await sessaoMongo.withTransaction(executar, opcoesTransacao);
  } finally {
    await sessaoMongo.endSession();
  }
}

function tocarGuarda(clinicaId, sessaoMongo) {
  return GuardaEmissaoTiss.updateOne({ _id: String(clinicaId) }, { $inc: { revisao: 1 } }, {
    upsert: true, session: sessaoMongo
  });
}

async function gravarComGuarda(clinicaId, gravar, { exigeTransacao = false } = {}) {
  try {
    return await executarTransacaoEmissao(async sessaoMongo => {
      await tocarGuarda(clinicaId, sessaoMongo);
      return gravar(sessaoMongo);
    });
  } catch (erro) {
    if (erro.code !== 20) throw erro;
    if (exigeTransacao) {
      throw new ErroTiss(503, 'TISS_TRANSACAO_INDISPONIVEL', 'Esta operação exige transações MongoDB.');
    }
    // Em modo standalone o fechamento é indisponível para todos os processos.
    const topologia = await mongoose.connection.db.admin().command({ hello: 1 });
    if (topologia.isWritablePrimary === true && !topologia.setName && !topologia.isreplicaset && !topologia.msg) {
      return gravar();
    }
    throw new ErroTiss(503, 'TISS_TRANSACAO_INDISPONIVEL', 'A gravação protegida da configuração está indisponível.');
  }
}

function gravarRevisaoParaEmissao(modelo, dados, verificar) {
  return gravarComGuarda(dados.clinicaId, async sessaoMongo => {
    await verificar?.(dados, sessaoMongo);
    if (!sessaoMongo) return modelo.create(dados);
    const [doc] = await modelo.create([dados], { session: sessaoMongo });
    return doc;
  });
}

module.exports = { tocarGuarda, gravarComGuarda, gravarRevisaoParaEmissao, executarTransacaoEmissao };
