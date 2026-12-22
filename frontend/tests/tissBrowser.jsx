import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import api from '../src/services/api';
import Dashboard from '../src/features/dashboard/pages/Dashboard';
import FaturamentoTiss from '../src/features/tiss/FaturamentoTiss';
import '../src/index.css';
import '../src/App.css';
import 'bootstrap/dist/css/bootstrap.min.css';
import 'bootstrap-icons/font/bootstrap-icons.css';

const id = numero => numero.toString(16).padStart(24, '0');
const clinicaId = id(1);
const profissionalId = id(2);
const arquivoXml = '<?xml version="1.0"?><fixture>XML sintético do transporte</fixture>';
const lista = Array.from({ length: 51 }, (_, i) => ({
  id: id(100 + i), pacienteId: id(200 + i), pacienteNome: i === 0
    ? 'Mariana Paciente Sintética de Nome e Sobrenome Longos' : `Paciente de Teste ${i + 1}`,
  numeroGuia: String(i + 1).padStart(6, '0'), codigoContrato: 'SIM-REABILITAÇÃO',
  operadoraId: id(3), operadoraNome: 'Convênio Simulado de Reabilitação',
  solicitanteId: profissionalId, solicitanteNome: 'Roberta Fisioterapeuta Sintética',
  sessoes: [{ id: id(300 + i), codigoTuss: '00123456', dataRealizacao: '2026-11-21',
    executanteId: profissionalId, executanteNome: 'Roberta Fisioterapeuta Sintética', origem: 'assistencial',
    comprovada: false, pendencias: i === 1 ? ['TISS_EXECUCAO_ORIGEM_INATIVA'] : [] }]
}));
const simulacao = { modo: 'normal', emissao: null, fechamento: [], arquivos: [], selecao: null, falhaFila: false };
const capacidades = ['tiss.read', 'tiss.billing.manage', 'tiss.billing.export', 'tiss.config.manage', 'tiss.auth.manage'];
const token = '1800000000000.' + 'a'.repeat(64) + '.' + 'b'.repeat(64);
const contrato = {
  id: id(5), codigo: lista[0].codigoContrato, versao: 1, ativo: true, operadoraId: id(3),
  nome: 'Reabilitação ambulatorial sintética', estado: 'vigente', aptoParaFaturar: true,
  criadoEm: '2026-11-29T12:00:00.000Z', codigoPrestador: 'TESTE', comunicacao: '04.03.00', formatoRemessa: 'xml',
  limiteGuias: 50, limiteOperacionalGuias: 50, vigenciaDeclarada: { inicio: '2026-01-01', fim: null },
  catalogoTussVersao: '202609', tarifas: [{ codigoTuss: '00123456', valorCentavos: 1800 }],
  regras: { autorizacao: 'sempre' }
};

for (const [chave, valor] of Object.entries({ userName: 'Faturista Sintética', role: 'administrador', clinicName: 'Clínica de Teste', registroProf: 'SIM' })) {
  localStorage.setItem(chave, valor);
}
window.fetch = async recurso => {
  const url = String(recurso);
  const corpo = url === '/api/users/me'
    ? { user: { name: 'Faturista Sintética', role: 'administrador', registroProf: 'SIM', clinicaId } }
    : { clinica: { name: 'Clínica de Teste' } };
  return new Response(JSON.stringify(corpo), { headers: { 'Content-Type': 'application/json' } });
};

function resumoLote(numero, formato, quantidadeGuias, valorCentavos) {
  return { numero, formato, quantidadeGuias, valorCentavos, competencias: ['2026-11'],
    codigoContrato: contrato.codigo, registroAns: '001234', comunicacao: '04.03.00' };
}

api.defaults.adapter = async config => {
  const devolver = (data, status = 200) => ({ data, status, config, headers: {}, statusText: String(status) });
  const ok = data => devolver({ success: true, data });
  const falha = (status, code, message) => {
    throw Object.assign(new Error(message), { response: devolver({ code, message }, status), config });
  };
  const { url, method, params } = config;
  if (url === '/api/users/csrf-token') return devolver({ csrfToken: 'token-do-teste' });
  if (url === '/api/billing/subscription') return devolver({ subscription: { status: 'active', plan: 'clinic' } });
  if (url === '/api/tiss/contexto') {
    await new Promise(resolve => setTimeout(resolve, 140));
    if (simulacao.modo === 'restrito') return falha(403, 'TISS_ACESSO_NEGADO', 'Acesso negado.');
    return ok({ clinicaId, capacidades });
  }
  if (url === '/api/tiss/execucoes/pendentes') return ok({ itens: [], proximoCursor: null });
  if (url === '/api/tiss/autorizacoes' && params.visao === 'faturamento') {
    await new Promise(resolve => setTimeout(resolve, 100));
    if (simulacao.falhaFila) {
      simulacao.falhaFila = false;
      return falha(503, 'TISS_ERRO_TESTE', 'Falha de consulta simulada.');
    }
    return ok(simulacao.emissao ? { itens: [], proximoCursor: null } : params.cursor
      ? { itens: lista.slice(50), proximoCursor: null } : { itens: lista.slice(0, 50), proximoCursor: id(149) });
  }
  if (url === '/api/tiss/lotes/previsao') {
    const { selecao } = JSON.parse(config.data);
    simulacao.selecao = selecao;
    const pendencias = selecao.filter(item => !item.dados.cboSolicitante).map(item => ({
      code: 'TISS_CAMPO_NECESSARIO', campo: 'cboSolicitante', autorizacaoId: item.autorizacaoId
    }));
    const guias = selecao.map(item => ({ ...item, competencia: '2026-11', valorCentavos: 1800 }));
    const lotes = pendencias.length ? [] : [
      resumoLote('000000000001', 'xml', guias.length - 1, (guias.length - 1) * 1800),
      resumoLote('000000000002', 'zip', 1, 1800)
    ];
    return ok({ pendencias, guias, lotes, valida: !pendencias.length, previewToken: pendencias.length ? null : token });
  }
  if (method === 'post' && url === '/api/tiss/lotes') {
    const entrada = JSON.parse(config.data);
    simulacao.fechamento.push(entrada);
    if (simulacao.fechamento.length === 1) throw new Error('Falha de transporte simulada');
    const quantidade = entrada.selecao.length;
    simulacao.emissao = { id: id(4), fechadoEm: '2026-11-29T12:00:00.000Z', lotes: [
      resumoLote('000000000001', 'xml', quantidade - 1, (quantidade - 1) * 1800), resumoLote('000000000002', 'zip', 1, 1800)
    ] };
    return ok(simulacao.emissao);
  }
  if (url === '/api/tiss/lotes') return ok({ itens: simulacao.emissao ? [simulacao.emissao] : [], proximoCursor: null });
  if (url.endsWith('/arquivo')) {
    const xml = url.endsWith('/000000000001/arquivo');
    return devolver(new Blob([xml ? arquivoXml : 'PK fixture da interface ZIP'], { type: xml ? 'application/xml' : 'application/zip' }));
  }
  if (url === '/api/tiss/entidades-faturadoras') return ok({ itens: [{ id: id(6), nome: 'Faturadora sintética' }], proximoCursor: null });
  if (url === '/api/tiss/unidades-executantes') return ok({ itens: [{ id: id(7), nome: 'Unidade sintética', cnes: '1234567' }], proximoCursor: null });
  if (url === '/api/tiss/convenios/vinculos') return ok({ itens: [{ operadoraId: id(3), convenioAtivo: true, operadoraAtiva: true,
    convenioNome: lista[0].operadoraNome, operadoraNome: lista[0].operadoraNome, registroAns: '001234' }], proximoCursor: null });
  if (url === '/api/tiss/tuss/22') return ok(['202609']);
  if (url === '/api/tiss/contratos') return ok({ itens: [contrato], proximoCursor: null });
  if (url.startsWith('/api/tiss/contratos/')) return ok(contrato);
  return falha(404, 'TISS_ROTA_TESTE', 'Rota indisponível na fixture.');
};

const criarUrl = URL.createObjectURL.bind(URL);
URL.createObjectURL = blob => {
  simulacao.arquivos.push(blob);
  return criarUrl(blob);
};
document.addEventListener('click', evento => {
  if (evento.target instanceof HTMLAnchorElement && evento.target.download.startsWith('TISS_')) evento.preventDefault();
});

const raiz = createRoot(document.querySelector('#root'));
let geracao = 0;
function exibir(modo = 'normal') {
  Object.assign(simulacao, { modo, emissao: null, fechamento: [], arquivos: [], selecao: null, falhaFila: modo === 'erro' });
  raiz.render(<MemoryRouter key={++geracao} initialEntries={['/dashboard/faturamento-tiss']}>
    <Routes><Route path="/dashboard" element={<Dashboard />}>
      <Route path="faturamento-tiss" element={<FaturamentoTiss />} />
    </Route></Routes>
  </MemoryRouter>);
}

function afirmar(condicao, mensagem) {
  if (!condicao) throw new Error(mensagem);
}

async function aguardar(condicao, mensagem) {
  for (let i = 0; i < 180; i++) {
    const valor = condicao();
    if (valor) return valor;
    await new Promise(resolve => requestAnimationFrame(resolve));
  }
  throw new Error(mensagem);
}

const visivel = elemento => Boolean(elemento?.getClientRects().length);
function botao(texto) {
  return [...document.querySelectorAll('button')].find(el => visivel(el) && el.textContent.trim() === texto);
}
const textoVisivel = texto => document.body.innerText.includes(texto);
const dialogo = () => document.querySelector('dialog[open]');
const clicar = async texto => (await aguardar(() => botao(texto), 'Botão ausente: ' + texto)).click();
const linha = numero => document.querySelector(`input[aria-label="Selecionar autorização ${numero}"]`);

function digitar(input, valor) {
  if (input instanceof HTMLSelectElement) {
    input.value = valor;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  } else {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, valor);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

function campo(rotulo) {
  const label = [...dialogo().querySelectorAll('label')].find(el => el.textContent === rotulo);
  afirmar(label?.control, 'Campo ausente: ' + rotulo);
  return label.control;
}

async function executar() {
  const casos = [];
  const inicio = performance.now();
  exibir('restrito');
  await aguardar(() => textoVisivel('Acesso restrito ao faturamento'), 'Faltou a indicação de acesso restrito.');
  afirmar(!document.querySelector('.tiss-tabela'), 'O estado de permissão expôs dados.');
  casos.push('Permissão sem exposição de dados');
  exibir('erro');
  await aguardar(() => textoVisivel('Verificando acesso ao TISS'), 'O carregamento não apareceu.');
  await aguardar(() => textoVisivel('Falha de consulta simulada.'), 'Falha de consulta sem feedback.');
  await clicar('Tentar novamente');
  await aguardar(() => linha('000001'), 'A fila não se recuperou.');
  casos.push('Carregamento e recuperação da consulta');
  const filtro = document.querySelector('input[name="paciente"]');
  digitar(filtro, 'Paciente inexistente');
  await aguardar(() => textoVisivel('Nenhum atendimento neste recorte'), 'A busca não mostrou o estado vazio.');
  await clicar('Limpar filtros');
  await aguardar(() => linha('000001'), 'A limpeza não restaurou a fila.');
  await clicar('Carregar mais atendimentos');
  await aguardar(() => linha('000051'), 'A segunda página não apareceu.');
  afirmar(linha('000002').disabled, 'A sessão de origem inativa ficou selecionável.');
  linha('000001').click();
  await aguardar(() => textoVisivel('1 autorização · 1 sessão'), 'A seleção individual não foi contabilizada.');
  await clicar('Selecionar elegíveis');
  await aguardar(() => textoVisivel('50 autorizações · 50 sessões'), 'A seleção coletiva não reuniu 50 guias.');
  casos.push('Filtros, página seguinte e 50 seleções elegíveis');
  const conferir = document.querySelector('[aria-label="Conferir autorização 000001"]');
  conferir.focus();
  conferir.click();
  await aguardar(dialogo, 'A conferência individual não abriu.');
  afirmar(document.activeElement.getAttribute('aria-label') === 'Fechar conferência', 'O foco inicial do drawer divergiu.');
  dialogo().dispatchEvent(new Event('cancel', { cancelable: true }));
  await aguardar(() => !dialogo(), 'Escape não fechou o drawer.');
  afirmar(document.activeElement === conferir, 'O foco não voltou à ação de origem.');
  casos.push('Foco inicial, Escape e retorno à fila');

  await clicar('Revisar lote');
  await aguardar(() => textoVisivel('Campo obrigatório para esta guia.'), 'A prévia não destacou a pendência.');
  afirmar(!botao('Confirmar fechamento'), 'A pendência permitiu confirmar fechamento.');
  await clicar('Voltar à fila');
  await clicar('Dados em comum');
  await aguardar(dialogo, 'A edição em comum não abriu.');
  for (const [rotulo, valor] of [
    ['Atendimento a recém-nascido', 'N'], ['CBO do solicitante', '223605'],
    ['Solicitante do próprio contrato', 'true'], ['Data da solicitação', '2026-11-20'],
    ['Caráter do atendimento', '1'], ['Tipo de atendimento', '03'],
    ['Indicador de acidente', '9'], ['Regime do atendimento', '01'], ['Tratamento seriado', 'false']
  ]) digitar(campo(rotulo), valor);
  await clicar('Aplicar aos selecionados');
  await clicar('Revisar lote');
  await aguardar(() => botao('Confirmar fechamento'), 'A prévia corrigida não foi liberada.');
  afirmar(simulacao.selecao.length === 50 && simulacao.selecao.every(item => item.dados.cboSolicitante === '223605'), 'A correção em massa não chegou à prévia.');
  dialogo().querySelector('.tiss-previa-guia summary').click();
  await aguardar(() => dialogo()?.innerText.includes('21/11/2026 · TUSS 00123456'), 'A prévia não mostrou as sessões da guia.');
  casos.push('Pendência impeditiva e correção em massa');
  await clicar('Confirmar fechamento');
  const repetir = await aguardar(() => botao('Tentar fechamento novamente'), 'Botão de repetição ausente.');
  const alertaAcoes = repetir.closest('footer')?.querySelector('[role="alert"]');
  afirmar(visivel(alertaAcoes) && alertaAcoes.getBoundingClientRect().bottom <= repetir.getBoundingClientRect().top,
    'O erro de fechamento precisa estar visível acima do botão de repetição.');
  repetir.click();
  await aguardar(() => textoVisivel('Lotes arquivados'), 'O fechamento não foi confirmado.');
  afirmar(simulacao.fechamento[0].requestId === simulacao.fechamento[1].requestId, 'A repetição mudou a chave idempotente.');
  await clicar('Baixar XML');
  await clicar('Baixar ZIP');
  await aguardar(() => simulacao.arquivos.length === 2, 'Faltou o download de um arquivo.');
  afirmar(await simulacao.arquivos[0].text() === arquivoXml && simulacao.arquivos[1].type === 'application/zip', 'Os arquivos recebidos divergiram.');
  await clicar('Ver histórico');
  await aguardar(() => textoVisivel('Lote 000000000001'), 'O lote não apareceu no histórico.');
  casos.push('Fechamento, repetição idempotente, XML, ZIP e histórico');
  await clicar('Retornos e glosas');
  await aguardar(() => textoVisivel('Retornos e glosas indisponíveis'), 'A aba sem backend não mostrou a limitação.');
  await clicar('Configurações');
  const contratos = await aguardar(() => [...document.querySelectorAll('nav[aria-label="Preparação do faturamento"] button')]
    .find(el => el.textContent.trim().startsWith('Contratos e tarifas')), 'Grupo Contratos e tarifas ausente.');
  contratos.click();
  await clicar('Abrir contrato');
  await aguardar(() => textoVisivel('Tarifas contratuais'), 'O detalhe de configuração não abriu.');
  await aguardar(dialogo, 'Drawer de contrato indisponível.');
  dialogo().dispatchEvent(new Event('cancel', { cancelable: true }));
  await aguardar(() => !dialogo(), 'A conferência do contrato continuou aberta.');
  const aba = document.querySelector('[role="tab"][aria-selected="true"]');
  aba.focus();
  aba.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
  await aguardar(() => document.activeElement?.textContent === 'A faturar', 'A primeira aba não recebeu foco via Home.');
  casos.push('Configurações, retornos indisponíveis e teclado nas abas');
  return { casos, duracaoMs: Math.round(performance.now() - inicio) };
}

function medir() {
  const app = document.querySelector('.tiss-app');
  const tabela = document.querySelector('.tiss-tabela');
  const fila = document.querySelector('.tiss-linha');
  return { viewport: `${innerWidth}x${innerHeight}`, tela: document.querySelector('h1')?.textContent,
    semRolagemHorizontal: document.documentElement.scrollWidth <= innerWidth + 1 && app?.scrollWidth <= app?.clientWidth + 1,
    fila: tabela ? (getComputedStyle(tabela).display === 'grid' ? 'fichas' : 'tabela') : 'vazia',
    menorControle: app && Math.min(...[...app.querySelectorAll('.tiss-filtros input, .tiss-filtros select, .tiss-segmentos button')]
      .map(el => el.getBoundingClientRect().height)),
    linhaVisivel: visivel(fila) };
}

window.addEventListener('message', async evento => {
  if (evento.source !== parent || !['executar', 'medir', 'reiniciar'].includes(evento.data?.tiss)) return;
  const { tiss } = evento.data;
  try {
    if (tiss === 'reiniciar') exibir();
    const verificacao = tiss === 'executar' ? await executar() : null;
    parent.postMessage({ tiss, estado: 'aprovado', verificacao, layout: medir() }, '*');
  } catch (erro) {
    parent.postMessage({ tiss, estado: 'falhou', erro: erro.message, layout: medir() }, '*');
  }
});
exibir();
