const mongoose = require('mongoose');

const filaLocal = new Map();
const opcoes = { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, readPreference: 'primary' };

async function escreverLocalmente(chave, escrever) {
    const anterior = filaLocal.get(chave) || Promise.resolve();
    const pendente = anterior.then(() => escrever(), () => escrever());
    filaLocal.set(chave, pendente);
    try {
        return await pendente;
    } finally {
        if (filaLocal.get(chave) === pendente) filaLocal.delete(chave);
    }
}

async function escreverNaAgenda(userId, clinicaId, escrever) {
    const chave = clinicaId ? `clinica:${clinicaId}` : `profissional:${userId}`;
    const filtro = { _id: chave };
    const guardas = mongoose.connection.db.collection('guardas_agenda');
    try {
        await guardas.updateOne(filtro, { $setOnInsert: { revisao: 0 } }, {
            upsert: true, writeConcern: { w: 'majority' }
        });
    } catch (erro) {
        // Dois processos podem provisionar o mesmo documento na primeira gravação.
        if (erro.code !== 11000) throw erro;
    }
    const sessao = await mongoose.connection.startSession();
    try {
        return await sessao.withTransaction(async () => {
            // A primeira escrita serializa a checagem de conflito e o agendamento no replica set.
            await guardas.updateOne(filtro, { $inc: { revisao: 1 } }, { session: sessao });
            return escrever(sessao);
        }, opcoes);
    } catch (erro) {
        if (erro.code !== 20) throw erro;
        const topologia = await mongoose.connection.db.admin().command({ hello: 1 });
        if (!topologia.isWritablePrimary || topologia.setName || topologia.isreplicaset || topologia.msg) throw erro;
        return escreverLocalmente(chave, escrever);
    } finally {
        await sessao.endSession();
    }
}

module.exports = escreverNaAgenda;
