const { execFileSync } = require('node:child_process');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const pacote = process.env.TISS_TEST_XSD_ZIP;
const diretorio = process.env.TISS_TEST_XSD_DIR;
const disponivel = Boolean(pacote || diretorio);

// validarXmls confere o SHA-256 de cada arquivo também no diretório já extraído.
async function prepararXsd(t) {
  if (!pacote) return diretorio;
  const pasta = await mkdtemp(join(tmpdir(), 'med1-tiss-xsd-'));
  t.after(() => rm(pasta, { recursive: true, force: true }));
  const destino = join(pasta, 'schema');
  execFileSync('python3', [join(__dirname, '../../scripts/preparar-xsd-tiss.py'), pacote, destino]);
  return destino;
}

module.exports = { disponivel, prepararXsd };
