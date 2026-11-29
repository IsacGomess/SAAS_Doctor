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
export const consultarFila = (cursor, signal) => listar('/autorizacoes', { visao: 'faturamento', limite: 50, cursor }, signal);
export const consultarLotes = (cursor, signal) => listar('/lotes', { limite: 25, cursor }, signal);
export const preverLotes = selecao => dados(api.post(base + '/lotes/previsao', { selecao }));
export const fecharLotes = entrada => dados(api.post(base + '/lotes', entrada));
export const consultarCadastro = (caminho, cursor, signal) => listar(caminho, { limite: 25, cursor }, signal);
export const consultarContrato = (codigo, versao, signal) =>
  listar('/contratos/' + encodeURIComponent(codigo), { versao }, signal);
export const revisarContrato = (codigo, entrada) => dados(api.post(
  `${base}/contratos/${encodeURIComponent(codigo)}/revisoes`, entrada));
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
