import { useCallback, useId, useState } from 'react';
import { consultarCadastro, consultarContrato, consultarEdicoesTuss, consultarVinculos, listarTodas } from './tissApi';
import { dataBR, erroTiss, momentoBR, valorBR } from './selecaoTiss';
import { Aviso, Drawer, Estado, Icone } from './PainelTiss';
import { useConsultaTiss } from './useConsultaTiss';
import { FormularioContrato, FormularioPrestador } from './FormulariosConfigTiss';
import { VinculosOperadorasTiss } from './VinculosOperadorasTiss';
import { ModelosFaturamentoTiss } from './ModelosFaturamentoTiss';
import { versoesAtuais } from './operacaoTiss';

const faturadoras = '/entidades-faturadoras';
const unidades = '/unidades-executantes';
const convenios = '/convenios/vinculos';
const contratos = '/contratos';
const modelos = '/modelos-faturamento';
const grupos = [[faturadoras, 'Dados da clínica'], [convenios, 'Convênios'], [contratos, 'Contratos e tarifas']];
const estadoContrato = { rascunho: 'Rascunho', futuro: 'Publicado · Vigência futura', vigente: 'Publicado · Vigente',
  vencido: 'Publicado · Vencido', inativo: 'Publicado · Inativo' };

async function consultarPreparacao(signal) {
  const consultas = await Promise.allSettled([
    consultarCadastro(faturadoras, undefined, signal).then(pagina => pagina.itens.length > 0),
    listarTodas(unidades, {}, signal).then(itens => itens.some(item => item.cnes)),
    consultarVinculos(signal).then(itens => itens.some(item => item.convenioAtivo && item.operadoraAtiva)),
    listarTodas(contratos, {}, signal).then(itens => versoesAtuais(itens.filter(item => !item.rascunho && item.estado !== 'futuro'))
      .some(item => item.estado === 'vigente' && item.aptoParaFaturar)),
    consultarEdicoesTuss(signal).then(edicoes => edicoes.length > 0)
  ]);
  return consultas.map(item => item.status === 'fulfilled' ? item.value : undefined);
}

function DetalheContrato({ alvo, fechar, atualizar }) {
  const carregar = useCallback(signal => consultarContrato(alvo.codigo, alvo.versao, signal), [alvo.codigo, alvo.versao]);
  const { dados, carregando, erro, recarregar } = useConsultaTiss(carregar);
  const [editar, setEditar] = useState(false);
  const [mensagem, setMensagem] = useState('');
  return <Drawer titulo={dados?.nome || 'Contrato TISS'} contexto={alvo.versao ? 'Histórico de revisões' : 'Configuração contratual'} fechar={fechar}>
    {carregando && <Estado titulo="Carregando o contrato" carregando />}
    {erro && <Estado titulo="Contrato indisponível" icone="exclamation-circle"
      acao={<button className="tiss-acao" onClick={recarregar}>Tentar novamente</button>}>
      {erroTiss(erro, 'Não foi possível consultar a configuração.')}
    </Estado>}
    {mensagem && <Aviso tom="sucesso">{mensagem}</Aviso>}
    {dados && <>
      <dl className="tiss-fatos">
        <div><dt>Revisão</dt><dd>{dados.versao} · {estadoContrato[dados.estado]}</dd></div>
        <div><dt>Credenciamento</dt><dd>{dados.codigoPrestador ?? 'Pendente'}</dd></div>
        <div><dt>Vigência declarada</dt><dd>{dataBR(dados.vigenciaDeclarada.inicio)} a {dataBR(dados.vigenciaDeclarada.fim)}</dd></div>
        <div><dt>Alteração registrada em</dt><dd>{momentoBR(dados.criadoEm)}</dd></div>
        <div><dt>Exportação</dt><dd>{dados.formatoRemessa?.toUpperCase()} · {dados.comunicacao}</dd></div>
        <div><dt>Limite por lote</dt><dd>{dados.limiteOperacionalGuias} guias</dd></div>
        <div><dt>Limite contratual por arquivo</dt><dd>{dados.regras?.limiteArquivoBytes
          ? dados.regras.limiteArquivoBytes.toLocaleString('pt-BR') + ' bytes'
          : 'Não informado'}</dd></div>
        <div><dt>Edição TUSS</dt><dd>{dados.catalogoTussVersao ?? 'Não definida'}</dd></div>
      </dl>
      {!dados.aptoParaFaturar && <Aviso>{dados.rascunho ? 'Complete a configuração e publique a revisão para permitir o faturamento.'
        : dados.ativo === false ? 'Esta revisão está inativa.' : 'Confira o credenciamento e as tarifas vigentes antes de faturar.'}</Aviso>}
      {editar ? <FormularioContrato contrato={dados} cancelar={() => setEditar(false)}
        salvo={resultado => {
          setEditar(false); setMensagem(resultado.rascunho ? 'Rascunho salvo.' : 'Revisão publicada.'); recarregar(); atualizar();
        }} /> : <>
        {!alvo.versao && <button className="tiss-acao" onClick={() => setEditar(true)}>
          <Icone nome="pencil" /> {dados.rascunho ? 'Editar rascunho' : 'Criar revisão'}</button>}
        <h3>Tarifas contratuais</h3>
        {dados.tarifas.length ? <ul className="tiss-lista-previa">
          {dados.tarifas.map(tarifa => <li key={tarifa.codigoTuss} className="tiss-linha-previa">
            <span>{tarifa.termo ? tarifa.termo + ' · ' : ''}TUSS {tarifa.codigoTuss}</span><strong>{valorBR(tarifa.valorCentavos)}</strong>
          </li>)}</ul> : <p>Sem tarifas nesta revisão.</p>}
      </>}
    </>}
  </Drawer>;
}

function ListaCadastro({ caminho, alvo, setAlvo, clinica, aoAlterar, filtro, limparFiltro }) {
  const operadoraId = filtro?.operadoraId;
  const carregar = useCallback(signal => consultarCadastro(caminho, undefined, signal, operadoraId ? { operadoraId } : undefined),
    [caminho, operadoraId]);
  const pagina = useConsultaTiss(carregar);
  const [extra, setExtra] = useState(null);
  const [buscando, setBuscando] = useState(false);
  const [erroMais, setErroMais] = useState('');
  const [novo, setNovo] = useState(false);
  const [mensagem, setMensagem] = useState('');
  const dadosExtras = extra?.versao === pagina.versao ? extra : null;
  const itens = [...(pagina.dados?.itens ?? []), ...(dadosExtras?.itens ?? [])];
  const cursor = dadosExtras ? dadosExtras.cursor : pagina.dados?.proximoCursor;
  const atualizar = () => { pagina.recarregar(); aoAlterar(); };
  const eContrato = caminho === contratos;
  const exibidos = eContrato ? versoesAtuais(itens) : itens;

  async function carregarMais() {
    if (!cursor || buscando) return;
    setBuscando(true);
    setErroMais('');
    try {
      const resposta = await consultarCadastro(caminho, cursor, undefined, operadoraId ? { operadoraId } : undefined);
      setExtra({ versao: pagina.versao, itens: [...(dadosExtras?.itens ?? []), ...resposta.itens], cursor: resposta.proximoCursor });
    } catch (falha) {
      setErroMais(erroTiss(falha, 'Não foi possível consultar mais registros.'));
    } finally {
      setBuscando(false);
    }
  }

  return <>
    {mensagem && <Aviso tom="sucesso">{mensagem}</Aviso>}
    {filtro && <div className="tiss-secao-topo">
      <h3>{filtro.nome}</h3><button type="button" className="tiss-link" onClick={limparFiltro}>Ver todos os contratos</button>
    </div>}
    {!novo && <button type="button" className="tiss-acao tiss-primaria mb-3"
      onClick={() => { setNovo(true); setMensagem(''); }}>
      <Icone nome="plus-lg" /> {eContrato ? 'Novo contrato' : caminho === faturadoras ? 'Nova faturadora' : 'Nova unidade'}
    </button>}
    {novo && (eContrato ? <FormularioContrato operadoraInicial={operadoraId} cancelar={() => setNovo(false)}
      salvo={resultado => { setNovo(false); setMensagem(resultado.rascunho ? 'Rascunho salvo.' : 'Contrato registrado.'); atualizar(); }} />
      : <FormularioPrestador caminho={caminho} clinica={clinica} cancelar={() => setNovo(false)}
        salvo={() => { setNovo(false); setMensagem('Cadastro registrado.'); atualizar(); }} />)}
    {pagina.carregando && <Estado titulo="Carregando configurações" carregando />}
    {pagina.erro && <Estado titulo="Não foi possível carregar a configuração" icone="exclamation-circle"
      acao={<button className="tiss-acao" onClick={pagina.recarregar}>Tentar novamente</button>}>
      {erroTiss(pagina.erro, 'Confira a conexão e tente novamente.')}
    </Estado>}
    {!pagina.carregando && !pagina.erro && !itens.length && <Estado titulo={eContrato ? 'Nenhum contrato cadastrado' : 'Nenhum cadastro neste grupo'} />}
    <ul className="tiss-lista-registros">
      {exibidos.map(item => <li key={item.id}>
        <div><strong>{item.nome || (eContrato ? 'Contrato ' + item.codigo : item.codigo)}</strong>
          <small>{eContrato ? estadoContrato[item.estado] + ' · ' + dataBR(item.vigenciaDeclarada.inicio)
            : item.cnes ? 'CNES ' + item.cnes : ''}</small>
          {eContrato && !item.aptoParaFaturar && <small>Faturamento pendente nesta revisão</small>}
        </div>
        {eContrato && <div className="tiss-registro-acoes">
          <details>
            <summary>Histórico</summary>
            {itens.filter(revisao => revisao.codigo === item.codigo).map(revisao => <button key={revisao.id} type="button" className="tiss-link"
              onClick={() => setAlvo({ codigo: item.codigo, versao: revisao.versao })}>Ver revisão {revisao.versao}</button>)}
          </details>
          <button className="tiss-acao" onClick={() => setAlvo({ codigo: item.codigo })}>Abrir contrato</button>
        </div>}
      </li>)}
    </ul>
    {erroMais && <Aviso tom="erro">{erroMais}</Aviso>}
    {cursor && <div className="tiss-carregar"><button className="tiss-acao" onClick={carregarMais} disabled={buscando}>
      {buscando ? 'Carregando…' : 'Carregar mais cadastros'}
    </button></div>}
    {alvo && <DetalheContrato key={alvo.codigo + '-' + (alvo.versao ?? 'atual')} alvo={alvo}
      fechar={() => setAlvo(null)} atualizar={atualizar} />}
  </>;
}

export function ConfiguracoesTiss({ inicial, clinica, aoAlterar, cadastroInicial = inicial ? contratos : faturadoras }) {
  const etapasId = useId();
  const [caminho, setCaminho] = useState(cadastroInicial);
  const [alvo, setAlvo] = useState(inicial ? { codigo: inicial } : null);
  const [filtro, setFiltro] = useState(null);
  const preparacao = useConsultaTiss(consultarPreparacao);
  const [temFaturadora, temUnidade, temConvenio, temContrato, temTuss] = preparacao.dados ?? [];
  const etapas = [temFaturadora != null && temUnidade != null ? temFaturadora && temUnidade : undefined, temConvenio, temContrato];
  const grupoAtivo = caminho === unidades ? faturadoras : caminho;
  const selecionar = valor => { setCaminho(valor); setAlvo(null); setFiltro(null); };
  const atualizarCadastros = () => { preparacao.recarregar(); aoAlterar?.(); };

  return <div className="tiss-superficie">
    <header className="tiss-secao-topo"><h2>Configurações TISS</h2></header>
    <nav aria-label="Preparação do faturamento" className="tiss-trilha-config">
      {grupos.map(([valor, rotulo], indice) => <button type="button" className="tiss-acao" key={valor}
        aria-label={rotulo} aria-describedby={etapasId + indice}
        aria-current={grupoAtivo === valor ? 'step' : undefined} onClick={() => selecionar(valor)}>
        <Icone nome={etapas[indice] === true ? 'check-circle' : 'circle'} />
        <span>{rotulo}<small id={etapasId + indice}>{etapas[indice] === true ? 'Concluído'
          : etapas[indice] === false ? 'Pendente' : preparacao.carregando ? 'Verificando' : 'Sem confirmação'}</small></span>
      </button>)}
      <button type="button" className="tiss-acao" aria-current={grupoAtivo === modelos ? 'page' : undefined}
        onClick={() => selecionar(modelos)}><Icone nome="sliders" /> Modelos de faturamento</button>
    </nav>
    {grupoAtivo === faturadoras && <div className="tiss-registro-acoes mb-3" aria-label="Cadastros da clínica">
      <button className="tiss-acao" type="button" aria-pressed={caminho === faturadoras} onClick={() => selecionar(faturadoras)}>Faturadoras</button>
      <button className="tiss-acao" type="button" aria-pressed={caminho === unidades} onClick={() => selecionar(unidades)}>Unidades executantes</button>
    </div>}
    {caminho === contratos && !temTuss && temTuss !== undefined && <Aviso>Confira a publicação da tabela TUSS para configurar tarifas.</Aviso>}
    {caminho === modelos ? <ModelosFaturamentoTiss aoAlterar={aoAlterar} /> : caminho === convenios
      ? <VinculosOperadorasTiss aoAlterar={atualizarCadastros}
        aoAbrirContratos={operadora => { selecionar(contratos); setFiltro(operadora); }} />
      : <ListaCadastro key={caminho + (filtro?.operadoraId ?? '')} caminho={caminho} alvo={alvo} setAlvo={setAlvo} clinica={clinica}
        aoAlterar={atualizarCadastros} filtro={filtro} limparFiltro={() => setFiltro(null)} />}
  </div>;
}
