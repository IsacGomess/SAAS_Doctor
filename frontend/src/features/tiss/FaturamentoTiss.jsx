import { useRef, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { capacidadesTiss } from './tissApi';
import { codigoErro, erroTiss } from './selecaoTiss';
import { Estado, Icone } from './PainelTiss';
import { FilaTiss } from './FilaTiss';
import { LotesTiss } from './LotesTiss';
import { ConfiguracoesTiss } from './ConfiguracoesTiss';
import './FaturamentoTiss.css';

const abas = [
  ['fila', 'A faturar', 'clipboard2-check'],
  ['lotes', 'Lotes', 'archive'],
  ['retornos', 'Retornos e glosas', 'arrow-return-left'],
  ['configuracoes', 'Configurações', 'sliders']
];

function AcessoRestrito({ configurar = false }) {
  return <Estado titulo={configurar ? 'Configurações restritas' : 'Acesso restrito ao faturamento'} icone="shield-lock">
    Solicite a permissão TISS ao administrador da clínica.
  </Estado>;
}

function AreaFaturamento({ capacidades }) {
  const podeFaturar = capacidades.includes(capacidadesTiss.faturar);
  const podeConfigurar = capacidades.includes(capacidadesTiss.configurar);
  const podeBaixar = capacidades.includes(capacidadesTiss.exportar);
  const [ativa, setAtiva] = useState(podeFaturar ? 'fila' : 'configuracoes');
  const [contrato, setContrato] = useState(null);
  const [versaoConfiguracao, setVersaoConfiguracao] = useState(0);
  const botoes = useRef(new Map());

  function navegarTeclado(evento, indice) {
    const ultimo = abas.length - 1;
    const destino = {
      ArrowRight: (indice + 1) % abas.length,
      ArrowLeft: (indice + ultimo) % abas.length,
      Home: 0,
      End: ultimo
    }[evento.key];
    if (destino === undefined) return;
    evento.preventDefault();
    setAtiva(abas[destino][0]);
    botoes.current.get(abas[destino][0])?.focus();
  }

  return <>
    <div className="tiss-abas" role="tablist" aria-label="Seções de faturamento">
      {abas.map(([id, nome, icone], indice) => <button key={id} type="button" id={`tiss-aba-${id}`}
        ref={elemento => { if (elemento) botoes.current.set(id, elemento); else botoes.current.delete(id); }}
        role="tab" aria-selected={ativa === id} aria-controls={`tiss-painel-${id}`} tabIndex={ativa === id ? 0 : -1}
        onClick={() => { if (id === 'configuracoes' && ativa !== id) setContrato(null); setAtiva(id); }}
        onKeyDown={evento => navegarTeclado(evento, indice)}>
        <Icone nome={icone} />{nome}
      </button>)}
    </div>
    {abas.map(([id]) => <section key={id} id={`tiss-painel-${id}`} role="tabpanel" tabIndex={0}
      aria-labelledby={`tiss-aba-${id}`} hidden={ativa !== id} className="tiss-painel-aba">
      {id === 'fila' && (podeFaturar ? <FilaTiss ativa={ativa === 'fila'} versaoConfiguracao={versaoConfiguracao}
        podeBaixar={podeBaixar} podeComprovar={capacidades.includes(capacidadesTiss.autorizar)}
        abrirLotes={() => setAtiva('lotes')} abrirContrato={podeConfigurar ? codigo => { setContrato(codigo); setAtiva('configuracoes'); } : null} />
        : <div className="tiss-superficie"><AcessoRestrito /></div>)}
      {id === 'lotes' && ativa === id && (podeFaturar ? <LotesTiss podeBaixar={podeBaixar} />
        : <div className="tiss-superficie"><AcessoRestrito /></div>)}
      {id === 'retornos' && ativa === id && <div className="tiss-superficie">
        {podeFaturar ? <Estado titulo="Retornos e glosas indisponíveis" icone="arrow-return-left"
          acao={<button className="tiss-acao" onClick={() => setAtiva('lotes')}>Abrir histórico de lotes</button>}>
          A consulta e o registro de protocolos, recebimentos e glosas ainda não estão disponíveis.
        </Estado> : <AcessoRestrito />}
      </div>}
      {id === 'configuracoes' && ativa === id && (podeConfigurar ? <ConfiguracoesTiss inicial={contrato}
        aoAlterar={() => setVersaoConfiguracao(versao => versao + 1)} />
        : <div className="tiss-superficie"><AcessoRestrito configurar /></div>)}
    </section>)}
  </>;
}

export default function FaturamentoTiss() {
  const { contextoTiss } = useOutletContext();
  const capacidades = contextoTiss.dados?.capacidades ?? [];
  const status = contextoTiss.erro?.response?.status;
  const desativado = codigoErro(contextoTiss.erro) === 'TISS_DESABILITADO';
  const restrito = status === 401 || status === 403;
  const disponivel = capacidades.some(capacidade => [capacidadesTiss.faturar, capacidadesTiss.configurar].includes(capacidade));

  return <div className="tiss-app">
    <header className="tiss-topo">
      <div><h1>Faturamento TISS</h1><p>Guias SP/SADT, lotes e arquivos da clínica.</p></div>
    </header>
    {contextoTiss.carregando && <div className="tiss-superficie"><Estado titulo="Verificando acesso ao TISS" carregando /></div>}
    {contextoTiss.erro && <div className="tiss-superficie">
      <Estado titulo={desativado ? 'Faturamento TISS desativado' : restrito ? 'Acesso restrito ao faturamento' : 'Faturamento indisponível'}
        icone={restrito || desativado ? 'shield-lock' : 'exclamation-circle'}
        acao={restrito || desativado ? <Link className="tiss-acao" to="/dashboard">Voltar ao Dashboard</Link>
          : <button className="tiss-acao" onClick={contextoTiss.recarregar}>Tentar novamente</button>}>
        {desativado ? 'A área será exibida quando o módulo estiver habilitado para uso.'
          : restrito ? 'Solicite acesso ao administrador da clínica.'
            : erroTiss(contextoTiss.erro, 'Confira a conexão e tente novamente.')}
      </Estado>
    </div>}
    {contextoTiss.dados && (disponivel ? <AreaFaturamento key={contextoTiss.dados.clinicaId} capacidades={capacidades} />
      : <div className="tiss-superficie"><AcessoRestrito /></div>)}
  </div>;
}
