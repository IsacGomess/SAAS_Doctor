import { useCallback, useState } from 'react';
import { consultarCadastro, consultarContrato, consultarEdicoesTuss, consultarVinculos } from './tissApi';
import { dataBR, erroTiss, momentoBR, valorBR } from './selecaoTiss';
import { Aviso, Drawer, Estado, Icone } from './PainelTiss';
import { useConsultaTiss } from './useConsultaTiss';
import { FormularioContrato, FormularioPrestador } from './FormulariosConfigTiss';
import { CatalogoOperadorasTiss, VinculosOperadorasTiss } from './VinculosOperadorasTiss';

const cadastros = [
  ['/entidades-faturadoras', 'Faturadoras'], ['/unidades-executantes', 'Unidades executantes'],
  ['/operadoras', 'Operadoras ANS'], ['/convenios/vinculos', 'Convênios vinculados'],
  ['/contratos', 'Contratos']
];

async function consultarPreparacao(signal) {
  const resultados = await Promise.allSettled([
    consultarCadastro('/entidades-faturadoras', undefined, signal).then(pagina => pagina.itens.length > 0),
    consultarCadastro('/unidades-executantes', undefined, signal).then(pagina => pagina.itens.some(item => item.cnes) || Boolean(pagina.proximoCursor)),
    consultarCadastro('/operadoras', undefined, signal).then(pagina => pagina.itens.length > 0),
    consultarVinculos(signal).then(itens => itens.some(item => item.convenioAtivo && item.operadoraAtiva)),
    consultarCadastro('/contratos', undefined, signal).then(pagina => pagina.itens.length > 0),
    consultarEdicoesTuss(signal).then(edicoes => edicoes.length > 0)
  ]);
  return resultados.map(item => item.status === 'fulfilled' ? item.value : undefined);
}
function DetalheContrato({ alvo, fechar, atualizar }) {
  const carregar = useCallback(signal => consultarContrato(alvo.codigo, alvo.versao, signal), [alvo.codigo, alvo.versao]);
  const { dados, carregando, erro, recarregar } = useConsultaTiss(carregar);
  const [editar, setEditar] = useState(false);
  return <Drawer titulo={alvo.codigo} contexto={alvo.versao ? 'Revisão histórica do contrato' : 'Contrato TISS'} fechar={fechar}>
    {carregando && <Estado titulo="Carregando o contrato" carregando />}
    {erro && <Estado titulo="Contrato indisponível" icone="exclamation-circle"
      acao={<button className="tiss-acao" onClick={recarregar}>Tentar novamente</button>}>
      {erroTiss(erro, 'Não foi possível consultar a configuração.')}
    </Estado>}
    {dados && <>
      <dl className="tiss-fatos">
        <div><dt>Revisão</dt><dd>{dados.versao} · {dados.ativo ? 'Ativa' : 'Inativa'}</dd></div>
        <div><dt>Credenciamento</dt><dd>{dados.codigoPrestador}</dd></div>
        <div><dt>Vigência declarada</dt><dd>{dataBR(dados.vigenciaDeclarada.inicio)} a {dataBR(dados.vigenciaDeclarada.fim)}</dd></div>
        <div><dt>Alteração registrada em</dt><dd>{momentoBR(dados.criadoEm)}</dd></div>
        <div><dt>Exportação</dt><dd>{dados.formatoRemessa.toUpperCase()} · {dados.comunicacao}</dd></div>
        <div><dt>Limite por lote</dt><dd>{dados.limiteOperacionalGuias} guias</dd></div>
        <div><dt>Edição TUSS</dt><dd>{dados.catalogoTussVersao ?? 'Não definida'}</dd></div>
      </dl>
      {editar ? <FormularioContrato contrato={dados} cancelar={() => setEditar(false)}
        salvo={() => { setEditar(false); recarregar(); atualizar(); }} /> : <>
        {dados.regras && !alvo.versao && <button className="tiss-acao" onClick={() => setEditar(true)}><Icone nome="pencil" /> Criar revisão</button>}
        <h3>Tarifas contratuais</h3>
        {dados.tarifas.length ? <ul className="tiss-lista-previa">
          {dados.tarifas.map(tarifa => <li key={tarifa.codigoTuss} className="tiss-linha-previa">
            <span>TUSS {tarifa.codigoTuss}</span><strong>{valorBR(tarifa.valorCentavos)}</strong>
          </li>)}</ul> : <p>Sem tarifas nesta revisão.</p>}
      </>}
    </>}
  </Drawer>;
}

function ListaCadastro({ caminho, alvo, setAlvo, clinica, aoAlterar }) {
  const carregar = useCallback(signal => consultarCadastro(caminho, undefined, signal), [caminho]);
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

  async function carregarMais() {
    if (!cursor || buscando) return;
    setBuscando(true);
    setErroMais('');
    try {
      const resposta = await consultarCadastro(caminho, cursor);
      setExtra({ versao: pagina.versao, itens: [...(dadosExtras?.itens ?? []), ...resposta.itens], cursor: resposta.proximoCursor });
    } catch (falha) {
      setErroMais(erroTiss(falha, 'Não foi possível consultar mais registros.'));
    } finally {
      setBuscando(false);
    }
  }

  return <>
    {mensagem && <Aviso tom="sucesso">{mensagem}</Aviso>}
    {!novo && caminho !== '/operadoras' && <button type="button" className="tiss-acao tiss-primaria mb-3"
      onClick={() => { setNovo(true); setMensagem(''); }}>
      <Icone nome="plus-lg" /> {caminho === '/contratos' ? 'Novo contrato' : caminho === '/entidades-faturadoras' ? 'Nova faturadora' : 'Nova unidade'}
    </button>}
    {novo && (caminho === '/contratos' ? <FormularioContrato cancelar={() => setNovo(false)}
      salvo={() => { setNovo(false); setMensagem('Contrato registrado.'); atualizar(); }} />
      : <FormularioPrestador caminho={caminho} clinica={clinica} cancelar={() => setNovo(false)}
        salvo={() => { setNovo(false); setMensagem('Cadastro registrado.'); atualizar(); }} />)}
    {pagina.carregando && <Estado titulo="Carregando configurações" carregando />}
    {pagina.erro && <Estado titulo="Não foi possível carregar a configuração" icone="exclamation-circle"
      acao={<button className="tiss-acao" onClick={pagina.recarregar}>Tentar novamente</button>}>
      {erroTiss(pagina.erro, 'Confira a conexão e tente novamente.')}
    </Estado>}
    {!pagina.carregando && !pagina.erro && !itens.length && <Estado titulo="Nenhum cadastro neste grupo" />}
    <ul className="tiss-lista-registros">
      {itens.map(item => <li key={item.id ?? item.registroAns}>
        <div><strong>{item.nome ?? item.codigo}</strong>
          <small>{item.versao ? `Revisão ${item.versao} · ${dataBR(item.vigenciaDeclarada.inicio)}`
            : item.registroAns ? `ANS ${item.registroAns}` : item.cnes ? `${item.codigo} · CNES ${item.cnes}` : item.codigo}</small></div>
        {item.versao && <div className="tiss-registro-acoes">
          <button className="tiss-link" onClick={() => setAlvo({ codigo: item.codigo, versao: item.versao })}>Ver revisão {item.versao}</button>
          <button className="tiss-acao" onClick={() => setAlvo({ codigo: item.codigo })}>Abrir contrato</button>
        </div>}
      </li>)}
    </ul>
    {erroMais && <Aviso tom="erro">{erroMais}</Aviso>}
    {cursor && <div className="tiss-carregar"><button className="tiss-acao" onClick={carregarMais} disabled={buscando}>
      {buscando ? 'Carregando…' : 'Carregar mais cadastros'}
    </button></div>}
    {alvo && <DetalheContrato key={`${alvo.codigo}-${alvo.versao ?? 'atual'}`} alvo={alvo} fechar={() => setAlvo(null)} atualizar={atualizar} />}
  </>;
}

export function ConfiguracoesTiss({ inicial, clinica, cadastroInicial = '/contratos' }) {
  const [caminho, setCaminho] = useState(cadastroInicial);
  const [alvo, setAlvo] = useState(inicial ? { codigo: inicial } : null);
  const preparacao = useConsultaTiss(consultarPreparacao);
  const primeiraFalta = preparacao.dados?.slice(0, cadastros.length).findIndex(valor => valor === false);
  const selecionar = valor => { setCaminho(valor); setAlvo(null); };
  return <div className="tiss-superficie">
    <header className="tiss-secao-topo">
      <div><h2>Configurações TISS</h2><p>Cadastros da clínica, vigências e regras para emissão.</p></div>
      <label className="tiss-campo">Cadastro<select value={caminho} onChange={evento => selecionar(evento.target.value)}>
        {cadastros.map(([valor, rotulo]) => <option key={valor} value={valor}>{rotulo}</option>)}
      </select></label>
    </header>
    <nav aria-label="Preparação do faturamento" className="tiss-trilha-config">
      {cadastros.map(([valor, rotulo], indice) => <button type="button" className="tiss-acao" key={valor}
        aria-current={caminho === valor ? 'step' : undefined} onClick={() => selecionar(valor)}>
        <Icone nome={preparacao.dados?.[indice] === true ? 'check-circle' : 'circle'} /> {rotulo}
      </button>)}
    </nav>
    {primeiraFalta >= 0 && caminho !== cadastros[primeiraFalta][0] && <Aviso>
      Próxima etapa <button className="tiss-link" onClick={() => selecionar(cadastros[primeiraFalta][0])}>{cadastros[primeiraFalta][1]}</button>
    </Aviso>}
    {preparacao.dados?.at(-1) === false && <Aviso>Confira a publicação da tabela TUSS antes de cadastrar tarifas.</Aviso>}
    {caminho === '/operadoras' ? <CatalogoOperadorasTiss /> : caminho === '/convenios/vinculos'
      ? <VinculosOperadorasTiss aoAlterar={preparacao.recarregar} />
      : <ListaCadastro key={caminho} caminho={caminho} alvo={alvo} setAlvo={setAlvo} clinica={clinica} aoAlterar={preparacao.recarregar} />}
  </div>;
}
