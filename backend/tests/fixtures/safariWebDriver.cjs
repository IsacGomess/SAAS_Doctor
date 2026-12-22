const { setTimeout: pausar } = require('node:timers/promises');

const chaveElemento = 'element-6066-11e4-a52e-4f735466cecf';

function rotaWebDriver(caminho) {
  return caminho.replace(/\/session\/[^/]+/, '/session/:sessao').replace(/\/element\/[^/]+/, '/element/:elemento');
}

async function lerRespostaWebDriver(resposta, metodo, caminho) {
  if (resposta.status === 204) return null;
  const texto = await resposta.text();
  let corpo;
  try {
    corpo = JSON.parse(texto);
  } catch {
    // Uma resposta vazia ou fora do protocolo ainda precisa identificar o comando e o status HTTP.
  }
  const valor = corpo?.value;
  if (resposta.ok && corpo && Object.hasOwn(corpo, 'value')) return valor;

  const rota = rotaWebDriver(caminho);
  const codigo = valor?.error || (resposta.ok ? 'resposta inválida' : 'falha HTTP');
  const mensagemRemota = typeof valor?.message === 'string' ? valor.message.trim() : '';
  const detalhe = mensagemRemota || resposta.statusText || (texto.trim() ? 'resposta fora do protocolo' : 'resposta vazia');
  const erro = new Error('Safari WebDriver ' + metodo + ' ' + rota + ' [HTTP ' + resposta.status + ' · ' + codigo + '] ' + detalhe);
  Object.assign(erro, {
    name: 'ErroWebDriver', metodo, rota, codigo, statusHttp: resposta.status, mensagemRemota,
    pilhaRemota: typeof valor?.stacktrace === 'string' ? valor.stacktrace.slice(0, 4_000) : undefined
  });
  throw erro;
}

async function repetirLeituraDoDocumento(ler, esperar = pausar) {
  for (let tentativa = 0; ; tentativa++) {
    try {
      return await ler();
    } catch (erro) {
      if (tentativa === 2 || erro.name !== 'ErroWebDriver' || erro.codigo !== 'no such frame' ||
          erro.statusHttp !== 404 || erro.rota !== '/session/:sessao/execute/sync') throw erro;
      await esperar(100 * (tentativa + 1));
    }
  }
}

// Executada dentro do navegador. A referência retornada só pode ser usada no clique nativo.
function inspecionarClique(rotulo, escopo) {
  const area = escopo ? document.querySelector(escopo) : (document.querySelector('dialog:modal') ?? document);
  const tipos = 'button, a, summary, label:has(input[type=checkbox]), input[type=checkbox]';
  const tituloNoEscopo = Boolean(escopo && area?.getAttribute?.('title') === rotulo);
  const elementos = tituloNoEscopo || area?.matches?.(tipos) ? [area] : [...(area?.querySelectorAll(tipos) ?? [])];
  const candidatos = tituloNoEscopo ? elementos :
    elementos.filter(el => el.innerText.trim() === rotulo || el.getAttribute('aria-label') === rotulo);
  if (!candidatos.length) return { estado: { situacao: 'ausente' } };

  const visivel = el => {
    const rect = el.getClientRects()[0];
    return rect?.width > 0 && rect.height > 0 && getComputedStyle(el).visibility === 'visible';
  };
  const desabilitado = el => el.matches(':disabled, [aria-disabled="true"]');
  const controle = candidatos.find(el => visivel(el) && !desabilitado(el)) ?? candidatos[0];
  const formulario = controle.form ?? controle.closest('form');
  const estado = {
    correspondencias: candidatos.length,
    indiceFormulario: [...document.forms].indexOf(formulario),
    tag: controle.tagName,
    tipo: controle.getAttribute('type'),
    desabilitado: desabilitado(controle),
    visivel: visivel(controle)
  };
  if (estado.desabilitado || !estado.visivel) {
    return { estado: { ...estado, situacao: estado.visivel ? 'desabilitado' : 'oculto' } };
  }

  function medir() {
    const rect = controle.getClientRects()[0];
    if (!rect) return { situacao: 'oculto' };
    const limites = { esquerda: rect.left, topo: rect.top, largura: rect.width, altura: rect.height };
    const esquerda = Math.max(0, rect.left);
    const direita = Math.min(document.documentElement.clientWidth, rect.right);
    const topo = Math.max(0, rect.top);
    const fundo = Math.min(document.documentElement.clientHeight, rect.bottom);
    if (esquerda >= direita || topo >= fundo) return { situacao: 'fora-da-tela', limites };
    const ponto = { x: Math.floor((esquerda + direita) / 2), y: Math.floor((topo + fundo) / 2) };
    const atingido = document.elementFromPoint(ponto.x, ponto.y);
    if (atingido && controle.contains(atingido)) return { situacao: 'pronto', limites, ponto };
    return {
      situacao: 'encoberto', limites, ponto,
      bloqueador: atingido && { tag: atingido.tagName, id: atingido.id, classe: atingido.getAttribute('class') }
    };
  }

  let posicao = medir();
  if (posicao.situacao !== 'pronto') {
    controle.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    posicao = medir();
  }
  return {
    estado: { ...estado, ...posicao },
    ...(posicao.situacao === 'pronto' && { elemento: controle })
  };
}

function textoDoRotulo(rotulo) {
  return Array.from(rotulo?.childNodes ?? [], no => no.nodeType === Node.TEXT_NODE ? no.textContent : '').join('').trim();
}

function scriptNaPagina(funcao) {
  return `${textoDoRotulo.toString()}\nreturn (${funcao})(...arguments)`;
}

function preencherCampo(alvo, valor, porTexto, escopo) {
  const area = escopo ? document.querySelector(escopo) : (document.querySelector('dialog:modal') ?? document);
  if (!area) return false;
  const rotulo = [...area.querySelectorAll('label')].find(el =>
    textoDoRotulo(el) === alvo && el.getClientRects().length);
  const campo = (rotulo?.control ?? rotulo?.parentElement?.querySelector('input, select, textarea')) ??
    [...area.querySelectorAll('[placeholder], [aria-label]')].find(el =>
      (el.placeholder === alvo || el.getAttribute('aria-label') === alvo) && el.getClientRects().length);
  if (!campo || campo.matches(':disabled')) return false;
  const escolher = porTexto ? item => item.textContent.trim().includes(valor) : item => item.value === valor;
  const selecionado = campo instanceof HTMLSelectElement ? [...campo.options].find(escolher)?.value : valor;
  if (selecionado === undefined) return false;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(campo), 'value').set.call(campo, selecionado);
  campo.dispatchEvent(new Event('input', { bubbles: true }));
  campo.dispatchEvent(new Event('change', { bubbles: true }));
  return { valor: selecionado };
}

// Registra o estado atual dos campos sem ler cookies, storage ou valores de credenciais.
function inspecionarPagina(indiceFormulario) {
  const formularios = [...document.forms];
  const selecionado = formularios[indiceFormulario];
  const relevantes = selecionado?.getClientRects().length
    ? [selecionado] : formularios.filter(form => form.getClientRects().length);
  const credencial = input => ['password', 'hidden'].includes(input.type) ||
    /senha|password|token|csrf|secret|segredo|chave|api[-_ ]?key/i.test([
      input.name, input.id, input.autocomplete, input.placeholder, input.getAttribute('aria-label'),
      ...Array.from(input.labels ?? [], textoDoRotulo)
    ].join(' '));
  const identificar = el => el && { tag: el.tagName, id: el.id, nome: el.name, classe: el.getAttribute('class') };
  const limpo = document.documentElement.cloneNode(true);
  limpo.querySelectorAll('script').forEach(el => el.remove());
  const campos = document.querySelectorAll('input, select, textarea');
  const copias = limpo.querySelectorAll('input, select, textarea');
  campos.forEach((input, indice) => {
    if (!credencial(input)) return;
    copias[indice].removeAttribute('value');
    if (input.tagName === 'TEXTAREA') copias[indice].textContent = '';
  });
  return {
    dom: limpo.outerHTML,
    contexto: {
      pagina: location.pathname, titulo: document.title, estadoDocumento: document.readyState,
      viewport: { largura: innerWidth, altura: innerHeight, scrollX, scrollY },
      foco: identificar(document.activeElement),
      alertas: [...document.querySelectorAll('[role="alert"]')].filter(el => el.getClientRects().length)
        .map(el => el.innerText.trim()),
      formularios: relevantes.map(form => ({
        indice: formularios.indexOf(form), titulo: form.querySelector('h1, h2, h3, legend')?.textContent.trim(),
        semValidacao: form.noValidate,
        campos: [...form.elements].filter(el => el.matches('input, select, textarea')).map(el => ({
          ...identificar(el), tipo: el.type, rotulo: el.getAttribute('aria-label') ?? textoDoRotulo(el.labels?.[0]),
          obrigatorio: el.required, desabilitado: el.matches(':disabled'), valido: el.validity.valid,
          ...(credencial(el) ? { valor: '[omitido]' } : {
            valor: el.value, mensagemValidacao: el.validationMessage,
            ...('checked' in el && { marcado: el.checked })
          })
        }))
      }))
    }
  };
}

module.exports = {
  chaveElemento, rotaWebDriver, lerRespostaWebDriver, repetirLeituraDoDocumento,
  scriptNaPagina, inspecionarClique, preencherCampo, inspecionarPagina
};
