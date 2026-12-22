const { createHash, randomUUID } = require('node:crypto');
const { constants } = require('node:fs');
const { open } = require('node:fs/promises');
const { get } = require('node:https');
const { OperadoraTiss } = require('./tiss.models.js');

const FONTE_CADOP = 'https://dadosabertos.ans.gov.br/FTP/PDA/operadoras_de_plano_de_saude_ativas/Relatorio_cadop.csv';
const LIMITE_CSV = 2 * 1024 * 1024;
const INTERVALO = 24 * 60 * 60 * 1000;
const TEMPO_BLOQUEIO = 2 * 60 * 1000;
const ORIGEM = 'ANS_CADOP';
const escrita = { writeConcern: { w: 'majority' }, timeoutMS: 20_000 };

function normalizarNomeAns(texto) {
  return texto.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function decodificar(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function* linhasCsv(texto) {
  let linha = [];
  let campo = '';
  let entreAspas = false;
  let fechouAspas = false;

  for (let posicao = 0; posicao < texto.length; posicao += 1) {
    const caractere = texto[posicao];
    if (entreAspas) {
      if (caractere === '"' && texto[posicao + 1] === '"') {
        campo += '"';
        posicao += 1;
      } else if (caractere === '"') {
        entreAspas = false;
        fechouAspas = true;
      } else campo += caractere;
      continue;
    }

    if (caractere === ';' || caractere === '\r' || caractere === '\n') {
      linha.push(campo);
      campo = '';
      fechouAspas = false;
      if (caractere !== ';') {
        if (caractere === '\r' && texto[posicao + 1] === '\n') posicao += 1;
        if (linha.some(conteudo => conteudo.trim())) yield linha;
        linha = [];
      }
      continue;
    }
    if (fechouAspas) {
      if (caractere !== ' ' && caractere !== '\t') throw new Error('Campo CSV com aspas inválidas.');
      continue;
    }
    if (caractere === '"' && campo === '') entreAspas = true;
    else campo += caractere;
  }
  if (entreAspas) throw new Error('Campo CSV incompleto.');
  linha.push(campo);
  if (linha.some(conteudo => conteudo.trim())) yield linha;
}

function lerCatalogoAns(bytes) {
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > LIMITE_CSV) throw new Error('Tamanho do CSV inválido.');
  const linhas = linhasCsv(decodificar(bytes));
  const { value: cabecalho } = linhas.next();
  const colunas = cabecalho?.map(titulo => normalizarNomeAns(titulo).replaceAll(' ', '_'));
  const registro = colunas?.findIndex(coluna => coluna === 'registro_operadora' || coluna === 'registro_ans') ?? -1;
  const social = colunas?.indexOf('razao_social') ?? -1;
  const fantasia = colunas?.indexOf('nome_fantasia') ?? -1;
  if (registro < 0 || social < 0 || fantasia < 0 || new Set(colunas).size !== colunas.length) {
    throw new Error('Cabeçalho CADOP não reconhecido.');
  }

  const operadoras = new Map();
  for (const linha of linhas) {
    if (linha.length !== colunas.length) throw new Error('Linha CADOP incompleta.');
    const numero = linha[registro].trim();
    const razaoSocial = linha[social].replace(/\s+/g, ' ').trim();
    const nomeFantasia = linha[fantasia].replace(/\s+/g, ' ').trim();
    if (!/^\d{1,6}$/.test(numero) || /^0+$/.test(numero) || !razaoSocial) throw new Error('Identificação CADOP inválida.');
    const registroAns = numero.padStart(6, '0');
    if (operadoras.has(registroAns)) throw new Error('Registro ANS repetido no CSV.');
    const nome = (nomeFantasia || razaoSocial).slice(0, 150);
    const nomeBusca = normalizarNomeAns([nomeFantasia, razaoSocial].join(' ')).slice(0, 400);
    operadoras.set(registroAns, { registroAns, nome, nomeBusca });
  }
  if (!operadoras.size) throw new Error('Catálogo CADOP vazio.');
  return [...operadoras.values()];
}

function baixarCatalogoAns(solicitar = get) {
  return new Promise((resolve, reject) => {
    const requisicao = solicitar(FONTE_CADOP, { rejectUnauthorized: true, signal: AbortSignal.timeout(5_000) }, resposta => {
      resposta.on('error', reject);
      if (resposta.statusCode !== 200 || !/^text\/csv(?:\s*;|$)/i.test(resposta.headers['content-type'] ?? '')) {
        resposta.destroy();
        reject(new Error('Resposta inesperada do CADOP.'));
        return;
      }
      const partes = [];
      let total = 0;
      resposta.on('data', parte => {
        total += parte.length;
        if (total > LIMITE_CSV) resposta.destroy(new Error('CSV CADOP excede o limite.'));
        else partes.push(parte);
      });
      resposta.once('end', () => resolve(Buffer.concat(partes)));
    });
    requisicao.once('error', reject);
  });
}

async function lerCsvLocal(caminho) {
  const arquivo = await open(caminho, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = await arquivo.stat();
    if (!info.isFile() || info.size > LIMITE_CSV) throw new Error('Informe um arquivo CSV CADOP local válido.');
    const bytes = Buffer.alloc(info.size + 1);
    const { bytesRead } = await arquivo.read(bytes, 0, bytes.length, 0);
    if (bytesRead !== info.size) throw new Error('O arquivo CSV CADOP foi alterado durante a leitura.');
    return bytes.subarray(0, bytesRead);
  } finally {
    await arquivo.close();
  }
}

async function atualizarOperadorasAns(banco, { csv, forcar = false, baixar = baixarCatalogoAns, agora = new Date() } = {}) {
  const controle = banco.collection('tiss_catalogo_ans');
  const filtro = { _id: 'cadop-ativas' };
  const validade = new Date(agora.getTime() - INTERVALO);
  const anterior = await controle.findOne(filtro, { projection: { atualizadoEm: 1 }, timeoutMS: 10_000 });
  if (!forcar && !csv && anterior?.atualizadoEm > validade) return false;
  const bloqueio = randomUUID();
  const disponivel = { ...filtro, $or: [{ bloqueioAte: { $exists: false } }, { bloqueioAte: { $lt: agora } }] };
  const obtido = await controle.findOneAndUpdate(disponivel, {
    $set: { bloqueio, bloqueioAte: new Date(agora.getTime() + TEMPO_BLOQUEIO) }
  }, { ...escrita, upsert: true, returnDocument: 'after' }).catch(erro => {
    if (erro.code !== 11000) throw erro;
    return null;
  });
  if (!obtido) return false;

  const escopo = { ...filtro, bloqueio };
  try {
    if (!forcar && !csv && obtido.atualizadoEm > validade) return false;
    const bytes = csv ? await lerCsvLocal(csv) : await baixar();
    const operadoras = lerCatalogoAns(bytes);
    const totalAnterior = obtido.total ?? 0;
    if (operadoras.length < Math.max(500, totalAnterior * 0.8)) throw new Error('Relatório CADOP incompleto.');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (sha256 !== obtido.sha256) {
      const colecao = banco.collection(OperadoraTiss.collection.name);
      await colecao.bulkWrite(operadoras.map(({ registroAns, nome, nomeBusca }) => ({
        updateOne: {
          filter: { registroAns },
          update: { $set: { nome, nomeBusca, ativa: true, origem: ORIGEM } },
          upsert: true
        }
      })), escrita);
      await colecao.updateMany({
        origem: ORIGEM, ativa: true, registroAns: { $nin: operadoras.map(({ registroAns }) => registroAns) }
      }, { $set: { ativa: false } }, escrita);
    }
    await controle.updateOne(escopo, {
      $set: { atualizadoEm: agora, sha256, total: operadoras.length, fonte: FONTE_CADOP }
    }, escrita);
    return true;
  } finally {
    await controle.updateOne(escopo, { $unset: { bloqueio: '', bloqueioAte: '' } }, escrita).catch(() => {});
  }
}

module.exports = { FONTE_CADOP, normalizarNomeAns, lerCatalogoAns, baixarCatalogoAns, atualizarOperadorasAns };
