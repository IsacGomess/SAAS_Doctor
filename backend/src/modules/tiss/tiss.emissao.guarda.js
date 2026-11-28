const mongoose = require('mongoose');
const { GuardaEmissaoTiss } = require('./tiss.emissao.model.js');
const { ErroTiss } = require('./tiss.service.js');

const opcoesTransacao = {
  readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, readPreference: 'primary'
};

function tocarGuarda(clinicaId, sessaoMongo) {
  return GuardaEmissaoTiss.updateOne({ _id: String(clinicaId) }, { $inc: { revisao: 1 } }, {
    upsert: true, session: sessaoMongo
  });
}

async function gravarRevisaoParaEmissao(modelo, dados) {
  try {
    return await mongoose.connection.transaction(async sessaoMongo => {
      await tocarGuarda(dados.clinicaId, sessaoMongo);
      const [doc] = await modelo.create([dados], { session: sessaoMongo });
      return doc;
    }, opcoesTransacao);
  } catch (erro) {
    if (erro.code !== 20) throw erro;
    // Em modo standalone o fechamento é indisponível para todos os processos.
    const topologia = await mongoose.connection.db.admin().command({ hello: 1 });
    if (topologia.isWritablePrimary === true && !topologia.setName && !topologia.isreplicaset && !topologia.msg) {
      return modelo.create(dados);
    }
    throw new ErroTiss(503, 'TISS_TRANSACAO_INDISPONIVEL', 'A gravação protegida da configuração está indisponível.');
  }
}

module.exports = { tocarGuarda, gravarRevisaoParaEmissao, opcoesTransacao };
