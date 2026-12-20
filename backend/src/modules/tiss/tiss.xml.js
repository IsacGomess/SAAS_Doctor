const { createHash } = require('node:crypto');
const { ErroTiss } = require('./tiss.service.js');

const NS = 'http://www.ans.gov.br/padroes/tiss/schemas';
const PADROES = Object.freeze({ '04.03.00': '4.03.00' });
const CENTAVOS_MAX = 9_999_999_999;
const latin1 = /^[\x09\x0a\x0d\x20-\xff]*$/;

function textoTiss(valor) {
  const texto = String(valor);
  if (!latin1.test(texto)) {
    throw new ErroTiss(422, 'TISS_XML_CARACTERE', 'Há caracteres incompatíveis com ISO-8859-1.');
  }
  return texto;
}

function hashTiss(valores) {
  return createHash('md5').update(valores.map(textoTiss).join(''), 'latin1').digest('hex');
}

function decimal(centavos) {
  if (!Number.isSafeInteger(centavos) || centavos < 0 || centavos > CENTAVOS_MAX) {
    throw new ErroTiss(422, 'TISS_VALOR_FORA_DA_FAIXA', 'Valor fora da faixa do padrão TISS.');
  }
  return String(Math.trunc(centavos / 100)) + '.' + String(centavos % 100).padStart(2, '0');
}

function escrever([nome, dados], valores) {
  if (dados === undefined || dados === null) return '';
  let corpo;
  if (Array.isArray(dados)) corpo = dados.map(no => escrever(no, valores)).join('');
  else {
    const texto = textoTiss(dados);
    valores.push(texto);
    corpo = texto.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\r', '&#13;');
  }
  return '<ans:' + nome + '>' + corpo + '</ans:' + nome + '>';
}

function contratado(campo, codigo) {
  return [campo, [['codigoPrestadorNaOperadora', codigo]]];
}

function equipe({ grauPart, codigoPrestador, cpf, nome, conselho, numeroConselho, uf, cbo }) {
  return ['equipeSadt', [
    ['grauPart', grauPart],
    cpf ? ['codProfissional', [['cpfContratado', cpf]]] : contratado('codProfissional', codigoPrestador),
    ['nomeProf', nome],
    ['conselho', conselho], ['numeroConselhoProfissional', numeroConselho], ['UF', uf], ['CBOS', cbo]
  ]];
}

function procedimento(item, ordem) {
  const valor = decimal(item.valorCentavos);
  return ['procedimentoExecutado', [
    ['sequencialItem', ordem + 1], ['dataExecucao', item.dataRealizacao],
    ['horaInicial', item.horaInicial], ['horaFinal', item.horaFinal],
    ['procedimento', [['codigoTabela', '22'], ['codigoProcedimento', item.codigoTuss], ['descricaoProcedimento', item.descricao]]],
    ['quantidadeExecutada', item.quantidade], ['viaAcesso', item.viaAcesso], ['tecnicaUtilizada', item.tecnicaUtilizada],
    ['reducaoAcrescimo', '1.00'], ['valorUnitario', valor], ['valorTotal', valor],
    ...(item.equipe ?? []).map(equipe)
  ]];
}

function guiaSadt(guia, registroAns) {
  const { autorizacao, solicitante, contexto } = guia;
  const valor = decimal(guia.totalCentavos);
  return ['guiaSP-SADT', [
    ['cabecalhoGuia', [['registroANS', registroAns], ['numeroGuiaPrestador', guia.numero],
      ['guiaPrincipal', contexto.guiaPrincipal]]],
    ['dadosAutorizacao', autorizacao && [
      ['numeroGuiaOperadora', contexto.omitirNumeroGuiaOperadora ? undefined : autorizacao.numeroGuia], ['dataAutorizacao', autorizacao.data],
      ['senha', autorizacao.senha], ['dataValidadeSenha', autorizacao.validadeSenha],
      ['ausenciaCodValidacao', contexto.ausenciaCodValidacao], ['codValidacao', contexto.codValidacao]
    ]],
    ['dadosBeneficiario', [['numeroCarteira', guia.carteira], ['atendimentoRN', contexto.atendimentoRN], ['tipoIdent', contexto.tipoIdent]]],
    ['dadosSolicitante', [
      contratado('contratadoSolicitante', solicitante.codigoPrestador), ['nomeContratadoSolicitante', solicitante.nomeContratado],
      ['profissionalSolicitante', [
        ['nomeProfissional', solicitante.nome], ['conselhoProfissional', solicitante.conselho],
        ['numeroConselhoProfissional', solicitante.numeroConselho], ['UF', solicitante.uf], ['CBOS', solicitante.cbo]
      ]]
    ]],
    ['dadosSolicitacao', [
      ['dataSolicitacao', contexto.dataSolicitacao], ['caraterAtendimento', contexto.caraterAtendimento],
      ['indicacaoClinica', contexto.indicacaoClinica], ['indCobEspecial', contexto.indCobEspecial]
    ]],
    ['dadosExecutante', [contratado('contratadoExecutante', guia.codigoPrestador), ['CNES', guia.cnes]]],
    ['dadosAtendimento', [
      ['tipoAtendimento', contexto.tipoAtendimento], ['indicacaoAcidente', contexto.indicacaoAcidente],
      ['tipoConsulta', contexto.tipoConsulta], ['regimeAtendimento', contexto.regimeAtendimento]
    ]],
    ['procedimentosExecutados', guia.itens.map(procedimento)],
    ['valorTotal', [['valorProcedimentos', valor], ['valorTotalGeral', valor]]]
  ]];
}

function gerarXml({ numero, data, hora, perfil, guias }) {
  const { comunicacao, codigoPrestador, registroAns } = perfil;
  if (!Object.hasOwn(PADROES, comunicacao)) {
    throw new ErroTiss(422, 'TISS_VERSAO_XML_INDISPONIVEL', 'Versão de comunicação sem motor de emissão.');
  }
  if (!guias.length || guias.length > 100 || guias.some(guia => !guia.itens.length)) {
    throw new ErroTiss(422, 'TISS_LOTE_ESTRUTURA', 'O lote deve conter de 1 a 100 guias com procedimentos.');
  }
  const valores = [];
  const cabecalho = ['cabecalho', [
    ['identificacaoTransacao', [
      ['tipoTransacao', 'ENVIO_LOTE_GUIAS'], ['sequencialTransacao', numero],
      ['dataRegistroTransacao', data], ['horaRegistroTransacao', hora]
    ]],
    ['origem', [contratado('identificacaoPrestador', codigoPrestador)]],
    ['destino', [['registroANS', registroAns]]], ['Padrao', PADROES[comunicacao]]
  ]];
  const lote = ['prestadorParaOperadora', [['loteGuias', [
    ['numeroLote', numero], ['guiasTISS', guias.map(guia => guiaSadt(guia, registroAns))]
  ]]]];
  const corpo = escrever(cabecalho, valores) + escrever(lote, valores);
  const md5 = hashTiss(valores);
  const xml = '<?xml version="1.0" encoding="ISO-8859-1"?>' +
    '<ans:mensagemTISS xmlns:ans="' + NS + '">' + corpo +
    '<ans:epilogo><ans:hash>' + md5 + '</ans:hash></ans:epilogo></ans:mensagemTISS>';
  const bytes = Buffer.from(xml, 'latin1');
  return { bytes, md5, sha256: createHash('sha256').update(bytes).digest('hex') };
}

module.exports = { gerarXml, hashTiss, textoTiss, PADROES, CENTAVOS_MAX };
