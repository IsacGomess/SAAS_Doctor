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
  return [...new Set([...sessao.pendencias, ...bloqueios.filter(p => (!p.sessaoId || p.sessaoId === sessao.id) &&
    (!p.profissionalId || p.profissionalId === sessao.executanteId) && (!p.codigoTuss || p.codigoTuss === sessao.codigoTuss)).map(p => p.code)])];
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

// A consulta não altera as marcações da fila. Priorize a guia aberta e a seleção.
export function revalidarCredenciais(itens, aberta, selecao, conferidas, profissionalId) {
  const afetadas = itens.filter(guia => guia.id === aberta.id ||
    (profissionalId && (guia.solicitanteId === profissionalId ||
      guia.sessoes.some(sessao => sessao.executanteId === profissionalId))) ||
    conferidas.get(guia.id)?.some(p => profissionalId ? p.profissionalId === profissionalId : p.convenioId));
  const revisar = new Map();
  const ids = new Set(afetadas.map(guia => guia.id));
  const ordenadas = [aberta, ...afetadas.filter(guia => guia.id !== aberta.id && selecao.has(guia.id)),
    ...afetadas.filter(guia => guia.id !== aberta.id && !selecao.has(guia.id) && conferidas.has(guia.id))];
  let total = 0;
  for (const guia of ordenadas) {
    const sessoes = selecao.get(guia.id) ?? new Set(guia.sessoes.slice(0, LIMITE_SESSOES).map(item => item.id));
    if (revisar.size >= LIMITE_AUTORIZACOES || total + sessoes.size > LIMITE_SESSOES) continue;
    revisar.set(guia.id, sessoes);
    total += sessoes.size;
  }
  return { revisar, ids };
}

export function removerSessoes(anterior, grupo) {
  const selecao = new Map(anterior);
  const ids = new Set(selecao.get(grupo.id));
  for (const sessao of grupo.sessoes) ids.delete(sessao.id);
  if (ids.size) selecao.set(grupo.id, ids);
  else selecao.delete(grupo.id);
  return selecao;
}

// Os valores herdados são projeções da prévia, nunca complementos a persistir.
export function dadosDaConferencia(modelos, individuais, origem) {
  const efetivos = {};
  for (const [campo, item] of Object.entries(modelos[0]?.campos ?? {})) {
    if (modelos.every(modelo => modelo.campos[campo]?.valor === item.valor)) efetivos[campo] = item.valor;
  }
  for (const fonte of [individuais, origem]) {
    for (const [campo, valor] of Object.entries(fonte)) {
      if (valor != null && valor !== '') efetivos[campo] = valor;
    }
  }
  return efetivos;
}

export function criarSelecao(selecao, complementos) {
  return [...selecao.entries()].map(([autorizacaoId, ids]) => {
    const complemento = complementos[autorizacaoId];
    const linhas = Object.entries(complemento?.linhas ?? {}).filter(([id]) => ids.has(id))
      .map(([sessaoId, campos]) => ({ sessaoId, ...campos }));
    return { autorizacaoId, sessoesIds: [...ids], dados: complemento?.dados ?? {}, ...(linhas.length ? { linhas } : {}) };
  });
}

export const identificacoesBeneficiario = [
  ['01', 'Tarja magnética'], ['02', 'Código de barras'], ['03', 'Cartão físico'], ['04', 'QR code'],
  ['05', 'Impressão digital'], ['06', 'Leitura facial'], ['07', 'Leitura de íris'],
  ['08', 'Geometria da mão'], ['09', 'Cartão virtual']
];

export function lerDadosDaSolicitacao(campos, anterior) {
  const contratante = Object.fromEntries([['codigo', 'codigoContratado'], ['nome', 'nomeContratado']].flatMap(([chave, campo]) => {
    const valor = campos.get(campo)?.trim();
    return valor ? [[chave, valor]] : [];
  }));
  if (campos.has('codigoNaoInformado')) contratante.codigoNaoInformado = true;
  const contratadoSolicitante = campos.has('contratadoProprio') ? { proprio: true } : contratante;
  const solicitacaoOriginal = Object.fromEntries(['dataSolicitacao', 'indicacaoClinica', 'atendimentoRN', 'indicacaoAcidente',
    'guiaPrincipal', 'validadeSenha', 'tipoIdent']
    .flatMap(campo => {
      const valor = campos.get(campo)?.trim();
      return valor ? [[campo, valor]] : [];
    }));
  return {
    ...((anterior || Object.keys(contratadoSolicitante).length) && { contratadoSolicitante }),
    ...(Object.keys(solicitacaoOriginal).length && { solicitacaoOriginal })
  };
}

export const grausParticipacao = ['Cirurgião', 'Primeiro auxiliar', 'Segundo auxiliar', 'Terceiro auxiliar', 'Quarto auxiliar', 'Instrumentador',
  'Anestesista', 'Auxiliar de anestesista', 'Consultor', 'Perfusionista', 'Pediatra na sala de parto', 'Auxiliar SADT', 'Clínico', 'Intensivista']
  .map((grau, i) => [String(i).padStart(2, '0'), grau]);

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
  TISS_EXECUTANTE_NA_EQUIPE: 'Identifique o profissional real desta sessão com honorários.',
  TISS_VALIDADE_SENHA_INVALIDA: 'Confira a senha registrada e informe uma validade a partir da data da autorização.',
  TISS_CPF_EXECUTANTE_NECESSARIO: 'Confira o CPF do profissional em Configurações → Modelos de faturamento → Credenciamentos do convênio.',
  TISS_CREDENCIAMENTO_EXECUTANTE_NECESSARIO: 'Cadastre no contrato o código do profissional reconhecido pela operadora.',
  TISS_REGISTRO_EXECUTANTE_NECESSARIO: 'Confira nome, conselho, número de registro e UF nas credenciais do profissional.',
  TISS_GRAU_PARTICIPACAO_NECESSARIO: 'Configure o grau na tarifa do procedimento ou uma exceção no credenciamento do profissional.',
  TISS_CBO_EXECUTANTE_NECESSARIO: 'Complete o CBO nas credenciais do profissional executante.',
  TISS_CBO_EXECUTANTE_INCOMPATIVEL: 'Corrija o CBO do profissional para um código válido no XML do contrato.',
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

const campoObrigatorio = {
  atendimentoRN: 'Informe se houve atendimento a recém-nascido, conforme a guia.',
  tipoAtendimento: 'Informe a classificação do serviço na conferência ou em um modelo aplicável.',
  indicacaoAcidente: 'Informe o indicador de acidente documentado para este atendimento.',
  caraterAtendimento: 'Informe o caráter do atendimento ou confira o modelo de faturamento.',
  regimeAtendimento: 'Informe onde ocorreu o atendimento ou confira o modelo de faturamento.',
  dataSolicitacao: 'Registre a data do pedido original na autorização.',
  indicacaoClinica: 'Transcreva a indicação clínica do pedido original na autorização.',
  codigoPrestadorSolicitante: 'Confira o código da operadora no pedido ou declare na autorização que o prestador do contrato é o solicitante.',
  nomeContratadoSolicitante: 'Confira o nome do prestador solicitante no pedido ou indique na autorização que é o mesmo do contrato.',
  cboSolicitante: 'Revise o CBO do solicitante na autorização e no cadastro profissional.',
  tipoConsulta: 'Informe se a consulta foi primeira, retorno, pré-natal ou encaminhamento.',
  seriado: 'Informe se o atendimento integra uma série, conforme o contrato.',
  carteira: 'Confira a carteirinha na cobertura do paciente.'
};

export function descreverPendencia(code, campo, item) {
  if (code === 'TISS_GUIA_EXCEDE_LIMITE_ARQUIVO' && item?.arquivoBytes && item.limiteBytes) {
    const tamanho = item.arquivoBytes.toLocaleString('pt-BR');
    const limite = item.limiteBytes.toLocaleString('pt-BR');
    const acao = item.limiteDoSistema
      ? 'O arquivo supera o teto do sistema. Revise o agrupamento permitido pela operadora.'
      : 'Confira o limite em Configurações → Contratos e tarifas → Emissão e regras adicionais. Use bytes, conforme a operadora. Deixe em branco apenas se não houver limite contratual.';
    return `Contrato ${item.codigoContrato} (revisão ${item.contratoVersao}). Mesmo sozinha, a guia gera um arquivo ${item.formato.toUpperCase()} de ${tamanho} bytes. Limite: ${limite} bytes. ${acao}`;
  }
  if (code === 'TISS_CAMPO_NECESSARIO' && campoObrigatorio[campo]) return campoObrigatorio[campo];
  if (code === 'TISS_DADOS_CIRURGICOS_NECESSARIOS') return campo === 'tecnicaUtilizada'
    ? 'Registre a técnica utilizada no procedimento cirúrgico.' : 'Registre a via de acesso do procedimento cirúrgico.';
  return mensagens[code] ?? 'Revise esta informação antes do fechamento.';
}
