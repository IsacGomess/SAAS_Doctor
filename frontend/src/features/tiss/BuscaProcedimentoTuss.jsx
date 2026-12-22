import { useCallback, useId, useState } from 'react';
import { pesquisarProcedimentosTuss } from './tissApi';
import { codigoErro, dataBR, erroTiss } from './selecaoTiss';
import { useConsultaTiss } from './useConsultaTiss';
import './BuscaProcedimentoTuss.css';

const aguardarDigitacao = signal => new Promise((resolve, reject) => {
  function abortar() {
    clearTimeout(tempo);
    reject(signal.reason);
  }
  const tempo = setTimeout(() => {
    signal.removeEventListener('abort', abortar);
    resolve();
  }, 250);
  signal.addEventListener('abort', abortar, { once: true });
});

function mensagemSemResultado(motivo, data) {
  if (motivo === 'codigo_ausente') return 'Código não encontrado nesta edição. Confira os oito dígitos ou busque pelo nome.';
  if (motivo === 'codigo_fora_da_vigencia') return 'O código existe, mas está fora de vigência em ' + dataBR(data) + '.';
  return 'Nenhum procedimento vigente encontrado em ' + dataBR(data) + '. Tente outro nome ou código.';
}

export default function BuscaProcedimentoTuss({ data, versao, selecionado, aoSelecionar, desabilitado = false, erro }) {
  const id = useId();
  const listaId = id + '-opcoes';
  const mensagemId = id + '-mensagem';
  const opcaoId = indice => listaId + '-' + indice;
  const [texto, setTexto] = useState('');
  const [aberto, setAberto] = useState(false);
  const [indice, setIndice] = useState(-1);
  const termo = texto.trim();
  const carregar = useCallback(async signal => {
    await aguardarDigitacao(signal);
    return pesquisarProcedimentosTuss(termo, data, versao, signal);
  }, [termo, data, versao]);
  const indisponivel = desabilitado || !data;
  const consulta = useConsultaTiss(carregar, aberto && !indisponivel && !selecionado && termo.length >= 2);
  const itens = consulta.dados?.itens ?? [];
  const mostrar = aberto && !selecionado && itens.length > 0;
  const temAtivo = mostrar && itens[indice] !== undefined;
  const carregando = consulta.carregando;
  const erroCatalogo = codigoErro(consulta.erro) === 'TISS_CATALOGO_NAO_ENCONTRADO';
  const erroConsulta = consulta.erro && erroTiss(consulta.erro, 'Não foi possível consultar os procedimentos. Tente novamente.');
  const campoInvalido = Boolean(erro || consulta.dados?.motivo);
  const mensagem = erro || erroConsulta || (carregando ? 'Buscando procedimentos…' :
    consulta.dados && !itens.length ? mensagemSemResultado(consulta.dados.motivo, data) :
    mostrar ? itens.length + (itens.length === 1 ? ' procedimento disponível.' : ' procedimentos disponíveis.') :
    !data ? 'Informe o início da vigência para pesquisar.' : '');

  function escolher(item) {
    aoSelecionar({ ...item, versao: consulta.dados.versao });
    setAberto(false);
    setTexto('');
    setIndice(-1);
  }

  function mudar(evento) {
    setTexto(evento.target.value);
    setIndice(-1);
    setAberto(true);
    if (selecionado) aoSelecionar(null);
  }

  function navegar(evento) {
    if (evento.nativeEvent.isComposing) return;
    if (evento.key === 'Escape' && aberto) {
      evento.preventDefault();
      setAberto(false);
      setIndice(-1);
    } else if (evento.key === 'Enter' && !selecionado) {
      evento.preventDefault();
      if (itens.length) escolher(itens[temAtivo ? indice : 0]);
    } else if (evento.key === 'ArrowDown' || evento.key === 'ArrowUp') {
      if (selecionado) return;
      evento.preventDefault();
      if (!aberto) setAberto(true);
      if (!itens.length) return;
      const novo = evento.key === 'ArrowDown' ? (temAtivo ? Math.min(indice + 1, itens.length - 1) : 0)
        : (temAtivo ? Math.max(indice - 1, 0) : itens.length - 1);
      setIndice(novo);
      document.getElementById(opcaoId(novo))?.scrollIntoView({ block: 'nearest' });
    }
  }

  const valor = selecionado ? [selecionado.codigo, selecionado.termo].filter(Boolean).join(' · ') : texto;
  return <div className="tiss-campo tiss-busca-procedimento" onBlur={evento => {
    if (!evento.currentTarget.contains(evento.relatedTarget)) {
      setAberto(false);
      setIndice(-1);
    }
  }}>
    <label htmlFor={id}>Buscar procedimento TUSS</label>
    <input id={id} type="text" role="combobox" autoComplete="off" aria-autocomplete="list" aria-expanded={mostrar}
      aria-controls={listaId} aria-activedescendant={temAtivo ? opcaoId(indice) : undefined}
      aria-describedby={mensagem ? mensagemId : undefined} aria-invalid={campoInvalido || undefined}
      placeholder="Nome ou código de 8 dígitos" disabled={indisponivel} maxLength={80} value={valor}
      onChange={mudar} onFocus={evento => {
        setAberto(true);
        if (selecionado) evento.currentTarget.select();
      }} onKeyDown={navegar} />
    <ul id={listaId} role="listbox" aria-label="Procedimentos TUSS" className="tiss-opcoes-procedimento" hidden={!mostrar}>
      {mostrar && itens.map((item, posicao) => {
        const opcao = opcaoId(posicao);
        return <li key={item.codigo} role="none">
          <button id={opcao} type="button" role="option" tabIndex={-1} aria-selected={indice === posicao}
            aria-label={'Selecionar procedimento ' + item.codigo} aria-describedby={opcao + '-termo'}
            onMouseDown={evento => evento.preventDefault()} onClick={() => escolher(item)}>
            <span id={opcao + '-termo'}>{item.termo}</span><small>{item.codigo}</small>
          </button>
        </li>;
      })}
    </ul>
    {mensagem && <small id={mensagemId} className={campoInvalido || erroConsulta ? 'tiss-procedimento-erro' : 'tiss-muted'}
      role={campoInvalido || erroConsulta ? 'alert' : 'status'}>{mensagem}</small>}
    {erroConsulta && !erroCatalogo && <button type="button" className="tiss-link tiss-repetir-busca" onClick={consulta.recarregar}>
      Tentar novamente
    </button>}
  </div>;
}
