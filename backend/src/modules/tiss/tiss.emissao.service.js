const mongoose = require('mongoose');
const { BSON } = require('mongodb');
const { ErroExecucao, resguardarAssinaturaParaEmissao } = require('../patients/execucao.service.js');
const { AutorizacaoTiss } = require('./tiss.autorizacao.model.js');
const { EmissaoTiss, SequenciaEmissaoTiss } = require('./tiss.emissao.model.js');
const { tocarGuarda, executarTransacaoEmissao } = require('./tiss.emissao.guarda.js');
const { ErroTiss, verificarIndicesUnicos } = require('./tiss.service.js');
const { dataHoraEmissao, prepararGuias } = require('./tiss.preparo.js');
const { dividirLotes } = require('./tiss.lote.js');
const { validarXmls } = require('./tiss.xsd.js');
const manifesto = require('./tiss.xsd.json');
const { sha256, impressao, criarTokenPrevia, validarTokenPrevia, selarArquivo, abrirArquivo } = require('./tiss.arquivo.js');

const LIMITE_BSON = 14 * 1024 * 1024;
const SEQUENCIA_MAX = 999_999_999_999;

function resumoEmissao({ _id, autorId, fechadoEm, lotes }) {
  return { id: String(_id), autorId: String(autorId), fechadoEm, lotes: lotes.map(lote => ({
    numero: lote.numero, comunicacao: lote.comunicacao, registroAns: lote.registroAns,
    codigoContrato: lote.codigoContrato, contratoVersao: lote.contratoVersao, formato: lote.formato,
    competencias: lote.competencias, quantidadeGuias: lote.quantidadeGuias, valorCentavos: lote.valorCentavos,
    md5: lote.md5, sha256: lote.sha256, bytes: lote.bytes, arquivoSha256: lote.arquivoSha256, arquivoBytes: lote.arquivoBytes
  })) };
}

function resumoPrevia({ guias, pendencias, modelosAplicados, dadosDasAutorizacoes, credenciaisDasSessoes }, lotes = [], token = null) {
  return {
    valida: !pendencias.length && lotes.length > 0,
    pendencias,
    modelosAplicados,
    dadosDasAutorizacoes,
    credenciaisDasSessoes,
    guias: guias.map(guia => ({
      autorizacaoId: guia.autorizacaoId, pacienteId: guia.pacienteId, pacienteNome: guia.pacienteNome,
      codigoContrato: guia.perfil.codigoContrato, contratoVersao: guia.perfil.contratoVersao,
      competencia: guia.competencia, sessoesIds: guia.itens.map(item => item.sessaoId),
      valorCentavos: guia.totalCentavos
    })),
    lotes: lotes.map(({ metadados }) => ({
      codigoContrato: metadados.codigoContrato, competencias: metadados.competencias,
      quantidadeGuias: metadados.quantidadeGuias, valorCentavos: metadados.valorCentavos, formato: metadados.formato
    })),
    previewToken: token
  };
}

async function validarLotes(lotes) {
  const versoes = new Map();
  for (const lote of lotes) {
    const versao = lote.perfil.comunicacao;
    if (!versoes.has(versao)) versoes.set(versao, []);
    versoes.get(versao).push(lote.xml);
  }
  for (const [versao, xmls] of versoes) await validarXmls(versao, xmls);
}

async function preverEmissao(contexto, selecao, agora = new Date()) {
  const plano = await prepararGuias(contexto, selecao, agora);
  if (plano.pendencias.length) return resumoPrevia(plano);
  try {
    const lotes = dividirLotes(plano.guias, dataHoraEmissao(agora));
    await validarLotes(lotes);
    return resumoPrevia(plano, lotes, criarTokenPrevia(contexto, plano.digest, agora));
  } catch (erro) {
    if (!(erro instanceof ErroTiss) || erro.status !== 422) throw erro;
    return resumoPrevia({ ...plano, pendencias: [erro.limiteArquivo
      ? { code: erro.code, campo: 'limiteArquivoBytes', ...erro.limiteArquivo }
      : { code: erro.code, campo: 'xml' }] });
  }
}

async function reservarNumeros(quantidade) {
  const filtro = { _id: 'sp-sadt' };
  const incremento = { $inc: { valor: quantidade } };
  let sequencia;
  try {
    sequencia = await SequenciaEmissaoTiss.findOneAndUpdate(filtro, incremento, { upsert: true, returnDocument: 'after' }).lean();
  } catch (erro) {
    if (erro.code !== 11000) throw erro;
    sequencia = await SequenciaEmissaoTiss.findOneAndUpdate(filtro, incremento, { returnDocument: 'after' }).lean();
  }
  if (!Number.isSafeInteger(sequencia?.valor) || sequencia.valor > SEQUENCIA_MAX || sequencia.valor < quantidade) {
    throw new ErroTiss(503, 'TISS_NUMERACAO_INDISPONIVEL', 'Sequência de numeração TISS indisponível.');
  }
  return sequencia.valor - quantidade + 1;
}

function verificarPrevia(plano, esperado) {
  if (!plano.guias.length || plano.pendencias.length || plano.digest !== esperado) {
    throw new ErroTiss(409, 'TISS_PREVIA_DESATUALIZADA', 'A seleção mudou. Solicite uma nova previsão.');
  }
}

function buscarComando(filtro, sessaoMongo) {
  const query = EmissaoTiss.findOne(filtro).select('+comandoHash').read('primary');
  if (sessaoMongo) query.session(sessaoMongo);
  return query.lean();
}

function confirmarRepeticao(doc, comandoHash) {
  if (doc.comandoHash !== comandoHash) {
    throw new ErroTiss(409, 'TISS_SOLICITACAO_DIVERGENTE', 'A solicitação já foi usada com outros dados.');
  }
  return { criado: false, dados: resumoEmissao(doc) };
}

function prepararPersistencia(filtro, comandoHash, lotes, fechadoEm) {
  const _id = new mongoose.Types.ObjectId();
  const chaves = new Set();
  const autorizacoes = new Map();
  const origens = new Map();
  for (const { guias } of lotes) {
    for (const guia of guias) {
      if (guia.perfil.guiaUnica) chaves.add('guia-unica:' + guia.autorizacaoId);
      if (!autorizacoes.has(guia.autorizacaoId)) autorizacoes.set(guia.autorizacaoId, {
        revisao: guia.autorizacaoRevisao, marcacoes: []
      });
      const { marcacoes } = autorizacoes.get(guia.autorizacaoId);
      for (const { sessaoId, origem } of guia.itens) {
        const chave = 'sessao:' + sessaoId;
        const origemId = origem?.execucaoId ?? origem?.evolucaoId;
        const chaveClinica = origem && 'execucao:' + origemId + ':' + origem.itemId;
        if (chaves.has(chave) || (chaveClinica && chaves.has(chaveClinica))) throw concorrencia();
        chaves.add(chave);
        if (chaveClinica) {
          chaves.add(chaveClinica);
          origens.set(origemId, { ...origem, pacienteId: guia.pacienteId });
        }
        marcacoes.push({ sessaoId, emissaoId: _id, numeroGuia: guia.numero });
      }
    }
  }
  const meta = { _id, ...filtro, fechadoEm, comandoHash, chaves: [...chaves], lotes: lotes.map(lote => lote.metadados) };
  const arquivo = {
    lotes: lotes.map(({ guias, perfil, metadados, xml, arquivo }) => ({
      numero: metadados.numero, perfil, guias, xsdSha256: manifesto[perfil.comunicacao].pacoteSha256,
      xml: xml.toString('base64'), zip: metadados.formato === 'zip' ? arquivo.toString('base64') : undefined
    }))
  };
  const doc = { ...meta, arquivoCifrado: selarArquivo(meta, arquivo) };
  if (BSON.calculateObjectSize(doc) > LIMITE_BSON) {
    throw new ErroTiss(422, 'TISS_EMISSAO_EXCEDE_LIMITE', 'Seleção excede o limite de armazenamento. Reduza a seleção.');
  }
  return { doc, autorizacoes, origens };
}

function concorrencia() {
  return new ErroTiss(409, 'TISS_SESSAO_JA_RESERVADA', 'Uma sessão ou autorização já integra outra emissão.');
}

async function guardarMarcacoes(clinicaId, autorizacoes, sessaoMongo) {
  for (const [_id, { revisao, marcacoes }] of autorizacoes) {
    const feito = await AutorizacaoTiss.updateOne({
      _id, clinicaId, revisao, 'emissoes.sessaoId': { $nin: marcacoes.map(item => item.sessaoId) }
    }, {
      $inc: { revisao: 1 }, $push: { emissoes: { $each: marcacoes } }
    }, { session: sessaoMongo, runValidators: true });
    if (feito.modifiedCount !== 1) throw concorrencia();
  }
}

async function fecharEmissao(contexto, entrada, agora = new Date()) {
  const { selecao, previewToken, requestId } = entrada;
  const { clinicaId, usuarioId: autorId } = contexto;
  await verificarIndicesUnicos(EmissaoTiss);
  const filtro = { clinicaId, autorId, requestId };
  const comandoHash = impressao('comando', selecao);
  const anterior = await buscarComando(filtro);
  if (anterior) return confirmarRepeticao(anterior, comandoHash);

  try {
    const esperado = validarTokenPrevia(contexto, previewToken, agora);
    const plano = await prepararGuias(contexto, selecao, agora);
    verificarPrevia(plano, esperado);
    const inicio = await reservarNumeros(2 * plano.guias.length);
    const lotes = dividirLotes(plano.guias, dataHoraEmissao(agora), inicio);
    await validarLotes(lotes);
    const { doc, autorizacoes, origens } = prepararPersistencia(filtro, comandoHash, lotes, agora);

    return await executarTransacaoEmissao(async sessaoMongo => {
      const repetido = await buscarComando(filtro, sessaoMongo);
      if (repetido) return confirmarRepeticao(repetido, comandoHash);
      const planoAtual = await prepararGuias(contexto, selecao, agora, sessaoMongo);
      verificarPrevia(planoAtual, esperado);
      await tocarGuarda(clinicaId, sessaoMongo);
      for (const origem of origens.values()) {
        await resguardarAssinaturaParaEmissao(clinicaId, origem, doc._id, sessaoMongo);
      }
      await guardarMarcacoes(clinicaId, autorizacoes, sessaoMongo);
      await EmissaoTiss.create([doc], { session: sessaoMongo });
      return { criado: true, dados: resumoEmissao(doc) };
    });
  } catch (erro) {
    const repetido = await buscarComando(filtro);
    if (repetido) return confirmarRepeticao(repetido, comandoHash);
    if (erro instanceof ErroExecucao) throw new ErroTiss(erro.status, 'TISS_' + erro.code, erro.message);
    if (erro.code === 11000 || erro.hasErrorLabel?.('TransientTransactionError')) throw concorrencia();
    if (erro.code === 20) {
      throw new ErroTiss(503, 'TISS_TRANSACAO_INDISPONIVEL', 'O fechamento exige transações MongoDB.');
    }
    throw erro;
  }
}

async function listarEmissoes(clinicaId, { cursor, limite }) {
  const docs = await EmissaoTiss.find({ clinicaId, ...(cursor ? { _id: { $gt: cursor } } : {}) })
    .sort({ _id: 1 }).limit(limite + 1).read('primary').lean();
  const itens = docs.slice(0, limite).map(resumoEmissao);
  return { itens, proximoCursor: docs.length > limite ? itens.at(-1).id : null };
}

async function consultarEmissao(clinicaId, id) {
  const doc = await EmissaoTiss.findOne({ clinicaId, _id: id }).read('primary').lean();
  if (!doc) throw new ErroTiss(404, 'TISS_EMISSAO_NAO_ENCONTRADA', 'Emissão indisponível.');
  return resumoEmissao(doc);
}

async function baixarLote(clinicaId, id, numero) {
  const doc = await EmissaoTiss.findOne({ clinicaId, _id: id, 'lotes.numero': numero }).select('+arquivoCifrado').read('primary').lean();
  if (!doc) throw new ErroTiss(404, 'TISS_LOTE_NAO_ENCONTRADO', 'Lote indisponível.');
  const meta = doc.lotes.find(lote => lote.numero === numero);
  const lote = abrirArquivo(doc).lotes.find(lote => lote.numero === numero);
  const bytes = Buffer.from((meta.formato === 'zip' ? lote?.zip : lote?.xml) ?? '', 'base64');
  if (bytes.length !== meta.arquivoBytes || sha256(bytes) !== meta.arquivoSha256) {
    throw new ErroTiss(503, 'TISS_ARQUIVO_INDISPONIVEL', 'Arquivo TISS indisponível para leitura.');
  }
  return { nome: 'TISS_' + numero + '.' + meta.formato, bytes, formato: meta.formato };
}

module.exports = { preverEmissao, fecharEmissao, listarEmissoes, consultarEmissao, baixarLote };
