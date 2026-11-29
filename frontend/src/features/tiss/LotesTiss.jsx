import { useState } from 'react';
import { baixarLote, consultarLotes, erroDownload } from './tissApi';
import { competenciaBR, erroTiss, momentoBR, valorBR } from './selecaoTiss';
import { Aviso, Estado, Icone } from './PainelTiss';
import { useConsultaTiss } from './useConsultaTiss';

const consultarPrimeira = signal => consultarLotes(undefined, signal);

export function ArquivoLote({ emissaoId, lote }) {
  const [baixando, setBaixando] = useState(false);
  const [erro, setErro] = useState('');
  async function baixar() {
    if (baixando) return;
    setBaixando(true);
    setErro('');
    try {
      await baixarLote(emissaoId, lote);
    } catch (falha) {
      setErro(await erroDownload(falha));
    } finally {
      setBaixando(false);
    }
  }
  return <div className="tiss-arquivo">
    <button type="button" className="tiss-acao" onClick={baixar} disabled={baixando}
      aria-label={`Baixar ${lote.formato.toUpperCase()} do lote ${lote.numero}`}>
      <Icone nome="download" /> {baixando ? 'Baixando…' : `Baixar ${lote.formato.toUpperCase()}`}
    </button>
    {erro && <Aviso tom="erro">{erro}</Aviso>}
  </div>;
}

export function LotesArquivados({ emissao, podeBaixar }) {
  return <ul className="tiss-lista-lotes">
    {emissao.lotes.map(lote => <li key={lote.numero} className="tiss-lote">
      <div>
        <strong className="tiss-numero">Lote {lote.numero}</strong>
        <small>{lote.codigoContrato} · ANS {lote.registroAns} · TISS {lote.comunicacao}</small>
        <small>{lote.competencias.map(competenciaBR).join(' · ')} · {lote.quantidadeGuias} guias</small>
      </div>
      <strong className="tiss-valor">{valorBR(lote.valorCentavos)}</strong>
      {podeBaixar && <ArquivoLote emissaoId={emissao.id} lote={lote} />}
    </li>)}
  </ul>;
}

export function LotesTiss({ podeBaixar }) {
  const { dados, carregando, erro, recarregar, versao } = useConsultaTiss(consultarPrimeira);
  const [extras, setExtras] = useState(null);
  const [mais, setMais] = useState(false);
  const [erroMais, setErroMais] = useState('');
  const itens = [...(dados?.itens ?? []), ...(extras?.versao === versao ? extras.itens : [])];
  const cursor = extras?.versao === versao ? extras.cursor : dados?.proximoCursor;

  async function carregarMais() {
    if (mais || !cursor) return;
    setMais(true);
    setErroMais('');
    try {
      const pagina = await consultarLotes(cursor);
      setExtras(atual => ({
        versao, itens: [...(atual?.versao === versao ? atual.itens : []), ...pagina.itens], cursor: pagina.proximoCursor
      }));
    } catch (falha) {
      setErroMais(erroTiss(falha, 'Não foi possível carregar mais lotes.'));
    } finally {
      setMais(false);
    }
  }

  return <div className="tiss-superficie">
    <header className="tiss-secao-topo"><div><h2>Histórico de lotes</h2><p>Arquivos gerados e validados pelo motor TISS.</p></div>
      <button className="tiss-acao" onClick={recarregar} disabled={carregando || mais}><Icone nome="arrow-clockwise" /> Atualizar</button>
    </header>
    {carregando && <Estado titulo="Carregando lotes" carregando />}
    {erro && <Aviso tom="erro">{erroTiss(erro, 'Não foi possível carregar os lotes.')}</Aviso>}
    {!carregando && !erro && !itens.length && <Estado titulo="Nenhum lote gerado">Os arquivos fechados aparecem aqui.</Estado>}
    {!podeBaixar && itens.length > 0 && <Aviso>O download exige a permissão de exportação TISS.</Aviso>}
    {[...itens].sort((a, b) => b.fechadoEm.localeCompare(a.fechadoEm)).map(emissao =>
      <section key={emissao.id} className="tiss-emissao" aria-label={`Emissão de ${momentoBR(emissao.fechadoEm)}`}>
        <div className="tiss-emissao-topo">
          <span><Icone nome="archive" /> Emissão em {momentoBR(emissao.fechadoEm)}</span>
          <span className="tiss-situacao tiss-ok">Arquivada</span>
        </div>
        <LotesArquivados emissao={emissao} podeBaixar={podeBaixar} />
      </section>)}
    {erroMais && <Aviso tom="erro">{erroMais}</Aviso>}
    {cursor && <div className="tiss-carregar"><button className="tiss-acao" onClick={carregarMais} disabled={mais}>
      {mais ? 'Carregando…' : 'Carregar mais lotes'}
    </button></div>}
  </div>;
}
