import api from '../../services/api';

const base = '/api/tiss';
const dados = async promise => (await promise).data.data;
const listar = (caminho, params, signal) => dados(api.get(base + caminho, { params, signal }));

export const capacidadesTiss = {
  faturar: 'tiss.billing.manage',
  exportar: 'tiss.billing.export',
  autorizar: 'tiss.auth.manage',
  configurar: 'tiss.config.manage'
};

export const consultarContexto = signal => listar('/contexto', undefined, signal);
export const consultarFila = (cursor, signal) => listar('/autorizacoes', {
  visao: 'faturamento', limite: 50, cursor, contexto: cursor ? undefined : '1'
}, signal);
export const consultarLotes = (cursor, signal) => listar('/lotes', { limite: 25, cursor }, signal);
export const preverLotes = selecao => dados(api.post(base + '/lotes/previsao', { selecao }));
export const fecharLotes = entrada => dados(api.post(base + '/lotes', entrada));
export const consultarCadastro = (caminho, cursor, signal, filtro) => listar(caminho, { limite: 25, cursor, ...filtro }, signal);
export const consultarOperadoras = (q, cursor, signal) => listar('/operadoras', { q: q || undefined, cursor, limite: 25 }, signal);
export const consultarVinculos = signal => listarTodas('/convenios/vinculos', {}, signal);
export const consultarModeloGlobal = signal => listar('/modelos-faturamento', undefined, signal);
export const consultarProfissionaisCredenciamento = signal => listar('/configuracao/profissionais-executantes', undefined, signal);
const caminhoCredenciamentos = id => '/convenios/' + encodeURIComponent(id) + '/credenciamentos';
export const consultarCredenciamentosConvenio = (id, signal) => listar(caminhoCredenciamentos(id), undefined, signal);
export const salvarCredenciamentosConvenio = (id, credenciamentos) =>
  dados(api.put(base + caminhoCredenciamentos(id), { credenciamentos }));
export const salvarModeloFaturamento = entrada => dados(api.patch(base + '/modelos-faturamento', entrada));
export const consultarConveniosClinica = async signal => (await api.get('/api/convenios/list', { signal })).data.convenios;
export const consultarClinicaCadastro = async signal => (await api.get('/api/clinics/me', { signal })).data.clinica;
export const criarConvenioClinica = async nome => (await api.post('/api/convenios/create', { nome })).data.convenio;
export const consultarContrato = (codigo, versao, signal) =>
  listar('/contratos/' + encodeURIComponent(codigo), { versao }, signal);
export const consultarContratosElegiveis = (convenioId, data, signal) =>
  listar('/convenios/' + convenioId + '/contratos', { data }, signal);
export const revisarContrato = (codigo, entrada) => dados(api.post(
  `${base}/contratos/${encodeURIComponent(codigo)}/revisoes`, entrada));
export const criarCadastro = (caminho, entrada) => dados(api.post(base + caminho, entrada));
export const consultarPlanejamento = (pacienteId, data, signal) =>
  listar(`/pacientes/${pacienteId}/planejamento`, { data }, signal);
export const consultarCoberturas = (pacienteId, signal) => listarTodas(`/pacientes/${pacienteId}/coberturas`, {}, signal);
export const consultarCarteira = (pacienteId, codigo, versao, signal) => listar(
  `/pacientes/${pacienteId}/coberturas/${encodeURIComponent(codigo)}`, { versao, identificacao: 'carteira' }, signal);
export const consultarAutorizacoes = (pacienteId, signal) => listarTodas('/autorizacoes', { pacienteId }, signal);
export const consultarAutorizacao = (autorizacaoId, signal) => listar('/autorizacoes/' + autorizacaoId, undefined, signal);
export const revisarAutorizacao = (autorizacaoId, entrada) => dados(api.patch(base + '/autorizacoes/' + autorizacaoId, entrada));
export const consultarTermo = (codigo, versao, data, signal) => listar(`/tuss/22/${codigo}`, { versao, data }, signal);
export const pesquisarProcedimentosTuss = (q, data, versao, signal) => listar('/tuss/22/pesquisa', { q, data, versao }, signal);
export const consultarEdicoesTuss = signal => listar('/tuss/22', undefined, signal);
export const consultarExecucoesPendentes = (cursor, signal) => listar('/execucoes/pendentes', { cursor, limite: 50 }, signal);
export const vincularSessao = (autorizacaoId, entrada) => criarCadastro(`/autorizacoes/${autorizacaoId}/sessoes/assistencial`, entrada);
export const registrarDispensa = (evolucaoId, entrada) => criarCadastro(`/execucoes/${evolucaoId}/dispensa`, entrada);
export const profissionaisDaAgenda = async signal => (await api.get('/api/appointments/profissionais', { signal })).data.profissionais;
export const confirmarExecucao = (pacienteId, evolucaoId, entrada) => dados(api.post(
  `/api/patients/${pacienteId}/evolutions/${evolucaoId}/execucao`, entrada));
export async function consultarExecucaoClinica(pacienteId, evolucaoId, signal) {
  try {
    return await dados(api.get(`/api/patients/${pacienteId}/evolutions/${evolucaoId}/execucao`, { signal }));
  } catch (erro) {
    if (erro.response?.data?.code === 'EXECUCAO_NAO_ENCONTRADA') return null;
    throw erro;
  }
}

export async function listarTodas(caminho, params, signal) {
  const itens = [];
  let cursor;
  do {
    const resposta = await listar(caminho, { ...params, cursor, limite: 50 }, signal);
    itens.push(...resposta.itens);
    cursor = resposta.proximoCursor;
  } while (cursor);
  return itens;
}

export function salvarCobertura(pacienteId, codigo, entrada) {
  const caminho = `/pacientes/${pacienteId}/coberturas`;
  return criarCadastro(codigo ? `${caminho}/${encodeURIComponent(codigo)}/revisoes` : caminho, entrada);
}
export const comprovarSessao = (autorizacaoId, sessaoId, entrada) =>
  dados(api.post(`${base}/autorizacoes/${autorizacaoId}/sessoes/${sessaoId}/comprovacao`, entrada));

export async function baixarLote(emissaoId, lote) {
  const resposta = await api.get(`${base}/lotes/${emissaoId}/${lote.numero}/arquivo`, { responseType: 'blob' });
  const url = URL.createObjectURL(resposta.data);
  const link = document.createElement('a');
  link.href = url;
  link.download = `TISS_${lote.numero}.${lote.formato}`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function erroDownload(erro) {
  try {
    const corpo = JSON.parse(await erro.response.data.text());
    return corpo.message || 'Não foi possível baixar o arquivo.';
  } catch {
    return 'Não foi possível baixar o arquivo. Tente novamente.';
  }
}

export const consultarSolicitantesExternos = (q, signal) => consultarCadastro('/autorizacoes/solicitantes-externos', undefined, signal, { q: q || undefined });
export const completarSolicitanteExterno = (id, entrada) => dados(api.patch(base + '/autorizacoes/solicitantes-externos/' + id, entrada));
export async function buscarOcupacao(q, data, signal) {
  return (await api.get('/api/users/cbo', { params: { q, data }, signal })).data;
}

export const pesquisarCbos = (q, data, signal) => listar('/autorizacoes/cbo', { q, data }, signal);
