const { execFile } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');
const { constants } = require('node:fs');
const { link, lstat, mkdir, mkdtemp, open, rename, rm, writeFile } = require('node:fs/promises');
const { homedir } = require('node:os');
const { join } = require('node:path');
const { promisify } = require('node:util');
const { atualizarOperadorasAns } = require('./tiss.catalogo-ans.js');
const { CatalogoTussTiss, TermoTussTiss } = require('./tiss.models.js');
const { AutorizacaoTiss } = require('./tiss.autorizacao.model.js');
const { EmissaoTiss } = require('./tiss.emissao.model.js');
const { validarXmls } = require('./tiss.xsd.js');
const edicao = require('./tiss.tuss.json');

const executar = promisify(execFile);
const scripts = join(__dirname, '../../../scripts');
const pastaCache = join(__dirname, '../../../.cache', 'tiss-dev');
const versaoXsd = '04.03.00';
const gravacao = { writeConcern: { w: 'majority' }, timeoutMS: 10_000 };
const leitura = { timeoutMS: 10_000 };
const chaves = [
  ['TISS_ARQUIVO_KEY', EmissaoTiss.collection.name, 'arquivoCifrado'],
  ['TISS_AUTORIZACAO_KEY', AutorizacaoTiss.collection.name, 'senhaCifrada']
];

function caminhoPacote(valor, nome) {
  return valor || join(homedir(), 'Downloads', nome);
}

function prepararComPython(script, argumentos, env) {
  return executar('python3', [join(scripts, script), ...argumentos], {
    env: { PATH: env.PATH }, timeout: 15_000, maxBuffer: 8 * 1024 * 1024
  });
}

async function prepararTuss(banco, pacote, env) {
  const repositorio = banco.collection(CatalogoTussTiss.collection.name);
  const termos = banco.collection(TermoTussTiss.collection.name);
  const versao = { versao: edicao.versao, tabela: edicao.tabela };
  const atual = await repositorio.findOne(versao, leitura);
  if (atual && (atual.sha256 !== edicao.sha256 || atual.totalTermos !== edicao.totalTermos)) {
    throw new Error('A edição TUSS publicada tem metadados divergentes.');
  }
  if (atual && await termos.countDocuments(versao, leitura) === edicao.totalTermos) return;

  const { stdout } = await prepararComPython('preparar-tuss22.py', [pacote], env);
  const preparada = JSON.parse(stdout);
  // O script confere o hash oficial e valida códigos, unicidade, vigência e total.
  for (let inicio = 0; inicio < preparada.termos.length; inicio += 1_000) {
    const pagina = preparada.termos.slice(inicio, inicio + 1_000);
    await termos.bulkWrite(pagina.map(termo => ({
      updateOne: { filter: { ...versao, codigo: termo.codigo }, update: { $set: termo }, upsert: true }
    })), gravacao);
  }
  if (await termos.countDocuments(versao, leitura) !== edicao.totalTermos) {
    throw new Error('Quantidade de termos TUSS divergente.');
  }
  await repositorio.updateOne({ ...versao, sha256: edicao.sha256, totalTermos: edicao.totalTermos },
    { $setOnInsert: edicao }, { ...gravacao, upsert: true });
}

async function pastaPrivada(caminho) {
  await mkdir(caminho, { recursive: true, mode: 0o700 });
  const info = await lstat(caminho);
  if (!info.isDirectory() || (info.mode & 0o077) !== 0) throw new Error('Cache TISS deve ser privado.');
}

async function prepararXsd(pacote, cache, env) {
  if (env.TISS_XSD_DIR) return validarXmls(versaoXsd, [], env.TISS_XSD_DIR);
  await pastaPrivada(cache);
  const destino = join(cache, 'xsd-' + versaoXsd);
  const existente = await lstat(destino).catch(erro => {
    if (erro.code !== 'ENOENT') throw erro;
    return null;
  });
  if (!existente) {
    const temporario = await mkdtemp(join(cache, 'xsd-preparo-'));
    try {
      const preparo = join(temporario, 'arquivos');
      await prepararComPython('preparar-xsd-tiss.py', [pacote, preparo], env);
      await rename(preparo, destino).catch(erro => {
        if (!['EEXIST', 'ENOTEMPTY'].includes(erro.code)) throw erro;
      });
    } finally {
      await rm(temporario, { recursive: true, force: true });
    }
  }
  await validarXmls(versaoXsd, [], destino);
  env.TISS_XSD_DIR = destino;
}

function chaveValida(chave) {
  const decodificada = Buffer.from(chave, 'base64');
  return decodificada.length === 32 && decodificada.toString('base64') === chave;
}

async function lerChave(arquivo) {
  const porta = await open(arquivo, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(erro => {
    if (erro.code !== 'ENOENT') throw erro;
    return null;
  });
  if (!porta) return null;
  try {
    const info = await porta.stat();
    if (!info.isFile() || (info.mode & 0o777) !== 0o600 || info.size !== 44) throw new Error('Chave local inválida.');
    const chave = await porta.readFile('utf8');
    if (!chaveValida(chave)) throw new Error('Chave local inválida.');
    return chave;
  } finally {
    await porta.close();
  }
}

async function prepararChave({ banco, cache, env, variavel, colecao, campo }) {
  if (env[variavel] != null) {
    if (!chaveValida(env[variavel])) throw new Error('Chave configurada inválida.');
    return;
  }
  await pastaPrivada(cache);
  const arquivo = join(cache, variavel.toLowerCase());
  let chave = await lerChave(arquivo);
  if (!chave) {
    const cifrado = await banco.collection(colecao).findOne({ [campo]: { $exists: true } }, { ...leitura, projection: { _id: 1 } });
    if (cifrado) throw new Error('Dados cifrados dependem da chave de teste original.');
    const temporario = await mkdtemp(join(cache, 'chave-preparo-'));
    try {
      const preparo = join(temporario, 'chave');
      await writeFile(preparo, randomBytes(32).toString('base64'), { mode: 0o600, flag: 'wx' });
      await link(preparo, arquivo).catch(erro => {
        if (erro.code !== 'EEXIST') throw erro;
      });
      chave = await lerChave(arquivo);
      if (!chave) throw new Error('Não foi possível recuperar a chave local.');
    } finally {
      await rm(temporario, { recursive: true, force: true });
    }
  }
  env[variavel] = chave;
}

async function prepararRecursosTissDev(banco, perfil, env, cache = pastaCache) {
  const host = perfil.TISS_DEV_MONGO_HOST.split(',').map(nome => nome.trim().toLowerCase()).sort().join(',');
  const destino = createHash('sha256').update([host, banco.databaseName].join('\0')).digest('hex');
  const cacheChaves = join(cache, destino);
  const tarefas = [
    [
      atualizarOperadorasAns(banco, { csv: perfil.TISS_DEV_ANS_CSV, forcar: perfil.TISS_DEV_ANS_ATUALIZAR === 'true' }),
      'Atualização do catálogo ANS indisponível. Confira a rede ou TISS_DEV_ANS_CSV. Os registros existentes continuam disponíveis.'
    ],
    [
      prepararTuss(banco, caminhoPacote(perfil.TISS_DEV_TUSS_ZIP, new URL(edicao.fonte).pathname.split('/').at(-1)), env),
      'Confira o ZIP oficial TUSS ' + edicao.versao + ' em Downloads ou TISS_DEV_TUSS_ZIP.'
    ],
    [
      prepararXsd(caminhoPacote(perfil.TISS_DEV_XSD_ZIP, 'PadroTISSComunicao_202511.zip'), cache, env),
      'Confira o ZIP oficial de comunicação em Downloads, TISS_DEV_XSD_ZIP ou TISS_XSD_DIR.'
    ],
    ...chaves.map(([variavel, colecao, campo]) => [
      prepararChave({ banco, cache: cacheChaves, env, variavel, colecao, campo }),
      'Chave local TISS indisponível. Confira o cache privado ou configure a chave de teste original em ' + variavel + '.'
    ])
  ];
  const resultados = await Promise.allSettled(tarefas.map(([tarefa]) => tarefa));
  resultados.forEach((resultado, posicao) => {
    if (resultado.status === 'rejected') console.warn('[TISS dev]', tarefas[posicao][1]);
  });
}

module.exports = { prepararRecursosTissDev };
