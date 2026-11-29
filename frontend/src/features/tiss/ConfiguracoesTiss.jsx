import { useCallback, useRef, useState } from 'react';
import { consultarCadastro, consultarContrato, revisarContrato } from './tissApi';
import { dataBR, erroTiss, momentoBR, valorBR } from './selecaoTiss';
import { Aviso, Drawer, Estado, Icone } from './PainelTiss';
import { useConsultaTiss } from './useConsultaTiss';

const cadastros = [
  ['/contratos', 'Contratos'], ['/entidades-faturadoras', 'Faturadoras'],
  ['/unidades-executantes', 'Unidades executantes'], ['/operadoras', 'Operadoras ANS']
];
const regras = [
  ['agruparPorCompetencia', 'Separar competências'], ['separarSeriados', 'Separar seriados'],
  ['exigirSeriadoCompleto', 'Exigir série completa'], ['guiaUnicaPorAutorizacao', 'Uma guia por autorização'],
  ['exigirComprovacao', 'Exigir comprovação'], ['permitirValorZero', 'Permitir tarifa zero'],
  ['exigirAssinaturaDigital', 'Exigir assinatura digital']
];

function RevisaoContrato({ contrato, salvo, cancelar }) {
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState('');
  const tentativa = useRef(null);

  async function publicar(evento) {
    evento.preventDefault();
    if (busy) return;
    const form = new FormData(evento.currentTarget);
    const { operadoraId, entidadeFaturadoraId, unidadeExecutanteId, comunicacao, ativo, catalogoTussVersao, tarifas, versao } = contrato;
    const entrada = {
      operadoraId, entidadeFaturadoraId, unidadeExecutanteId, comunicacao, ativo,
      codigoPrestador: form.get('codigoPrestador').trim(), formatoRemessa: form.get('formato'),
      limiteGuias: Number(form.get('limiteGuias')), vigencia: { inicio: form.get('inicio'), fim: form.get('fim') || null },
      regras: {
        autorizacao: contrato.regras.autorizacao, ...Object.fromEntries(regras.map(([chave]) => [chave, form.has(chave)])),
        ...(contrato.regras.prazoEnvioDias ? { prazoEnvioDias: contrato.regras.prazoEnvioDias } : {}),
        ...(contrato.regras.limiteArquivoBytes ? { limiteArquivoBytes: contrato.regras.limiteArquivoBytes } : {})
      },
      catalogoTussVersao: catalogoTussVersao ?? undefined,
      tarifas: tarifas.map(({ exigeAutorizacao, ...tarifa }) => ({ ...tarifa, ...(exigeAutorizacao !== null ? { exigeAutorizacao } : {}) })),
      expectedRevision: versao
    };
    if (entrada.vigencia.fim && entrada.vigencia.fim <= entrada.vigencia.inicio) {
      setErro('O fim precisa ser posterior ao início da vigência.');
      return;
    }
    const impressao = JSON.stringify(entrada);
    if (tentativa.current?.impressao !== impressao) tentativa.current = { impressao, requestId: crypto.randomUUID() };
    setBusy(true);
    setErro('');
    try {
      await revisarContrato(contrato.codigo, { ...entrada, requestId: tentativa.current.requestId });
      salvo();
    } catch (falha) {
      setErro(erroTiss(falha, 'Não foi possível publicar a revisão.'));
    } finally {
      setBusy(false);
    }
  }

  return <form onSubmit={publicar} className="tiss-editar-contrato">
    <h3>Nova revisão contratual</h3>
    <p>Informe quando as alterações entram em vigor. Revise o credenciamento antes de publicar.</p>
    {erro && <Aviso tom="erro">{erro}</Aviso>}
    <div className="tiss-grade-form">
      <label className="tiss-campo">Início da vigência<input type="date" name="inicio" required min={contrato.vigenciaDeclarada.inicio} /></label>
      <label className="tiss-campo">Fim da vigência<input type="date" name="fim" defaultValue={contrato.vigenciaDeclarada.fim ?? ''} /></label>
      <label className="tiss-campo">Código do prestador<input name="codigoPrestador" required maxLength={14} defaultValue={contrato.codigoPrestador} /></label>
      <label className="tiss-campo">Formato da remessa<select name="formato" defaultValue={contrato.formatoRemessa}>
        <option value="xml">XML</option><option value="zip">ZIP</option></select></label>
      <label className="tiss-campo">Limite de guias<input name="limiteGuias" type="number" min={1} max={100} required defaultValue={contrato.limiteGuias} /></label>
    </div>
    <fieldset className="tiss-regras">
      <legend>Regras da remessa</legend>
      {regras.map(([chave, rotulo]) => <label className="tiss-check-linha" key={chave}>
        <input type="checkbox" name={chave} defaultChecked={contrato.regras[chave] === true} /> {rotulo}
      </label>)}
    </fieldset>
    <div className="tiss-form-acoes">
      <button type="button" className="tiss-acao" onClick={cancelar} disabled={busy}>Cancelar revisão</button>
      <button className="tiss-acao tiss-primaria" disabled={busy}>{busy ? 'Publicando…' : 'Publicar revisão'}</button>
    </div>
  </form>;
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
      {editar ? <RevisaoContrato contrato={dados} cancelar={() => setEditar(false)}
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

function ListaCadastro({ caminho, alvo, setAlvo }) {
  const carregar = useCallback(signal => consultarCadastro(caminho, undefined, signal), [caminho]);
  const pagina = useConsultaTiss(carregar);
  const [extra, setExtra] = useState(null);
  const [buscando, setBuscando] = useState(false);
  const [erroMais, setErroMais] = useState('');
  const dadosExtras = extra?.versao === pagina.versao ? extra : null;
  const itens = [...(pagina.dados?.itens ?? []), ...(dadosExtras?.itens ?? [])];
  const cursor = dadosExtras ? dadosExtras.cursor : pagina.dados?.proximoCursor;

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
    {alvo && <DetalheContrato key={`${alvo.codigo}-${alvo.versao ?? 'atual'}`} alvo={alvo} fechar={() => setAlvo(null)} atualizar={pagina.recarregar} />}
  </>;
}

export function ConfiguracoesTiss({ inicial }) {
  const [caminho, setCaminho] = useState('/contratos');
  const [alvo, setAlvo] = useState(inicial ? { codigo: inicial } : null);
  return <div className="tiss-superficie">
    <header className="tiss-secao-topo">
      <div><h2>Configurações TISS</h2><p>Cadastros da clínica, vigências e regras para emissão.</p></div>
      <label className="tiss-campo">Cadastro<select value={caminho} onChange={evento => { setCaminho(evento.target.value); setAlvo(null); }}>
        {cadastros.map(([valor, rotulo]) => <option key={valor} value={valor}>{rotulo}</option>)}
      </select></label>
    </header>
    <ListaCadastro key={caminho} caminho={caminho} alvo={alvo} setAlvo={setAlvo} />
  </div>;
}
