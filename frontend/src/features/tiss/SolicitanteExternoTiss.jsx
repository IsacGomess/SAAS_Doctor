import { useCallback, useState } from 'react';
import { Aviso } from './PainelTiss';
import { ErroAcao, ErroCampo } from './ErrosFormulario';
import { erroTiss } from './selecaoTiss';
import { useGravacaoTiss } from './operacaoTiss';
import { useConsultaTiss } from './useConsultaTiss';
import { completarSolicitanteExterno, consultarSolicitantesExternos, criarCadastro, pesquisarCbos } from './tissApi';

const conselhos = 'CRESS COREN CRF CREFONO CREFITO CRM CRN CRO CRP CRBIO CRBM CREF CRMV CRTR OUTROS'.split(' ');
const estados = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PE PI PR RJ RN RO RR RS SC SE SP TO EX'.split(' ');
const campos = [['nome', 'Nome completo do solicitante', 70], ['conselho', 'Conselho do solicitante', conselhos],
  ['nomeConselhoOutro', 'Nome do outro conselho', 70], ['registro', 'Registro do solicitante', 15], ['uf', 'UF do solicitante', estados]];

export function SolicitanteExternoTiss({ data, selecionado, selecionar, validacao }) {
  const [busca, setBusca] = useState('');
  const [q, setQ] = useState('');
  const [buscaCbo, setBuscaCbo] = useState('');
  const [qCbo, setQCbo] = useState('');
  const [edicao, setEdicao] = useState(null);
  const [falhas, setFalhas] = useState({});
  const { gravar, ocupado, erro } = useGravacaoTiss();
  const carregar = useCallback(signal => consultarSolicitantesExternos(q, signal), [q]);
  const carregarCbo = useCallback(signal => pesquisarCbos(qCbo, data, signal), [qCbo, data]);
  const lista = useConsultaTiss(carregar);
  const cbos = useConsultaTiss(carregarCbo, Boolean(qCbo && data));
  const opcoes = lista.dados?.itens ?? [];
  const itens = selecionado && !opcoes.some(item => item.id === selecionado.id) ? [selecionado, ...opcoes] : opcoes;

  function abrirEdicao(registro = {}) {
    setEdicao(registro);
    setFalhas({});
    setBuscaCbo('');
    setQCbo('');
  }

  async function salvar() {
    setFalhas({});
    const dados = Object.fromEntries([...campos.map(([chave]) => chave), 'cbo'].flatMap(chave =>
      edicao[chave]?.trim() ? [[chave, edicao[chave].trim()]] : []));
    if (dados.conselho !== 'OUTROS') delete dados.nomeConselhoOutro;
    const invalidos = {};
    if (!dados.nome) invalidos.nome = 'Informe o nome completo do solicitante externo.';
    for (const chave of ['nome', 'registro', 'nomeConselhoOutro']) {
      if ([...(dados[chave] ?? '')].some(caractere => {
        const codigo = caractere.codePointAt(0);
        return codigo < 32 || (codigo > 126 && codigo < 160) || codigo > 255;
      })) invalidos[chave] = 'Use os caracteres aceitos pelo XML TISS neste campo.';
    }
    if (Object.keys(invalidos).length) {
      setFalhas(invalidos);
      return;
    }
    const resultado = await gravar(dados, entrada => edicao.id
      ? completarSolicitanteExterno(edicao.id, { revisao: edicao.revisao, dados })
      : criarCadastro('/autorizacoes/solicitantes-externos', { requestId: entrada.requestId, dados }));
    if (!resultado) return;
    selecionar(resultado);
    setEdicao(null);
    lista.recarregar();
  }

  return <div className="tiss-campo-largo">
    <div className="tiss-grade-form">
      <label className="tiss-campo">Buscar solicitante externo<input value={busca} maxLength={70}
        onChange={evento => setBusca(evento.target.value)} /></label>
      <button type="button" className="tiss-acao" onClick={() => setQ(busca.trim())}>Buscar solicitantes</button>
      <label className="tiss-campo">Solicitante externo<select value={selecionado?.id ?? ''} required={!edicao}
        onChange={evento => { selecionar(itens.find(item => item.id === evento.target.value)); setEdicao(null); }}
        {...validacao.campo('solicitante')}>
        <option value="">Selecione</option>
        {itens.map(item => <option key={item.id} value={item.id}>{[item.nome, item.conselho, item.uf, item.registro].filter(Boolean).join(' · ')}</option>)}
      </select><ErroCampo validacao={validacao} campo="solicitante" /></label>
      <div className="tiss-registro-acoes">
        <button type="button" className="tiss-acao" onClick={() => { selecionar(null); abrirEdicao(); }}>Novo solicitante externo</button>
        {selecionado && <button type="button" className="tiss-acao" onClick={() => abrirEdicao(selecionado)}>Completar cadastro</button>}
      </div>
    </div>
    {lista.erro && <ErroAcao mensagem={erroTiss(lista.erro, 'Não foi possível buscar os solicitantes.')} />}
    {edicao && <div className="tiss-grade-form mt-2">
      {campos.filter(([chave]) => chave !== 'nomeConselhoOutro' || edicao.conselho === 'OUTROS').map(([chave, rotulo, opcoes]) => <label className="tiss-campo" key={chave}>{rotulo}
        {Array.isArray(opcoes)
          ? <select value={edicao[chave] ?? ''} disabled={ocupado || Boolean(selecionado?.id === edicao.id && selecionado?.[chave])}
            onChange={evento => setEdicao({ ...edicao, [chave]: evento.target.value })}>
            <option value="">Não informado</option>{opcoes.map(item => <option key={item}>{item}</option>)}</select>
          : <input value={edicao[chave] ?? ''} maxLength={opcoes} aria-invalid={Boolean(falhas[chave])}
            readOnly={Boolean(edicao.id && selecionado?.[chave])}
            onChange={evento => { setEdicao({ ...edicao, [chave]: evento.target.value }); setFalhas({ ...falhas, [chave]: undefined }); }} />}
        {falhas[chave] && <small className="tiss-entrada-erro">{falhas[chave]}</small>}
      </label>)}
      {!(edicao.id && selecionado?.cbo) && <>
        <label className="tiss-campo">Buscar CBO por nome ou código<input value={buscaCbo} maxLength={70}
          onChange={evento => setBuscaCbo(evento.target.value)} /></label>
        <button type="button" className="tiss-acao" onClick={() => setQCbo(buscaCbo.trim())}>Buscar CBO</button>
        {cbos.dados && <label className="tiss-campo">Ocupação TUSS<select value={edicao.cbo ?? ''}
          onChange={evento => setEdicao({ ...edicao, cbo: evento.target.value })}>
          <option value="">Não informado</option>
          {edicao.cbo && !cbos.dados.itens.some(item => item.codigo === edicao.cbo) && <option>{edicao.cbo}</option>}
          {cbos.dados.itens.map(item => <option key={item.codigo} value={item.codigo}>{item.codigo} · {item.nome}</option>)}
        </select></label>}
        {cbos.erro && <ErroAcao mensagem={erroTiss(cbos.erro, 'Não foi possível consultar a tabela 24.')} />}
      </>}
      {edicao.cbo && <small>CBO selecionado: {edicao.cbo}</small>}
      <div className="tiss-campo-largo">
        <ErroAcao mensagem={erro || Object.values(falhas).find(Boolean)} />
        <button type="button" className="tiss-acao" disabled={ocupado} onClick={salvar}>Salvar solicitante externo</button>
      </div>
    </div>}
    {selecionado && !edicao && <Aviso>
      {[['conselho', 'conselho'], ['registro', 'registro'], ['uf', 'UF'], ['cbo', 'CBO']]
        .some(([chave]) => !selecionado[chave]) || (selecionado.conselho === 'OUTROS' && !selecionado.nomeConselhoOutro)
        ? 'O cadastro pode ser usado na autorização. Complete as credenciais que faltam antes do faturamento.'
        : 'Credenciais cadastradas para este solicitante.'}
    </Aviso>}
  </div>;
}
