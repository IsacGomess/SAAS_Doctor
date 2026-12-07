const { readFileSync } = require('node:fs');
const { parse } = require('dotenv');
const { mongo: { MongoClient, ObjectId } } = require('mongoose');
const { z } = require('zod');
const {
  CAPACIDADES_TISS, ConcessaoTiss, OperadoraTiss, ConvenioOperadora, EntidadeFaturadoraTiss, UnidadeExecutanteTiss,
  ContratoTissVersao, CoberturaPacienteTiss, CatalogoTussTiss, TermoTussTiss
} = require('./tiss.models.js');
const { SolicitanteExternoTiss } = require('./tiss.solicitantes.js');
const { AutorizacaoTiss } = require('./tiss.autorizacao.model.js');
const { EmissaoTiss, GuardaEmissaoTiss, SequenciaEmissaoTiss } = require('./tiss.emissao.model.js');
const { ExecucaoAssistencial } = require('../patients/execucao.model.js');

const perfilSchema = z.object({
  TISS_DEV_ENABLED: z.literal('true'),
  TISS_DEV_MONGO_HOST: z.string().trim().min(1),
  TISS_DEV_MONGO_DB: z.string().trim().min(1),
  TISS_DEV_ADMIN_EMAIL: z.email()
});
const colecoesProducao = ['subscriptions_live', 'processed_webhook_events_live'];
const colecoesTeste = ['subscriptions', 'processed_webhook_events'];
const bancosSistema = new Set(['admin', 'config', 'local']);
const hostsLocais = new Set(['localhost', '127.0.0.1', '::1']);
const modelos = [
  ConcessaoTiss, OperadoraTiss, ConvenioOperadora, EntidadeFaturadoraTiss, UnidadeExecutanteTiss,
  ContratoTissVersao, CoberturaPacienteTiss, CatalogoTussTiss, TermoTussTiss, AutorizacaoTiss, SolicitanteExternoTiss,
  EmissaoTiss, GuardaEmissaoTiss, SequenciaEmissaoTiss, ExecucaoAssistencial
];
const maioria = { writeConcern: { w: 'majority' } };

class ErroTissDev extends Error {}

function lerPerfilTissDev(caminho) {
  try {
    const perfil = parse(readFileSync(caminho));
    return perfil.TISS_DEV_ENABLED === 'true' ? perfil : null;
  } catch (erro) {
    if (erro.code === 'ENOENT') return null;
    throw new ErroTissDev('Não foi possível ler o perfil local .env.tiss.local.');
  }
}

function hostsOrdenados(hosts) {
  return hosts.map(host => host.trim().toLowerCase()).sort();
}

function clienteDeTeste(perfil, env) {
  let cliente;
  try {
    cliente = new MongoClient(env.MONGO_URI);
  } catch {
    throw new ErroTissDev('Configure uma MONGO_URI válida para o banco de testes no backend.');
  }
  const opcoes = cliente.options;
  const esperados = hostsOrdenados(perfil.TISS_DEV_MONGO_HOST.split(','));
  const configurados = hostsOrdenados(opcoes.srvHost ? [opcoes.srvHost] : opcoes.hosts.map(String));
  if (opcoes.dbName !== perfil.TISS_DEV_MONGO_DB || bancosSistema.has(opcoes.dbName) ||
      !configurados.length || JSON.stringify(configurados) !== JSON.stringify(esperados)) {
    throw new ErroTissDev('O host ou o banco de MONGO_URI não corresponde ao destino de teste do perfil local.');
  }

  const local = !opcoes.srvHost && opcoes.hosts.every(host => hostsLocais.has(host.host));
  if (opcoes.tlsInsecure || opcoes.rejectUnauthorized === false || opcoes.checkServerIdentity ||
      (!local && env.NODE_TLS_REJECT_UNAUTHORIZED === '0') || (!local && opcoes.tls !== true) ||
      (opcoes.srvHost && opcoes.srvServiceName !== 'mongodb')) {
    throw new ErroTissDev('Use a configuração TLS validada do MongoDB de testes para destinos remotos.');
  }
  return cliente;
}

async function identificarAdministrador(banco, email) {
  const registros = await banco.collection('users').find({ email }, {
    projection: { _id: 1, clinicaId: 1, role: 1, isActive: 1 },
    collation: { locale: 'simple' }
  }).limit(2).toArray();
  const usuario = registros[0];
  if (registros.length !== 1 || usuario.role !== 'administrador' || usuario.isActive !== true ||
      !(usuario._id instanceof ObjectId) || !(usuario.clinicaId instanceof ObjectId)) {
    throw new ErroTissDev('O e-mail deve identificar uma única conta administrativa ativa com clínica na base de testes.');
  }
  if (!await banco.collection('clinicas').findOne({ _id: usuario.clinicaId }, { projection: { _id: 1 } })) {
    throw new ErroTissDev('A clínica da conta administrativa configurada está ausente no banco de testes.');
  }
  return { clinicaId: usuario.clinicaId, usuarioId: usuario._id };
}

async function prepararColecoesTiss(banco) {
  for (const modelo of modelos) {
    const nome = modelo.collection.name;
    const indices = modelo.schema.indexes().map(([key, options]) => ({ ...options, key }));
    if (indices.length) {
      await banco.collection(nome).createIndexes(indices, maioria);
    } else {
      await banco.createCollection(nome, maioria).catch(erro => {
        if (erro.code !== 48) throw erro;
      });
    }
  }
}

async function conceder(concessoes, escopo) {
  const filtro = { ...escopo, revogadoEm: null };
  const valores = { $set: { capacidades: Object.values(CAPACIDADES_TISS), revogadoEm: null } };
  try {
    await concessoes.updateOne(filtro, valores, { ...maioria, upsert: true });
  } catch (erro) {
    if (erro.code !== 11000) throw erro;
    const resultado = await concessoes.updateOne(filtro, valores, maioria);
    if (resultado.matchedCount !== 1) throw new ErroTissDev('A concessão de teste foi revogada e exige reativação explícita.');
  }
}

async function prepararTissDev(perfil, env, prepararRecursos) {
  if (env.NODE_ENV !== 'development' || !/^(?:sk|rk)_test_\S+$/.test(env.STRIPE_SECRET_KEY ?? '')) {
    throw new ErroTissDev('O perfil TISS local exige NODE_ENV=development e uma chave Stripe de teste.');
  }
  const configuracao = perfilSchema.safeParse(perfil);
  if (!configuracao.success) {
    throw new ErroTissDev('Ative o perfil e preencha o host, o nome do banco de testes e o e-mail administrativo em .env.tiss.local.');
  }

  const cliente = clienteDeTeste(configuracao.data, env);
  try {
    await cliente.connect();
    const banco = cliente.db(undefined, { readPreference: 'primary' });
    if (banco.databaseName !== configuracao.data.TISS_DEV_MONGO_DB) {
      throw new ErroTissDev('O banco conectado não é o banco de testes configurado.');
    }
    // O Atlas Flex pode rejeitar $in no filtro de listCollections.
    const colecoes = await banco.listCollections({}, { nameOnly: true }).toArray();
    const existentes = new Set(colecoes.map(({ name }) => name));
    if (colecoesProducao.some(nome => existentes.has(nome))) {
      throw new ErroTissDev('O destino MongoDB contém coleções de pagamentos em modo produção.');
    }
    if (!existentes.has('users') || !existentes.has('clinicas')) {
      throw new ErroTissDev('O destino precisa ser um banco de testes MED1 já existente com usuários e clínicas.');
    }
    if (!colecoesTeste.every(nome => existentes.has(nome))) {
      throw new ErroTissDev('O destino ainda não tem as coleções de cobrança de teste do MED1.');
    }

    const escopo = await identificarAdministrador(banco, configuracao.data.TISS_DEV_ADMIN_EMAIL);
    const concessoes = banco.collection(ConcessaoTiss.collection.name);
    const anterior = await concessoes.findOne(escopo, { projection: { revogadoEm: 1 } });
    if (anterior?.revogadoEm != null) throw new ErroTissDev('A concessão de teste foi revogada e exige reativação explícita.');

    await prepararColecoesTiss(banco);
    await conceder(concessoes, escopo);
    if (prepararRecursos) await prepararRecursos(banco, perfil, env);
    return cliente;
  } catch (erro) {
    console.error('[TISS dev] Diagnóstico:', {
    nome: erro.name,
    codigo: erro.code,
    mensagem: erro.message,
    causa: erro.cause?.message
    });
    await cliente.close().catch(() => {});
    if (erro instanceof ErroTissDev) throw erro;
    throw new ErroTissDev('Não foi possível provisionar o TISS no banco de testes. Confira a conexão, as permissões e os índices locais.');
  }
}

module.exports = { lerPerfilTissDev, prepararTissDev, ErroTissDev };
