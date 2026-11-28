const { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const { ErroTiss } = require('./tiss.service.js');

const validadePreviaMs = 15 * 60 * 1000;
const sha256 = valor => createHash('sha256').update(valor).digest('hex');

function chave(rotulo) {
  const valor = process.env.TISS_ARQUIVO_KEY ?? '';
  const raiz = Buffer.from(valor, 'base64');
  if (raiz.length !== 32 || raiz.toString('base64') !== valor) {
    throw new ErroTiss(503, 'TISS_CHAVE_ARQUIVO_INDISPONIVEL', 'Configuração de arquivo TISS indisponível.');
  }
  return createHmac('sha256', raiz).update('MED1 TISS emissao v1 ' + rotulo).digest();
}

function assinaturaPrevia({ clinicaId, usuarioId }, conteudo) {
  return createHmac('sha256', chave('previa')).update(JSON.stringify([clinicaId, usuarioId, conteudo])).digest();
}

function impressao(rotulo, conteudo) {
  return createHmac('sha256', chave(rotulo)).update(JSON.stringify(conteudo)).digest('hex');
}

function criarTokenPrevia(contexto, digest, agora) {
  const conteudo = String(agora.getTime() + validadePreviaMs) + '.' + digest;
  return conteudo + '.' + assinaturaPrevia(contexto, conteudo).toString('hex');
}

function persistenciaToken(contexto, token) {
  if (typeof token !== 'string' || !/^\d{13,16}\.[0-9a-f]{64}\.[0-9a-f]{64}$/.test(token)) {
    throw new ErroTiss(409, 'TISS_PREVIA_INVALIDA', 'Solicite uma nova previsão para esta emissão.');
  }
  const [prazo, digest, assinatura] = token.split('.');
  if (!timingSafeEqual(Buffer.from(assinatura, 'hex'), assinaturaPrevia(contexto, prazo + '.' + digest))) {
    throw new ErroTiss(409, 'TISS_PREVIA_INVALIDA', 'Solicite uma nova previsão para esta emissão.');
  }
  return { prazo: Number(prazo), digest };
}

function validarTokenPrevia(contexto, token, agora) {
  const { prazo, digest } = persistenciaToken(contexto, token);
  if (prazo <= agora.getTime()) throw new ErroTiss(409, 'TISS_PREVIA_EXPIRADA', 'A previsão expirou.');
  return digest;
}

function aad({ _id, clinicaId }) {
  return Buffer.from(JSON.stringify([String(_id), String(clinicaId), 1]));
}

function selarArquivo(identidade, conteudo) {
  const nonce = randomBytes(12);
  const cifra = createCipheriv('aes-256-gcm', chave('arquivo'), nonce);
  cifra.setAAD(aad(identidade));
  const dados = Buffer.concat([cifra.update(JSON.stringify(conteudo), 'utf8'), cifra.final()]);
  return { versao: 1, nonce: nonce.toString('base64'), tag: cifra.getAuthTag().toString('base64'), dados };
}

function abrirArquivo(doc) {
  const segredo = chave('arquivo');
  try {
    const { versao, nonce, tag, dados } = doc.arquivoCifrado;
    if (versao !== 1) throw new Error('Versão de arquivo desconhecida.');
    const cifrados = Buffer.isBuffer(dados) ? dados : Buffer.from(dados.value());
    const cifra = createDecipheriv('aes-256-gcm', segredo, Buffer.from(nonce, 'base64'));
    cifra.setAAD(aad(doc));
    cifra.setAuthTag(Buffer.from(tag, 'base64'));
    return JSON.parse(cifra.update(cifrados, undefined, 'utf8') + cifra.final('utf8'));
  } catch {
    throw new ErroTiss(503, 'TISS_ARQUIVO_INDISPONIVEL', 'Arquivo TISS indisponível para leitura.');
  }
}

module.exports = { sha256, impressao, criarTokenPrevia, validarTokenPrevia, selarArquivo, abrirArquivo };
