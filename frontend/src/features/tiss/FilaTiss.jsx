import { useEffect, useRef, useState } from 'react';
import { consultarFila, fecharLotes, preverLotes } from './tissApi';
import { competenciaBR, criarSelecao, dataBR, erroTiss, filtrarFila, filtrosVazios,
  pendenciasDaSessao, removerSessoes, selecionarSessoes, valorBR } from './selecaoTiss';
import { Aviso, Drawer, Estado, Icone } from './PainelTiss';
import { DadosEmComum, EditarGuia, Pendencias } from './ConferenciaTiss';
import { LotesArquivados } from './LotesTiss';
import { useConsultaTiss } from './useConsultaTiss';
import { ExecucoesPendentesTiss } from './ExecucoesPendentesTiss';
import { ErroAcao } from './ErrosFormulario';

const primeiraPagina = signal => consultarFila(undefined, signal);
const opcoes = mapa => [...mapa].filter(([, nome]) => nome).sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));

function Indicador({ titulo, valor, icone, tom, detalhe }) {
  return <div className={'tiss-indicador ' + (tom ?? '')}>
    <span className="tiss-indicador-rotulo"><span><Icone nome={icone} /></span>{titulo}</span>
    <strong>{valor}</strong>{detalhe && <small>{detalhe}</small>}
  </div>;
}

function CheckGrupo({ rotulo, marcado, parcial, alternar, desativado }) {
  const input = useRef(null);
  useEffect(() => { input.current.indeterminate = parcial; }, [parcial]);
  return <label className="tiss-check">
    <input ref={input} type="checkbox" aria-label={rotulo} checked={marcado} disabled={desativado} onChange={alternar} />
  </label>;
}

function Filtros({ valores, mudar, operadoras, profissionais }) {
  const alterar = evento => mudar(evento.target.name, evento.target.value);
  return <div className="tiss-filtros" aria-label="Filtros da fila carregada">
    <label className="tiss-campo tiss-busca">Paciente ou guia
      <span><Icone nome="search" /><input name="paciente" type="search" value={valores.paciente}
        placeholder="Nome ou número da guia" onChange={alterar} /></span>
    </label>
    <label className="tiss-campo">Convênio<select name="operadora" value={valores.operadora} onChange={alterar}>
      <option value="">Todos</option>{operadoras.map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
    </select></label>
    <label className="tiss-campo">Profissional<select name="profissional" value={valores.profissional} onChange={alterar}>
      <option value="">Todos</option>{profissionais.map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
    </select></label>
    <label className="tiss-campo">Competência<input name="competencia" type="month" value={valores.competencia}
      placeholder="AAAA-MM" pattern="[0-9]{4}-[0-9]{2}" onChange={alterar} /></label>
  </div>;
}

function ResumoPrevia({ previa, guias, abrirGuia }) {
  if (!previa) return null;
  const { guias: previstas, lotes, pendencias, valida } = previa;
  const total = lotes.reduce((valor, lote) => valor + lote.valorCentavos, 0);
  const sessoes = previstas.reduce((quantidade, guia) => quantidade + guia.sessoesIds.length, 0);
  return <>
    {valida && <div className="tiss-resumo-valores">
      <span><strong>{previstas.length}</strong> guias</span><span><strong>{sessoes}</strong> sessões</span>
      <span><strong>{lotes.length}</strong> {lotes.length === 1 ? 'lote' : 'lotes'}</span>
      <span><strong>{valorBR(total)}</strong> total</span>
    </div>}
    {lotes.length > 0 && <><h3>Remessas previstas</h3><ul className="tiss-lista-lotes">
      {lotes.map((lote, indice) => <li key={indice} className="tiss-lote">
        <div><strong>Operadora ANS {lote.registroAns} · {lote.formato.toUpperCase()}</strong>
          <small>{lote.competencias.map(competenciaBR).join(' · ')} · {lote.quantidadeGuias} guias</small></div>
        <strong className="tiss-valor">{valorBR(lote.valorCentavos)}</strong>
      </li>)}
    </ul></>}
    {pendencias.some(item => !item.autorizacaoId) && <Aviso tom="erro"><Pendencias itens={pendencias.filter(item => !item.autorizacaoId)} /></Aviso>}
    <h3>{valida ? 'Guias conferidas' : 'Conferência por autorização'}</h3>
    <ul className="tiss-lista-previa">
      {guias.map(guia => {
        const problemas = pendencias.filter(item => item.autorizacaoId === guia.id);
        const prontas = previstas.filter(item => item.autorizacaoId === guia.id);
        if (valida) return <li key={guia.id}><details className="tiss-previa-guia">
          <summary>
            <span><strong>{guia.pacienteNome ?? 'Paciente indisponível'}</strong>
              <small>{guia.dispensada ? 'Dispensa contratual' : `Autorização ${guia.numeroGuia}`} · {prontas.length} {prontas.length === 1 ? 'guia' : 'guias'}</small></span>
            <strong>{valorBR(prontas.reduce((valor, item) => valor + item.valorCentavos, 0))}</strong>
            <Icone nome="chevron-down" />
          </summary>
          {prontas.map((prevista, indice) => <div className="tiss-previa-sessoes" key={indice}>
            <strong>{prevista.competencia ? competenciaBR(prevista.competencia) : 'Sessões agrupadas'} · {valorBR(prevista.valorCentavos)}</strong>
            <ul>{guia.sessoes.filter(sessao => prevista.sessoesIds.includes(sessao.id)).map(sessao =>
              <li key={sessao.id}>{dataBR(sessao.dataRealizacao)} · TUSS {sessao.codigoTuss}</li>)}</ul>
          </div>)}
        </details></li>;
        return <li key={guia.id}>
          <div className="tiss-linha-previa">
            <div><strong>{guia.pacienteNome ?? 'Paciente indisponível'}</strong>
              <small>{guia.dispensada ? 'Dispensa contratual' : `Autorização ${guia.numeroGuia}`}</small></div>
            <button className="tiss-link" onClick={() => abrirGuia(guia.id)}>{problemas.length ? 'Corrigir' : 'Conferir'}</button>
          </div>
          <Pendencias itens={problemas} sessoes={guia.sessoes} />
        </li>;
      })}
    </ul>
  </>;
}

export function FilaTiss({ podeBaixar, podeComprovar, abrirLotes, abrirContrato }) {
  const fila = useConsultaTiss(primeiraPagina);
  const [atualizacao, setAtualizacao] = useState(0);
  const [paginacao, setPaginacao] = useState(null);
  const [filtros, setFiltros] = useState(filtrosVazios);
  const [selecao, setSelecao] = useState(new Map());
  const [complementos, setComplementos] = useState({});
  const [comprovadas, setComprovadas] = useState(new Set());
  const [conferidas, setConferidas] = useState(new Map());
  const [drawer, setDrawer] = useState(null);
  const [previa, setPrevia] = useState(null);
  const [resultado, setResultado] = useState(null);
  const [operacao, setOperacao] = useState('');
  const [noticia, setNoticia] = useState(null);
  const [falha, setFalha] = useState('');
  const [carregandoMais, setCarregandoMais] = useState(false);
  const [falhaMais, setFalhaMais] = useState('');
  const [comando, setComando] = useState(null);
  const extras = paginacao?.versao === fila.versao ? paginacao : null;
  const cursor = extras ? extras.cursor : fila.dados?.proximoCursor;
  const itens = [...(fila.dados?.itens ?? []), ...(extras?.itens ?? [])].map(guia => ({
    ...guia, sessoes: guia.sessoes.map(sessao => comprovadas.has(sessao.id) ? { ...sessao, comprovada: true,
      pendencias: sessao.pendencias.filter(code => code !== 'TISS_COMPROVACAO_NECESSARIA') } : sessao)
  }));
  const contextoFila = fila.dados?.contexto;
  const operadoras = opcoes(new Map([...(contextoFila?.operadoras ?? []), ...itens.map(guia => [guia.operadoraId, guia.operadoraNome])]));
  const profissionais = opcoes(new Map([...(contextoFila?.profissionais ?? []), ...itens.flatMap(guia => [
    [guia.solicitanteId, guia.solicitanteNome], ...guia.sessoes.map(sessao => [sessao.executanteId, sessao.executanteNome])
  ])]));
  const visiveis = filtrarFila(itens, filtros, conferidas);
  const pendencias = (guia, sessao) => pendenciasDaSessao(conferidas, guia.id, sessao);
  const aceitas = (guia, sessao) => !pendencias(guia, sessao).length;
  const totalSessoes = [...selecao.values()].reduce((total, ids) => total + ids.size, 0);
  const idsVisiveis = visiveis.reduce((total, guia) => total + guia.sessoes.filter(sessao => selecao.get(guia.id)?.has(sessao.id)).length, 0);
  const bloqueadas = visiveis.filter(guia => guia.sessoes.some(sessao => !aceitas(guia, sessao))).length;
  const guiaAberta = drawer?.tipo === 'guia' ? itens.find(guia => guia.id === drawer.id) : null;
  const ocupada = Boolean(operacao);

  function invalidarPrevia() {
    setPrevia(null);
    setFalha('');
    setComando(null);
  }

  function alterarSelecao(grupos, adicionar, filtro = aceitas) {
    invalidarPrevia();
    if (!adicionar) {
      setSelecao(grupos.reduce(removerSessoes, selecao));
      setNoticia(null);
      return;
    }
    const proxima = selecionarSessoes(selecao, grupos, filtro);
    setSelecao(proxima.selecao);
    setNoticia(proxima.limite ? { tom: 'info', texto: 'Limite de 50 autorizações ou 300 sessões por revisão.' } : null);
  }

  function limparPendencias(ids) {
    setConferidas(atual => {
      const mapa = new Map(atual);
      for (const id of ids) mapa.delete(id);
      return mapa;
    });
    invalidarPrevia();
  }

  function atualizar() {
    fila.recarregar();
    setAtualizacao(valor => valor + 1);
    setSelecao(new Map());
    setConferidas(new Map());
    setComprovadas(new Set());
    setNoticia(null);
    setFalhaMais('');
    invalidarPrevia();
  }

  async function carregarMais() {
    if (carregandoMais || !cursor) return;
    setCarregandoMais(true);
    setFalhaMais('');
    try {
      const pagina = await consultarFila(cursor);
      setPaginacao({ versao: fila.versao, itens: [...(extras?.itens ?? []), ...pagina.itens], cursor: pagina.proximoCursor });
    } catch (falha) {
      setFalhaMais(erroTiss(falha, 'Não foi possível carregar mais atendimentos.'));
    } finally {
      setCarregandoMais(false);
    }
  }

  async function prever() {
    if (!selecao.size || ocupada) return;
    const entrada = criarSelecao(selecao, complementos);
    setOperacao('prevendo');
    setDrawer({ tipo: 'previa' });
    setResultado(null);
    invalidarPrevia();
    try {
      const dados = await preverLotes(entrada);
      setPrevia(dados);
      setConferidas(atual => {
        const mapa = new Map(atual);
        for (const { autorizacaoId } of entrada) mapa.set(autorizacaoId, dados.pendencias.filter(p => p.autorizacaoId === autorizacaoId));
        return mapa;
      });
      if (dados.valida && dados.previewToken) {
        setComando({ selecao: entrada, previewToken: dados.previewToken, requestId: crypto.randomUUID() });
      }
    } catch (falha) {
      setFalha(erroTiss(falha, 'Não foi possível validar a seleção. Tente novamente.'));
    } finally {
      setOperacao('');
    }
  }

  async function fecharLote() {
    if (!comando || ocupada) return;
    setOperacao('fechando');
    setFalha('');
    try {
      const emissao = await fecharLotes(comando);
      setResultado(emissao);
      setComplementos(atual => Object.fromEntries(Object.entries(atual).filter(([id]) => !selecao.has(id))));
      atualizar();
      setNoticia({ tom: 'sucesso', texto: 'Lotes fechados e disponíveis no histórico.' });
    } catch (falha) {
      if (falha.response?.status === 409) invalidarPrevia();
      setFalha(erroTiss(falha, 'O resultado do fechamento é incerto. Tente novamente para verificar a mesma solicitação.'));
    } finally {
      setOperacao('');
    }
  }

  function retirarImpedidas() {
    const bloqueios = new Set(previa.pendencias.map(item => item.autorizacaoId).filter(Boolean));
    setSelecao(new Map([...selecao].filter(([id]) => !bloqueios.has(id))));
    setDrawer(null);
    invalidarPrevia();
    setNoticia({ tom: 'info', texto: 'Autorizações com pendências retiradas da seleção.' });
  }

  const valorConferido = previa?.valida ? valorBR(previa.lotes.reduce((total, lote) => total + lote.valorCentavos, 0)) : '—';
  const temFiltro = Object.keys(filtros).some(chave => filtros[chave] !== filtrosVazios[chave]);
  const botaoRevisar = <button type="button" className="tiss-acao tiss-primaria" onClick={prever} disabled={!selecao.size || ocupada || fila.carregando}>
    <Icone nome="clipboard-check" /> Revisar lote
  </button>;

  return <div className={selecao.size ? 'tiss-fila-com-selecao' : undefined}>
    <div className="tiss-indicadores" aria-label="Resumo da fila">
      <Indicador titulo="Autorizações no recorte" valor={fila.carregando ? '—' : visiveis.length} icone="file-earmark-medical" detalhe="Com sessões a faturar" />
      <Indicador titulo="Com pendência" valor={fila.carregando ? '—' : bloqueadas} icone="exclamation-circle" tom="tiss-alerta" detalhe="No recorte carregado" />
      <Indicador titulo="Sessões selecionadas" valor={totalSessoes} icone="check2-square" tom="tiss-neutro" />
      <Indicador titulo="Valor conferido" valor={valorConferido} icone="cash-stack" detalhe={previa?.valida ? 'Total da seleção validada' : 'Disponível após a prévia'} />
    </div>
    <section className="tiss-superficie" aria-labelledby="tiss-fila-titulo">
      <header className="tiss-secao-topo">
        <div><h2 id="tiss-fila-titulo">Atendimentos a faturar</h2><p>Sessões realizadas em autorizações SP/SADT.</p></div>
        <button className="tiss-acao tiss-icone" aria-label="Atualizar atendimentos" title="Atualizar atendimentos"
          onClick={atualizar} disabled={fila.carregando || carregandoMais || ocupada}><Icone nome="arrow-clockwise" /></button>
      </header>
      {podeComprovar && <ExecucoesPendentesTiss key={atualizacao} aoVincular={fila.recarregar} filtros={filtros} />}
      <Filtros valores={filtros} mudar={(chave, valor) => setFiltros(atual => ({ ...atual, [chave]: valor }))}
        operadoras={operadoras} profissionais={profissionais} />
      <div className="tiss-fila-toolbar">
        <div className="tiss-segmentos" aria-label="Situação na fila">
          {['todas', 'pendentes'].map(situacao => <button type="button" key={situacao}
            aria-pressed={situacao === filtros.situacao} onClick={() => setFiltros(atual => ({ ...atual, situacao }))}>
            {situacao === 'todas' ? 'Todas' : 'Com pendências'}
          </button>)}
        </div>
        <button type="button" className="tiss-acao" disabled={!visiveis.some(guia => guia.sessoes.some(sessao => aceitas(guia, sessao)))}
          onClick={() => alterarSelecao(visiveis, true)}><Icone nome="check2-all" /> Selecionar elegíveis</button>
        {temFiltro && <button type="button" className="tiss-acao" onClick={() => setFiltros(filtrosVazios)}>Limpar filtros</button>}
      </div>
      {noticia && <Aviso tom={noticia.tom}>{noticia.texto}</Aviso>}
      {fila.carregando && <Estado titulo="Carregando atendimentos" carregando />}
      {fila.erro && <Estado titulo="Não foi possível carregar os atendimentos" icone="exclamation-circle"
        acao={<button className="tiss-acao" onClick={atualizar}>Tentar novamente</button>}>
        {erroTiss(fila.erro, 'Confira a conexão e tente novamente.')}
      </Estado>}
      {!fila.carregando && !fila.erro && !visiveis.length && <Estado titulo={temFiltro ? 'Nenhum atendimento neste recorte' : 'Nenhum atendimento a faturar'}>
        {cursor ? 'Carregue mais atendimentos para ampliar a busca.' : temFiltro ? 'Ajuste os filtros para pesquisar novamente.'
          : contextoFila?.temExecucoesConvenio ? 'Confira as execuções aguardando vínculo e os lotes já gerados.'
          : contextoFila?.temAgendamentosConvenio ? 'Há agendamentos por convênio, mas nenhuma execução clínica confirmada.'
          : 'Nenhum agendamento por convênio ou execução de convênio foi registrado.'}
      </Estado>}
      {visiveis.length > 0 && <div role="table" aria-label="Atendimentos carregados" className="tiss-tabela">
        <div role="row" className="tiss-colunas">
          {['Selecionar', 'Paciente', 'Convênio', 'Profissional', 'Competência', 'Sessões', 'Situação', 'Ação'].map(coluna =>
            <span role="columnheader" key={coluna}>{coluna}</span>)}
        </div>
        {visiveis.map(guia => {
          const elegiveis = guia.sessoes.filter(sessao => aceitas(guia, sessao));
          const marcadas = guia.sessoes.filter(sessao => selecao.get(guia.id)?.has(sessao.id));
          const marcado = marcadas.length > 0 && elegiveis.every(sessao => selecao.get(guia.id)?.has(sessao.id));
          const impedida = guia.sessoes.length > elegiveis.length;
          const nomes = [...new Set(guia.sessoes.map(sessao => sessao.executanteNome ?? (sessao.origem === 'manual' ? guia.solicitanteNome : null)).filter(Boolean))];
          const meses = [...new Set(guia.sessoes.map(sessao => sessao.dataRealizacao.slice(0, 7)))].sort();
          return <div role="row" key={guia.id} className="tiss-linha" data-selecionada={Boolean(marcadas.length)}>
            <div role="cell" className="tiss-celula-check"><CheckGrupo rotulo={guia.dispensada ? `Selecionar sessão dispensada de ${guia.pacienteNome}` : `Selecionar autorização ${guia.numeroGuia}`}
              marcado={marcado} parcial={marcadas.length > 0 && !marcado} desativado={!elegiveis.length && !marcadas.length}
              alternar={() => alterarSelecao([guia], !marcado)} /></div>
            <div role="cell" className="tiss-paciente"><strong>{guia.pacienteNome ?? 'Paciente indisponível'}</strong>
              <small>{guia.dispensada ? 'Dispensa contratual' : `Guia ${guia.numeroGuia}`}</small></div>
            <div role="cell" className="tiss-convenio">{guia.operadoraNome ?? 'Convênio indisponível'}{guia.contratoNome && <small>{guia.contratoNome}</small>}</div>
            <div role="cell" className="tiss-profissional">{nomes.join(' · ') || '—'}</div>
            <div role="cell" className="tiss-competencia">{meses.map(competenciaBR).join(' · ')}</div>
            <div role="cell" className="tiss-qtd"><strong>{guia.sessoes.length}</strong><span> {guia.sessoes.length === 1 ? 'sessão' : 'sessões'}</span></div>
            <div role="cell" className="tiss-celula-situacao"><span className={`tiss-situacao ${impedida ? 'tiss-bloqueio' : 'tiss-neutro'}`}>
              <Icone nome={impedida ? 'exclamation-circle' : 'clock'} /> {impedida ? 'Com pendência' : 'A conferir'}
            </span></div>
            <div role="cell" className="tiss-celula-acao"><button className="tiss-link" aria-label={guia.dispensada ? `Conferir sessão dispensada de ${guia.pacienteNome}` : `Conferir autorização ${guia.numeroGuia}`}
              onClick={() => setDrawer({ tipo: 'guia', id: guia.id })}>Conferir <Icone nome="chevron-right" /></button></div>
          </div>;
        })}
      </div>}
      {falhaMais && <Aviso tom="erro">{falhaMais}</Aviso>}
      {(visiveis.length > 0 || cursor) && <div className="tiss-carregar">
        <small>{visiveis.length} de {itens.length} autorizações carregadas</small>
        {cursor && <button className="tiss-acao" disabled={carregandoMais} onClick={carregarMais}>
          {carregandoMais ? 'Carregando…' : 'Carregar mais atendimentos'}
        </button>}
      </div>}
    </section>

    {selecao.size > 0 && <div className="tiss-selecao">
      <div aria-live="polite"><strong>{selecao.size} {selecao.size === 1 ? 'autorização' : 'autorizações'} · {totalSessoes} {totalSessoes === 1 ? 'sessão' : 'sessões'}</strong>
        <small>{idsVisiveis < totalSessoes ? `${totalSessoes - idsVisiveis} fora dos filtros atuais` : 'Seleção para revisão'}</small></div>
      <div className="tiss-selecao-acoes">
        <button className="tiss-link" onClick={() => alterarSelecao(itens, false)}>Limpar</button>
        <button className="tiss-acao" onClick={() => setDrawer({ tipo: 'comum' })}>Dados em comum</button>
        {botaoRevisar}
      </div>
    </div>}

    {guiaAberta && <EditarGuia key={guiaAberta.id} guia={guiaAberta} complemento={complementos[guiaAberta.id]}
      problemas={conferidas.get(guiaAberta.id) ?? []} selecionadas={selecao.get(guiaAberta.id)}
      profissionais={profissionais} podeComprovar={podeComprovar} pendencias={sessao => pendencias(guiaAberta, sessao)}
      alternar={(sessao, marcada) => alterarSelecao([{ id: guiaAberta.id, sessoes: [sessao] }], !marcada, () => !sessao.pendencias.length)}
      aoRevisarAutorizacao={async (_resultado, complemento) => {
        invalidarPrevia();
        const id = guiaAberta.id;
        const ids = selecao.get(id) ?? new Set(guiaAberta.sessoes.map(sessao => sessao.id));
        setOperacao('revalidando');
        try {
          const dados = await preverLotes(criarSelecao(new Map([[id, ids]]), { [id]: complemento }));
          setConferidas(atual => new Map(atual).set(id, dados.pendencias));
          return { tom: 'sucesso', texto: 'Autorização revisada e pendências revalidadas.' };
        } catch (falha) {
          return { tom: 'erro', texto: erroTiss(falha, 'Autorização salva. Revise o lote novamente para atualizar as pendências.') };
        } finally {
          setOperacao('');
        }
      }}
      confirmarComprovante={id => {
        setComprovadas(atual => new Set([...atual, id]));
        limparPendencias([guiaAberta.id]);
      }}
      salvar={complemento => {
        setComplementos(atual => ({ ...atual, [guiaAberta.id]: complemento }));
        limparPendencias([guiaAberta.id]);
        setDrawer(null);
        setNoticia({ tom: 'info', texto: 'Dados da guia atualizados na conferência.' });
      }}
      fechar={() => setDrawer(null)}
      abrirContrato={abrirContrato ? () => { setDrawer(null); abrirContrato(guiaAberta.codigoContrato); } : null} />}

    {drawer?.tipo === 'comum' && <DadosEmComum quantidade={selecao.size} fechar={() => setDrawer(null)} aplicar={dados => {
      setComplementos(atual => {
        const nova = { ...atual };
        for (const id of selecao.keys()) nova[id] = { ...nova[id], dados: { ...dados, ...nova[id]?.dados } };
        return nova;
      });
      limparPendencias(selecao.keys());
      setDrawer(null);
      setNoticia({ tom: 'info', texto: 'Dados em comum aplicados aos campos vazios.' });
    }} />}

    {drawer?.tipo === 'previa' && <Drawer titulo={resultado ? 'Lotes arquivados' : 'Revisão do lote'} contexto="Faturamento SP/SADT"
      fechar={() => setDrawer(null)} ocupado={ocupada} rodape={resultado
        ? <button className="tiss-acao tiss-primaria" onClick={() => { setDrawer(null); abrirLotes(); }}>Ver histórico</button>
        : <><ErroAcao mensagem={falha || (previa && !previa.valida && 'Corrija as pendências da conferência antes de confirmar o fechamento.')} />
          <button className="tiss-acao" disabled={ocupada} onClick={() => setDrawer(null)}>Voltar à fila</button>
          {previa?.pendencias.some(p => p.autorizacaoId) && <button className="tiss-acao" onClick={retirarImpedidas}>Retirar impedidas</button>}
          {falha && !previa && <button className="tiss-acao tiss-primaria" onClick={prever} disabled={ocupada}>Revalidar seleção</button>}
          {previa?.valida && <button className="tiss-acao tiss-primaria" onClick={fecharLote} disabled={ocupada || !comando}>
            <Icone nome="lock" /> {operacao === 'fechando' ? 'Fechando…' : falha ? 'Tentar fechamento novamente' : 'Confirmar fechamento'}
          </button>}</>}>
      {operacao === 'prevendo' && <Estado titulo="Validando seleção no motor TISS" carregando />}
      {operacao === 'fechando' && <Aviso>Arquivando os lotes e reservando as sessões. Aguarde a confirmação.</Aviso>}
      {resultado ? <>
        <Aviso tom="sucesso">O fechamento foi confirmado. Os arquivos estão no histórico.</Aviso>
        <LotesArquivados emissao={resultado} podeBaixar={podeBaixar} />
      </> : <ResumoPrevia previa={previa} guias={itens.filter(guia => selecao.has(guia.id))}
        abrirGuia={id => setDrawer({ tipo: 'guia', id })} />}
    </Drawer>}
  </div>;
}
