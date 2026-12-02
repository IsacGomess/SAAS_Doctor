import { useCallback, useState } from 'react';
import { Aviso, Estado, Icone } from './PainelTiss';
import { criarCadastro, criarConvenioClinica, consultarConveniosClinica, consultarOperadoras, consultarVinculos } from './tissApi';
import { useGravacaoTiss } from './operacaoTiss';
import { useConsultaTiss } from './useConsultaTiss';
import { erroTiss } from './selecaoTiss';

function BuscaOperadoras({ consulta, mudar }) {
  const [termo, setTermo] = useState(consulta);
  return <form className="d-flex flex-wrap gap-2 align-items-end mb-3" onSubmit={evento => {
    evento.preventDefault();
    mudar(termo.trim());
  }}>
    <label className="tiss-campo flex-grow-1">Buscar por nome ou registro ANS
      <input type="search" value={termo} maxLength={80} onChange={evento => setTermo(evento.target.value)} />
    </label>
    <button className="tiss-acao"><Icone nome="search" /> Buscar operadoras</button>
  </form>;
}

function useCatalogoAns() {
  const [termo, setTermo] = useState('');
  const [extra, setExtra] = useState(null);
  const [buscando, setBuscando] = useState(false);
  const [erroMais, setErroMais] = useState('');
  const carregar = useCallback(signal => consultarOperadoras(termo, undefined, signal), [termo]);
  const pagina = useConsultaTiss(carregar);
  const outras = extra?.termo === termo ? extra : null;
  const itens = [...(pagina.dados?.itens ?? []), ...(outras?.itens ?? [])];
  const cursor = outras ? outras.cursor : pagina.dados?.proximoCursor;
  async function carregarMais() {
    setBuscando(true);
    setErroMais('');
    try {
      const resposta = await consultarOperadoras(termo, cursor);
      setExtra({ termo, cursor: resposta.proximoCursor, itens: [...(outras?.itens ?? []), ...resposta.itens] });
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
      : 'Nenhuma operadora ANS publicada. Aguarde a preparação do catálogo pelo backend de desenvolvimento.'}</Aviso>}
  </>;
}

function MaisOperadoras({ catalogo }) {
  return <>
    {catalogo.erroMais && <Aviso tom="erro">{catalogo.erroMais}</Aviso>}
    {catalogo.cursor && <button type="button" className="tiss-link mt-2" onClick={catalogo.carregarMais}
      disabled={catalogo.buscando}>{catalogo.buscando ? 'Consultando…' : 'Carregar mais operadoras'}</button>}
  </>;
}

export function CatalogoOperadorasTiss() {
  const catalogo = useCatalogoAns();
  return <>
    <BuscaOperadoras consulta={catalogo.termo} mudar={catalogo.buscar} />
    <EstadoCatalogo catalogo={catalogo} />
    <ul className="tiss-lista-registros">{catalogo.itens.map(item => <li key={item.id}>
      <div><strong>{item.nome}</strong><small>ANS {item.registroAns}</small></div>
    </li>)}</ul>
    <MaisOperadoras catalogo={catalogo} />
  </>;
}

export function VinculosOperadorasTiss({ aoAlterar }) {
  const vinculos = useConsultaTiss(consultarVinculos);
  const convenios = useConsultaTiss(consultarConveniosClinica);
  const catalogo = useCatalogoAns();
  const [convenio, setConvenio] = useState('');
  const [operadora, setOperadora] = useState('');
  const [novo, setNovo] = useState(false);
  const [criando, setCriando] = useState(false);
  const [erroConvenio, setErroConvenio] = useState('');
  const [mensagem, setMensagem] = useState('');
  const { gravar, ocupado, erro } = useGravacaoTiss();
  const disponiveis = (convenios.dados ?? []).filter(item =>
    item.ativo !== false && !vinculos.dados?.some(vinculo => vinculo.convenioId === item._id));

  async function criar(evento) {
    evento.preventDefault();
    if (criando) return;
    const nome = String(new FormData(evento.currentTarget).get('nome')).trim();
    setCriando(true);
    setErroConvenio('');
    try {
      const cadastrado = await criarConvenioClinica(nome);
      setConvenio(cadastrado._id);
      setNovo(false);
      convenios.recarregar();
    } catch (falha) {
      convenios.recarregar();
      setErroConvenio(erroTiss(falha, 'Não foi possível criar o convênio da clínica.'));
    } finally {
      setCriando(false);
    }
  }

  async function vincular(evento) {
    evento.preventDefault();
    if (await gravar({ convenioId: convenio, operadoraId: operadora }, entrada => criarCadastro('/convenios/vinculos', entrada))) {
      setConvenio('');
      setOperadora('');
      setMensagem('Operadora vinculada.');
      vinculos.recarregar();
      aoAlterar();
    }
  }

  return <div>
    {mensagem && <Aviso tom="sucesso">{mensagem}</Aviso>}
    {(vinculos.erro || convenios.erro) && <Aviso tom="erro">
      {erroTiss(vinculos.erro ?? convenios.erro, 'Convênios da clínica indisponíveis.')}
      <button className="tiss-link ms-2" onClick={() => { vinculos.recarregar(); convenios.recarregar(); }}>Tentar novamente</button>
    </Aviso>}
    <ul className="tiss-lista-registros mb-3">{vinculos.dados?.map(item => <li key={item.id}>
      <div><strong>{item.convenioNome}</strong>
        <small>{item.operadoraNome} · ANS {item.registroAns}</small></div>
      {(!item.convenioAtivo || !item.operadoraAtiva) && <span className="tiss-situacao tiss-bloqueio">Inativo</span>}
    </li>)}</ul>
    {vinculos.dados?.length === 0 && <Aviso>Vincule um convênio da clínica à operadora oficial antes do primeiro contrato.</Aviso>}
    {novo ? <form onSubmit={criar} className="tiss-editar-contrato">
      {erroConvenio && <Aviso tom="erro">{erroConvenio}</Aviso>}
      <label className="tiss-campo">Nome do convênio<input name="nome" maxLength={100} required disabled={criando} /></label>
      <div className="tiss-form-acoes">
        <button type="button" className="tiss-acao" onClick={() => setNovo(false)} disabled={criando}>Cancelar</button>
        <button className="tiss-acao tiss-primaria" disabled={criando}>{criando ? 'Salvando…' : 'Salvar convênio'}</button>
      </div>
    </form> : <button className="tiss-acao mb-3" type="button" onClick={() => { setNovo(true); setErroConvenio(''); }}>
      <Icone nome="plus-lg" /> Novo convênio
    </button>}
    <BuscaOperadoras consulta={catalogo.termo} mudar={valor => { setOperadora(''); catalogo.buscar(valor); }} />
    <EstadoCatalogo catalogo={catalogo} />
    {erro && <Aviso tom="erro">{erro}</Aviso>}
    <form onSubmit={vincular}>
      <fieldset className="tiss-grade-form border-0 p-0" disabled={ocupado || convenios.carregando || vinculos.carregando}>
        <label className="tiss-campo">Convênio da clínica<select required value={convenio} onChange={evento => setConvenio(evento.target.value)}>
          <option value="">{disponiveis.length ? 'Selecione' : 'Cadastre um convênio ativo'}</option>
          {disponiveis.map(item => <option key={item._id} value={item._id}>{item.nome}</option>)}
        </select></label>
        <label className="tiss-campo">Operadora ANS<select required value={operadora} onChange={evento => setOperadora(evento.target.value)}>
          <option value="">Selecione no catálogo</option>
          {catalogo.itens.map(item => <option key={item.id} value={item.id}>{item.nome} · ANS {item.registroAns}</option>)}
        </select></label>
      </fieldset>
      <MaisOperadoras catalogo={catalogo} />
      <div className="tiss-form-acoes">
        <button className="tiss-acao tiss-primaria" disabled={ocupado || !convenio || !operadora || Boolean(vinculos.erro)}>
          {ocupado ? 'Vinculando…' : 'Vincular operadora'}
        </button>
      </div>
    </form>
  </div>;
}
