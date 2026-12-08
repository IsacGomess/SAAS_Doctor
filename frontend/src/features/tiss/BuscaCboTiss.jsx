import { useCallback, useState } from 'react';
import { pesquisarCbos } from './tissApi';
import { useConsultaTiss } from './useConsultaTiss';
import { ErroAcao } from './ErrosFormulario';
import { erroTiss } from './selecaoTiss';

export function BuscaCboTiss({ data, valor, selecionar, ocupado }) {
  const [busca, setBusca] = useState('');
  const [q, setQ] = useState('');
  const carregar = useCallback(signal => pesquisarCbos(q, data, signal), [q, data]);
  const cbos = useConsultaTiss(carregar, Boolean(q && data));
  return <>
    <label className="tiss-campo">Buscar CBO por nome ou código<input value={busca} maxLength={70}
      onChange={evento => setBusca(evento.target.value)} /></label>
    <button type="button" className="tiss-acao" disabled={ocupado || !busca.trim() || !data}
      onClick={() => q === busca.trim() ? cbos.recarregar() : setQ(busca.trim())}>Buscar CBO</button>
    {cbos.carregando && <small role="status">Consultando tabela 24…</small>}
    {cbos.dados && <label className="tiss-campo">Ocupação TUSS<select value={valor ?? ''} onChange={evento => selecionar(evento.target.value)}>
      <option value="">Selecione o CBO</option>
      {valor && !cbos.dados.itens.some(item => item.codigo === valor) && <option>{valor}</option>}
      {cbos.dados.itens.map(item => <option key={item.codigo} value={item.codigo}>{item.codigo} · {item.nome}</option>)}
    </select>{cbos.dados.itens.length === 0 && <small>Nenhuma ocupação encontrada.</small>}</label>}
    {cbos.erro && <ErroAcao mensagem={erroTiss(cbos.erro, 'Não foi possível consultar a tabela 24.')} />}
  </>;
}
