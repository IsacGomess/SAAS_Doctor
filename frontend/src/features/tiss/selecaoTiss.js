export const LIMITE_AUTORIZACOES = 50;
export const LIMITE_SESSOES = 300;
export const filtrosVazios = { paciente: '', operadora: '', profissional: '', competencia: '', situacao: 'todas' };

const moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const dataHora = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Recife', dateStyle: 'short', timeStyle: 'short'
});
export const valorBR = centavos => moeda.format(centavos / 100);
export const dataBR = data => data ? data.split('-').reverse().join('/') : '—';
export const momentoBR = data => data ? dataHora.format(new Date(data)) : '—';
export const competenciaBR = mes => mes.split('-').reverse().join('/');
export const erroTiss = (erro, alternativa) => erro?.response?.data?.message || alternativa;
export const codigoErro = erro => erro?.response?.data?.code;

export function nomeAtendimento(convenio) {
  if (!convenio) return 'Particular';
  const procedimento = convenio.procedimentoNome || `TUSS ${convenio.codigoTuss}`;
  return ['Convênio', convenio.nome, procedimento].filter(Boolean).join(' · ');
}

function comparar(texto) {
  return (texto ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-BR');
}

export function pendenciasDaSessao(sessoesConferidas, autorizacaoId, sessao) {
  const bloqueios = sessoesConferidas.get(autorizacaoId) ?? [];
  return [...new Set([...sessao.pendencias, ...bloqueios.filter(p => !p.sessaoId || p.sessaoId === sessao.id).map(p => p.code)])];
}

export function filtrarFila(itens, filtros, sessoesConferidas) {
  const paciente = comparar(filtros.paciente.trim());
  return itens.flatMap(item => {
    if (filtros.operadora && item.operadoraId !== filtros.operadora) return [];
    if (paciente && !comparar(item.pacienteNome).includes(paciente) && !comparar(item.numeroGuia).includes(paciente)) return [];
    const sessoes = item.sessoes.filter(sessao => {
      if (filtros.profissional && (sessao.executanteId ?? item.solicitanteId) !== filtros.profissional) return false;
      if (filtros.competencia && !sessao.dataRealizacao.startsWith(filtros.competencia + '-')) return false;
      if (filtros.situacao === 'pendentes' && !pendenciasDaSessao(sessoesConferidas, item.id, sessao).length) return false;
      return true;
    });
    return sessoes.length ? [{ ...item, sessoes }] : [];
  });
}

export function selecionarSessoes(anterior, grupos, aceitas = () => true) {
  const selecao = new Map(anterior);
  let sessoes = [...selecao.values()].reduce((total, grupo) => total + grupo.size, 0);
  let limite = false;
  for (const grupo of grupos) {
    const ids = new Set(selecao.get(grupo.id));
    for (const sessao of grupo.sessoes) {
      if (ids.has(sessao.id) || !aceitas(grupo, sessao)) continue;
      if (sessoes >= LIMITE_SESSOES || (!selecao.has(grupo.id) && selecao.size >= LIMITE_AUTORIZACOES)) {
        limite = true;
        break;
      }
      ids.add(sessao.id);
      selecao.set(grupo.id, ids);
      sessoes += 1;
    }
  }
  return { selecao, limite };
}

export function removerSessoes(anterior, grupo) {
  const selecao = new Map(anterior);
  const ids = new Set(selecao.get(grupo.id));
  for (const sessao of grupo.sessoes) ids.delete(sessao.id);
  if (ids.size) selecao.set(grupo.id, ids);
  else selecao.delete(grupo.id);
  return selecao;
}

export function criarSelecao(selecao, complementos) {
  return [...selecao.entries()].map(([autorizacaoId, ids]) => {
    const complemento = complementos[autorizacaoId];
    const linhas = Object.entries(complemento?.linhas ?? {}).filter(([id]) => ids.has(id))
      .map(([sessaoId, campos]) => ({ sessaoId, ...campos }));
    return { autorizacaoId, sessoesIds: [...ids], dados: complemento?.dados ?? {}, ...(linhas.length ? { linhas } : {}) };
  });
}

const mensagens = {
  TISS_CAMPO_NECESSARIO: 'Campo obrigatório para esta guia.',
  TISS_CAMPO_INCOMPATIVEL: 'O preenchimento conflita com os outros dados da guia.',
  TISS_COBERTURA_NAO_VIGENTE: 'Cobertura ou carteira sem vigência na data da sessão.',
  TISS_CONTRATO_NAO_VIGENTE: 'Contrato sem vigência ou credenciamento divergente.',
  TISS_TARIFA_INDISPONIVEL: 'Tarifa contratual indisponível para o procedimento.',
  TISS_CATALOGO_NECESSARIO: 'O contrato precisa indicar uma edição TUSS publicada.',
  TISS_TERMO_INDISPONIVEL: 'Código TUSS indisponível na data da sessão.',
  TISS_COMPROVACAO_NECESSARIA: 'Registre o comprovante da sessão.',
  TISS_EXECUCAO_ORIGEM_INATIVA: 'Confira a execução e a assinatura na evolução de origem.',
  TISS_PACIENTE_NAO_ENCONTRADO: 'Cadastro do paciente indisponível na clínica.',
  TISS_SOLICITANTE_EXTERNO_INCOMPLETO: 'Complete o dado no cadastro do solicitante externo em Convênios e autorizações do paciente.',
  TISS_CREDENCIAL_NECESSARIA: 'Confira conselho, número de registro, UF e CBO do profissional.',
  TISS_CBO_INCOMPATIVEL: 'Confira o CBO do profissional. O código deve ser aceito pela versão de comunicação do contrato.',
  TISS_EXECUTANTE_NA_EQUIPE: 'Identifique o executante desta sessão e informe seu grau de participação.',
  TISS_PERFIL_PRESTADOR_INCOMPLETO: 'Confira faturadora, operadora e CNES da unidade.',
  TISS_AUTORIZACAO_NECESSARIA: 'A regra vigente exige autorização para este procedimento.',
  TISS_SESSAO_JA_COBRADA: 'A sessão já integra outra cobrança. Atualize a fila.',
  TISS_SESSAO_FORA_DA_VIGENCIA: 'A sessão está fora da vigência da autorização.',
  TISS_DATA_SOLICITACAO_POSTERIOR: 'A solicitação precisa ser anterior ou igual à execução.',
  TISS_SENHA_FORA_DA_VALIDADE: 'A validade da senha termina antes da execução.',
  TISS_PRAZO_CONTRATUAL_EXCEDIDO: 'O prazo de envio desta sessão foi excedido.',
  TISS_AUTORIZACAO_INCOMPLETA: 'Selecione todas as sessões da autorização após concluir a série.',
  TISS_GUIA_UNICA_INCOMPATIVEL: 'A regra de guia única conflita com o agrupamento contratual.',
  TISS_VERSAO_XML_INDISPONIVEL: 'A versão configurada está indisponível para emissão.',
  TISS_ASSINATURA_DIGITAL_NECESSARIA: 'O contrato exige assinatura digital para emitir.',
  TISS_HORARIOS_NECESSARIOS: 'Preencha os horários de início e fim.',
  TISS_HORARIO_FONTE_ASSISTENCIAL: 'Corrija os horários na origem assistencial.',
  TISS_DADOS_CIRURGICOS_NECESSARIOS: 'Preencha via de acesso e técnica utilizada.',
  TISS_XML_CARACTERE: 'Revise os caracteres incompatíveis com a codificação do XML.',
  TISS_XML_XSD_INVALIDO: 'O XML ficou incompatível com o XSD. Confira os campos da guia.',
  TISS_GUIA_EXCEDE_LIMITE_ARQUIVO: 'Uma guia excede o limite de arquivo configurado.'
};

export function descreverPendencia(code) {
  return mensagens[code] ?? 'Revise esta informação antes do fechamento.';
}
