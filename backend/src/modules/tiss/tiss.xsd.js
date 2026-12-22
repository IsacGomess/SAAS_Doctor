const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { ErroTiss } = require('./tiss.service.js');
const manifesto = require('./tiss.xsd.json');

const xmllint = process.env.RENDER === 'true'
  ? join(__dirname, '../../../.render-bin/xmllint')
  : 'xmllint';

const LIMITE_XML = 4 * 1024 * 1024;

function falhaXsd() {
  return new ErroTiss(503, 'TISS_XSD_INDISPONIVEL', 'Validador XSD oficial indisponível.');
}

function validarBytes(bytes, xsd) {
  return new Promise((resolve, reject) => {
    const child = execFile(xmllint, ['--nonet', '--noout', '--schema', xsd, '-'], {
      env: { PATH: process.env.PATH }, timeout: 5000, maxBuffer: 16 * 1024
    }, error => {
      if (!error) return resolve();
      if (error.killed || typeof error.code !== 'number' || ![3, 4].includes(error.code)) return reject(falhaXsd());
      return reject(new ErroTiss(422, 'TISS_XML_XSD_INVALIDO', 'XML incompatível com o XSD oficial da versão.'));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(bytes);
  });
}

async function lerArquivoVerificado(diretorio, nome, sha) {
  const bytes = await readFile(join(diretorio, nome)).catch(() => { throw falhaXsd(); });
  if (createHash('sha256').update(bytes).digest('hex') !== sha) throw falhaXsd();
  return bytes;
}

async function lerCbosOficiais(versao, diretorio = process.env.TISS_XSD_DIR) {
  if (!diretorio) return null;
  const spec = Object.hasOwn(manifesto, versao) && manifesto[versao];
  if (!spec?.tiposSimples) throw falhaXsd();
  const arquivo = await lerArquivoVerificado(diretorio, spec.tiposSimples, spec.arquivos[spec.tiposSimples]);
  const bloco = arquivo.toString('latin1').match(/<simpleType name="dm_CBOS">([\s\S]*?)<\/simpleType>/)?.[1];
  const enumeracoes = (bloco ?? '').matchAll(/<enumeration value="(\d{6})"\s*\/>/g);
  const cbos = new Set(Array.from(enumeracoes, ([, codigo]) => codigo));
  if (!cbos.size) throw falhaXsd();
  return cbos;
}

async function validarXmls(versao, documentos, diretorio = process.env.TISS_XSD_DIR) {
  const spec = Object.hasOwn(manifesto, versao) && manifesto[versao];
  if (!spec || !diretorio) throw falhaXsd();
  const arquivos = await Promise.all(Object.entries(spec.arquivos).map(async ([nome, sha]) =>
    [nome, await lerArquivoVerificado(diretorio, nome, sha)]));

  const pasta = await mkdtemp(join(tmpdir(), 'med1-tiss-xsd-')).catch(() => { throw falhaXsd(); });
  try {
    // O validador recebe cópias privadas dos bytes conferidos.
    await Promise.all(arquivos.map(([nome, bytes]) => writeFile(join(pasta, nome), bytes, { mode: 0o600 })));
    for (const bytes of documentos) {
      if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > LIMITE_XML || /<!DOCTYPE|<!ENTITY/i.test(bytes.toString('latin1'))) {
        throw new ErroTiss(422, 'TISS_XML_CONTEUDO_INVALIDO', 'XML excede os limites ou contém marcação proibida.');
      }
      await validarBytes(bytes, join(pasta, spec.raiz));
    }
  } finally {
    await rm(pasta, { recursive: true, force: true });
  }
}

module.exports = { lerCbosOficiais, validarXmls, LIMITE_XML };
