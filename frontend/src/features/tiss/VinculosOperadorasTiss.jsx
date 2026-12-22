import { useCallback, useState } from 'react';
import { Aviso, Estado, Icone } from './PainelTiss';
import { criarCadastro, consultarConveniosClinica, consultarOperadoras, consultarVinculos } from './tissApi';
import { useGravacaoTiss } from './operacaoTiss';
import { useConsultaTiss } from './useConsultaTiss';
import { erroTiss } from './selecaoTiss';

function BuscaOperadoras({ consulta, mudar, ocupado = false }) {
  const [termo, setTermo] = useState(consulta);
  return <form className="d-flex flex-wrap gap-2 align-items-end mb-3" onSubmit={evento => {
    evento.preventDefault();
    mudar(termo.trim());
  }}>
    <label className="tiss-campo flex-grow-1">Buscar por nome ou registro ANS
      <input type="search" value={termo} maxLength={80} disabled={ocupado} onChange={evento => setTermo(evento.target.value)} />
    </label>
    <button className="tiss-acao" disabled={ocupado}><Icone nome="search" /> Buscar operadoras</button>
  </form>;
}

function useCatalogoAns() {
  const [termo, setTermo] = useState('');
  const [extra, setExtra] = useState(null);
  const [buscando, setBuscando] = useState(false);
  const [erroMais, setErroMais] = useState('');
  const carregar = useCallback(signal => consultarOperadoras(termo, undefined, signal), [termo]);
  const pagina = useConsultaTiss(carregar);
  const outras = extra?.termo === termo && extra?.versao === pagina.versao ? extra : null;
  const itens = [...(pagina.dados?.itens ?? []), ...(outras?.itens ?? [])];
  const cursor = outras ? outras.cursor : pagina.dados?.proximoCursor;
  async function carregarMais() {
    if (!cursor || buscando) return;
    setBuscando(true);
    setErroMais('');
    try {
      const resposta = await consultarOperadoras(termo, cursor);
      setExtra({ termo, versao: pagina.versao, cursor: resposta.proximoCursor, itens: [...(outras?.itens ?? []), ...resposta.itens] });
    } catch (falha) {
      setErroMais(erroTiss(falha, 'Não foi possível consultar mais operadoras.'));
    } finally {
      setBuscando(false);
    }
  }
  function buscar(valor) {
    setExtra(null);
    setErroMais('');
    if (termo === valor) pagina.recarregar();
    else setTermo(valor);
  }
  return { ...pagina, termo, buscar, itens, cursor, buscando, carregarMais, erroMais };
}

function EstadoCatalogo({ catalogo }) {
  return <>
    {catalogo.carregando && <Estado titulo="Consultando operadoras ANS" carregando />}
    {catalogo.erro && <Estado titulo="Catálogo ANS indisponível" acao={<button className="tiss-acao"
      onClick={() => catalogo.buscar(catalogo.termo)}>Tentar novamente</button>}>
      {erroTiss(catalogo.erro, 'Confira a publicação do catálogo no ambiente.')}
    </Estado>}
    {catalogo.dados && !catalogo.itens.length && <Aviso>{catalogo.termo
      ? 'Nenhuma operadora ativa corresponde à busca.'
      : 'Nenhuma operadora ANS publicada. Solicite a verificação do catálogo neste ambiente.'}</Aviso>}
  </>;
}

function MaisOperadoras({ catalogo }) {
  return <>
    {catalogo.erroMais && <Aviso tom="erro">{catalogo.erroMais}</Aviso>}
    {catalogo.cursor && <button type="button" className="tiss-link mt-2" onClick={catalogo.carregarMais}
      disabled={catalogo.buscando}>{catalogo.buscando ? 'Consultando…' : 'Carregar mais operadoras'}</button>}
  </>;
}

export function VinculosOperadorasTiss({ aoAlterar, aoAbrirContratos }) {
  const vinculos = useConsultaTiss(consultarVinculos);
  const convenios = useConsultaTiss(consultarConveniosClinica);
  const catalogo = useCatalogoAns();
  const [convenio, setConvenio] = useState('');
  const [operadora, setOperadora] = useState('');
  const [mensagem, setMensagem] = useState('');
  const { gravar, ocupado, erro } = useGravacaoTiss();
  const vinculoSelecionado = vinculos.dados?.find(item => item.operadoraId === operadora);
  const disponiveis = (convenios.dados ?? []).filter(item =>
    item.ativo !== false && !vinculos.dados?.some(vinculo => vinculo.convenioId === item._id));

  async function vincular(evento) {
    evento.preventDefault();
    if (!operadora || vinculoSelecionado) return;
    const entrada = { operadoraId: operadora, ...(convenio && { convenioId: convenio }) };
    if (await gravar(entrada, dados => criarCadastro('/convenios/vinculos', dados))) {
      setConvenio('');
      setOperadora('');
      setMensagem('Operadora vinculada.');
      vinculos.recarregar();
      convenios.recarregar();
      aoAlterar?.();
    }
  }

  return <div>
    {mensagem && <Aviso tom="sucesso">{mensagem}</Aviso>}
    {vinculos.carregando && <Estado titulo="Consultando convênios da clínica" carregando />}
    {vinculos.erro && <Aviso tom="erro">
      {erroTiss(vinculos.erro, 'Convênios da clínica indisponíveis.')}
      <button className="tiss-link ms-2" onClick={vinculos.recarregar}>Tentar novamente</button>
    </Aviso>}
    <ul className="tiss-lista-registros mb-3">{vinculos.dados?.map(item => {
      const nome = item.convenioNome ?? item.operadoraNome ?? 'Convênio indisponível';
      const registro = item.registroAns ? `ANS ${item.registroAns}` : 'Operadora indisponível';
      const identificacao = item.operadoraNome && item.operadoraNome !== nome ? `${item.operadoraNome} · ${registro}` : registro;
      return <li key={item.id}>
        <div><strong>{nome}</strong><small>{identificacao}</small></div>
        <div className="tiss-registro-acoes">
          {(!item.convenioAtivo || !item.operadoraAtiva) && <span className="tiss-situacao tiss-bloqueio">Inativo</span>}
          {aoAbrirContratos && <button type="button" className="tiss-acao" aria-label={`Ver contratos de ${nome}`}
            onClick={() => aoAbrirContratos({ operadoraId: item.operadoraId, nome })}>
            Ver contratos
          </button>}
        </div>
      </li>;
    })}</ul>
    {vinculos.dados?.length === 0 && <Aviso>Pesquise e vincule uma operadora da ANS para cadastrar o primeiro contrato.</Aviso>}
    <BuscaOperadoras consulta={catalogo.termo} ocupado={ocupado} mudar={valor => {
      setOperadora(''); setConvenio(''); setMensagem(''); catalogo.buscar(valor);
    }} />
    <EstadoCatalogo catalogo={catalogo} />
    <form onSubmit={vincular}>
      <label className="tiss-campo">Operadora ANS<select required value={operadora} disabled={ocupado || !catalogo.itens.length}
        onChange={evento => { setOperadora(evento.target.value); setConvenio(''); setMensagem(''); }}>
        <option value="">Selecione no catálogo</option>
        {catalogo.itens.map(item => <option key={item.id} value={item.id}>{item.nome} · ANS {item.registroAns}</option>)}
      </select></label>
      <MaisOperadoras catalogo={catalogo} />
      {vinculoSelecionado && <Aviso>Operadora já vinculada a {vinculoSelecionado.convenioNome ?? 'um convênio desta clínica'}.</Aviso>}
      {operadora && !vinculoSelecionado && disponiveis.length > 0 && <details className="mt-3">
        <summary>Usar convênio com outro nome já cadastrado</summary>
        <label className="tiss-campo mt-2">Convênio da clínica
          <select value={convenio} disabled={ocupado} onChange={evento => setConvenio(evento.target.value)}>
            <option value="">Usar o nome da operadora</option>
            {disponiveis.map(item => <option key={item._id} value={item._id}>{item.nome}</option>)}
          </select>
        </label>
      </details>}
      {erro && <Aviso tom="erro">{erro}</Aviso>}
      <div className="tiss-form-acoes">
        <button className="tiss-acao tiss-primaria" disabled={ocupado || !operadora || Boolean(vinculoSelecionado) || vinculos.carregando || Boolean(vinculos.erro)}>
          {ocupado ? 'Vinculando…' : 'Vincular operadora'}
        </button>
      </div>
    </form>
  </div>;
}
