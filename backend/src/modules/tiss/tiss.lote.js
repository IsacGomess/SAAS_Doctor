const { gerarXml } = require('./tiss.xml.js');
const { LIMITE_XML } = require('./tiss.xsd.js');
const { ErroTiss } = require('./tiss.service.js');
const { sha256 } = require('./tiss.arquivo.js');

const tabelaCrc32 = Uint32Array.from({ length: 256 }, (_, byte) => {
  let crc = byte;
  for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  return crc;
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = tabelaCrc32[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function arquivoZip(nome, xml) {
  const nomeBytes = Buffer.from(nome, 'ascii');
  const checksum = crc32(xml);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(33, 12);
  local.writeUInt32LE(checksum, 14);
  local.writeUInt32LE(xml.length, 18);
  local.writeUInt32LE(xml.length, 22);
  local.writeUInt16LE(nomeBytes.length, 26);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(33, 14);
  central.writeUInt32LE(checksum, 16);
  central.writeUInt32LE(xml.length, 20);
  central.writeUInt32LE(xml.length, 24);
  central.writeUInt16LE(nomeBytes.length, 28);

  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0);
  fim.writeUInt16LE(1, 8);
  fim.writeUInt16LE(1, 10);
  fim.writeUInt32LE(central.length + nomeBytes.length, 12);
  fim.writeUInt32LE(local.length + nomeBytes.length + xml.length, 16);
  return Buffer.concat([local, nomeBytes, xml, central, nomeBytes, fim]);
}

function materializarLote(numero, guias, perfil, horario) {
  const xml = gerarXml({ numero, guias, perfil, ...horario });
  const nomeBase = 'TISS_' + numero;
  const formato = perfil.formatoRemessa;
  const arquivo = formato === 'zip' ? arquivoZip(nomeBase + '.xml', xml.bytes) : xml.bytes;
  const competencias = [...new Set(guias.flatMap(guia => guia.itens.map(item => item.dataRealizacao.slice(0, 7))))].sort();
  const metadados = {
    numero, comunicacao: perfil.comunicacao, registroAns: perfil.registroAns, codigoContrato: perfil.codigoContrato,
    contratoVersao: perfil.contratoVersao, formato, competencias, quantidadeGuias: guias.length,
    valorCentavos: guias.reduce((valor, guia) => valor + guia.totalCentavos, 0),
    md5: xml.md5, sha256: xml.sha256, bytes: xml.bytes.length, arquivoSha256: sha256(arquivo), arquivoBytes: arquivo.length
  };
  return { perfil, guias, metadados, xml: xml.bytes, arquivo };
}

function dividirLotes(guias, horario, inicio = 1) {
  let proximo = inicio;
  const numerar = casas => String(proximo++).padStart(casas, '0');
  const grupos = new Map();
  for (const original of guias) {
    const p = original.perfil;
    const chave = JSON.stringify([
      p.registroAns, p.codigoPrestador, p.entidadeId, p.unidadeId, p.codigoContrato, p.contratoVersao,
      p.comunicacao, p.formatoRemessa, original.competencia, p.separarSeriados ? original.seriado : null
    ]);
    const numerada = { ...original, numero: numerar(20) };
    if (grupos.has(chave)) grupos.get(chave).push(numerada);
    else grupos.set(chave, [numerada]);
  }

  const lotes = [];
  for (const grupo of grupos.values()) {
    const { perfil } = grupo[0];
    const limiteGuias = Math.min(50, perfil.limiteGuias);
    const limiteBytes = Math.min(LIMITE_XML, perfil.limiteArquivoBytes ?? LIMITE_XML);
    let atual;
    for (const guia of grupo) {
      if (atual && atual.guias.length < limiteGuias) {
        const expandido = materializarLote(atual.metadados.numero, [...atual.guias, guia], perfil, horario);
        if (expandido.arquivo.length <= limiteBytes) {
          atual = expandido;
          continue;
        }
      }
      if (atual) lotes.push(atual);
      atual = materializarLote(numerar(12), [guia], perfil, horario);
      if (atual.arquivo.length > limiteBytes) {
        const erro = new ErroTiss(422, 'TISS_GUIA_EXCEDE_LIMITE_ARQUIVO', 'Uma guia excede o limite de arquivo do contrato.');
        erro.limiteArquivo = {
          autorizacaoId: guia.autorizacaoId, codigoContrato: perfil.codigoContrato, contratoVersao: perfil.contratoVersao,
          formato: atual.metadados.formato, arquivoBytes: atual.arquivo.length, limiteBytes,
          limiteDoSistema: limiteBytes === LIMITE_XML
        };
        throw erro;
      }
    }
    if (atual) lotes.push(atual);
  }
  return lotes;
}

module.exports = { dividirLotes };
