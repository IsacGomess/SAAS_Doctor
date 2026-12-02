const net = require('node:net');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtemp, realpath, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const mongoose = require('mongoose');

function portaLocal() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}

async function instanciarMongo(t, { replicaSet } = {}) {
  const porta = await portaLocal();
  const pasta = await realpath(await mkdtemp(join(tmpdir(), 'med1-tiss-mongod-')));
  const args = [
    '--dbpath', pasta, '--bind_ip', '127.0.0.1', '--port', String(porta), '--nounixsocket', '--quiet'
  ];
  if (replicaSet) args.push('--replSet', 'med1TissFixture', '--oplogSize', '64');
  const child = spawn('mongod', args, { stdio: 'ignore' });
  let erroProcesso;
  child.once('error', erro => { erroProcesso = erro; });
  const encerrado = new Promise(resolve => child.once('close', resolve));
  t.after(async () => {
    try {
      await mongoose.disconnect();
    } finally {
      if (child.pid && child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
      const prazo = setTimeout(() => child.kill('SIGKILL'), 5_000).unref();
      try {
        await encerrado;
      } finally {
        clearTimeout(prazo);
        await rm(pasta, { recursive: true, force: true });
      }
    }
  });

  const uri = 'mongodb://127.0.0.1:' + porta + '/med1_tiss_fixture?directConnection=true';
  const options = { serverSelectionTimeoutMS: 400, autoCreate: false, autoIndex: false };
  const limite = Date.now() + 12_000;
  while (Date.now() < limite) {
    if (erroProcesso) throw erroProcesso;
    if (child.exitCode !== null) throw new Error('mongod descartável saiu antes da verificação.');
    try {
      await mongoose.connect(uri, options);
    } catch (error) {
      if (error.name !== 'MongooseServerSelectionError') throw error;
      await sleep(150);
      continue;
    }
    const admin = mongoose.connection.db.admin();
    const opts = await admin.command({ getCmdLineOpts: 1 });
    assert.equal(await realpath(opts.parsed.storage.dbPath), pasta);
    assert.equal(opts.parsed.net.bindIp, '127.0.0.1');
    assert.equal(opts.parsed.net.port, porta);
    assert.equal(mongoose.connection.name, 'med1_tiss_fixture');
    if (replicaSet) {
      assert.equal(opts.parsed.replication.replSetName ?? opts.parsed.replication.replSet, 'med1TissFixture');
      await admin.command({ replSetInitiate: { _id: 'med1TissFixture', members: [{ _id: 0, host: '127.0.0.1:' + porta }] } });
      for (let tentativa = 0; tentativa < 60; tentativa += 1) {
        if ((await admin.command({ hello: 1 })).isWritablePrimary) return uri;
        await sleep(150);
      }
      throw new Error('O replica set descartável não elegeu um primário.');
    }
    return uri;
  }
  throw new Error('A instância descartável não ficou disponível.');
}

module.exports = { portaLocal, instanciarMongo };
