import { useCallback, useState } from 'react';
import { pesquisarCbos } from './tissApi';
import { useConsultaTiss } from './useConsultaTiss';
import { ErroAcao, ErroCampo } from './ErrosFormulario';
import { erroTiss } from './selecaoTiss';

export function BuscaCboTiss({ data, valor, selecionar, ocupado, campo, consultar = pesquisarCbos }) {
  const [busca, setBusca] = useState('');
  const [q, setQ] = useState('');
  const carregar = useCallback(signal => consultar(q, data, signal), [consultar, q, data]);
  const cbos = useConsultaTiss(carregar, Boolean(q && data));
  return <>
    <label className="tiss-campo">Buscar CBO por nome ou código<input value={busca} maxLength={70}
      onChange={evento => setBusca(evento.target.value)} /></label>
    <button type="button" className="tiss-acao" disabled={ocupado || !busca.trim() || !data}
      onClick={() => q === busca.trim() ? cbos.recarregar() : setQ(busca.trim())}>Buscar CBO</button>
    {cbos.carregando && <small role="status">Consultando tabela 24…</small>}
    {cbos.dados && <label className="tiss-campo">Ocupação TUSS<select value={valor ?? ''} {...campo} onChange={evento => {
      const codigo = evento.target.value;
      selecionar(codigo, cbos.dados.itens.find(item => item.codigo === codigo)?.nome);
    }}>
      <option value="">Selecione o CBO</option>
      {valor && !cbos.dados.itens.some(item => item.codigo === valor) && <option>{valor}</option>}
      {cbos.dados.itens.map(item => <option key={item.codigo} value={item.codigo}>{item.codigo} · {item.nome}</option>)}
    </select>{cbos.dados.itens.length === 0 && <small>Nenhuma ocupação encontrada.</small>}</label>}
    {cbos.erro && <ErroAcao mensagem={erroTiss(cbos.erro, 'Não foi possível consultar a tabela 24.')} />}
  </>;
}

const rotuloOrigemCbo = {
  ajuste_autorizacao: 'Correção salva na autorização',
  snapshot_autorizacao: 'Cadastro original da autorização',
  cadastro_externo: 'Cadastro do solicitante externo',
  cadastro_interno: 'Credencial do profissional da clínica'
};

export function OrigemCbo({ origem }) {
  const rotulo = rotuloOrigemCbo[origem];
  return rotulo ? <small className="d-block">{rotulo}</small> : null;
}

export function CboDoSolicitante({ data, cbo, descricao, origem, motivoSalvo, externo, ocupado, validacao, revisar = false }) {
  const [escolha, setEscolha] = useState(null);
  const [justificar, setJustificar] = useState(Boolean(motivoSalvo) && !cbo);
  const consultar = useCallback(signal => pesquisarCbos(cbo, data, signal), [cbo, data]);
  const consulta = useConsultaTiss(consultar, Boolean(cbo && data && !descricao && origem === 'cadastro_interno' && !revisar));
  const nome = descricao ?? consulta.dados?.descricaoExata;
  const usarExcecao = externo && !cbo && !escolha && justificar;
  const pesquisa = <BuscaCboTiss data={data} valor={escolha?.codigo} campo={validacao?.campo('cbo')}
    selecionar={(codigo, nome) => setEscolha(codigo ? { codigo, nome } : null)} ocupado={ocupado} />;

  return <fieldset className="tiss-regras tiss-campo-largo">
    <legend>CBO do solicitante</legend>
    {cbo ? <p className="mb-1"><strong>CBO atual</strong> · {cbo}{nome && ' · ' + nome}
      <OrigemCbo origem={origem} />
      {consulta.carregando && <small className="d-block" role="status">Consultando descrição na tabela 24…</small>}
      {consulta.erro && <small className="d-block">Não foi possível consultar a descrição na tabela 24.</small>}
    </p> : motivoSalvo ? <p className="mb-1"><strong>999999 · Exceção justificada nesta autorização</strong></p>
      : <p className="mb-1" role="status">CBO não informado. A autorização pode ser salva. A emissão ficará pendente até a regularização.</p>}
    {revisar ? pesquisa : <details>
      <summary>Informar ou corrigir CBO desta autorização</summary>
      {pesquisa}
    </details>}
    {escolha && <p className="mt-2 mb-0" role="status">
      <strong>CBO selecionado para salvar</strong> · {escolha.codigo}{escolha.nome && ' · ' + escolha.nome}
    </p>}
    {validacao && <ErroCampo validacao={validacao} campo="cbo" />}
    <input type="hidden" name="cboSolicitante" value={escolha?.codigo ?? ''} />
    {externo && !cbo && !escolha && <>
      <label className="tiss-check-linha mt-2"><input type="checkbox" name="tentativaObterCboConfirmada" checked={justificar}
        onChange={evento => setJustificar(evento.target.checked)} />
        Tentei obter o CBO do solicitante e não consegui
      </label>
      {usarExcecao && <label className="tiss-campo">
        Justificativa de CBO indisponível após tentativa de obtenção
        <textarea name="motivoCbo" rows={2} maxLength={240} required defaultValue={motivoSalvo ?? ''}
          {...validacao?.campo('motivoCbo')} />
        {validacao && <ErroCampo validacao={validacao} campo="motivoCbo" />}
        <small>A emissão poderá usar 999999 exclusivamente para o solicitante, quando aplicável.</small>
      </label>}
    </>}
  </fieldset>;
}
