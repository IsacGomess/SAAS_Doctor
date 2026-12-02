import { useCallback, useState } from 'react';
import { Aviso, Estado } from './PainelTiss';
import { consultarClinicaCadastro, consultarEdicoesTuss, consultarTermo, consultarVinculos, criarCadastro, listarTodas, revisarContrato } from './tissApi';
import { diaTiss, useGravacaoTiss } from './operacaoTiss';
import { erroTiss } from './selecaoTiss';
import { useConsultaTiss } from './useConsultaTiss';

const faturadora = '/entidades-faturadoras';
const unidade = '/unidades-executantes';
const regras = [
  ['agruparPorCompetencia', 'Separar competências'], ['separarSeriados', 'Separar seriados'],
  ['exigirSeriadoCompleto', 'Exigir série completa'], ['guiaUnicaPorAutorizacao', 'Uma guia por autorização'],
  ['exigirComprovacao', 'Exigir comprovação'], ['permitirValorZero', 'Permitir tarifa zero'],
  ['exigirAssinaturaDigital', 'Exigir assinatura digital']
];
const moeda = /^(\d{1,8})(?:[.,](\d{1,2}))?$/;

function Acoes({ cancelar, ocupado, indisponivel, rotulo }) {
  return <div className="tiss-form-acoes">
    <button type="button" className="tiss-acao" onClick={cancelar} disabled={ocupado}>Cancelar</button>
    <button className="tiss-acao tiss-primaria" disabled={ocupado || indisponivel}>{ocupado ? 'Gravando…' : rotulo}</button>
  </div>;
}

export function FormularioPrestador({ caminho, clinica, cancelar, salvo }) {
  const entidade = caminho === faturadora;
  const [tipo, setTipo] = useState('cnpj');
  const dadosClinica = useConsultaTiss(consultarClinicaCadastro, !clinica);
  const cadastro = clinica ?? dadosClinica.dados;
  const { gravar, ocupado, erro } = useGravacaoTiss();
  async function publicar(evento) {
    evento.preventDefault();
    const campos = new FormData(evento.currentTarget);
    const dados = { codigo: campos.get('codigo'), nome: campos.get('nome') };
    if (entidade) dados.documento = { tipo, numero: campos.get('numero') };
    else dados.cnes = campos.get('cnes');
    if (await gravar(dados, entrada => criarCadastro(caminho, entrada))) salvo();
  }
  return <form onSubmit={publicar} className="tiss-editar-contrato">
    <h3>{entidade ? 'Nova entidade faturadora' : 'Nova unidade executante'}</h3>
    {erro && <Aviso tom="erro">{erro}</Aviso>}
    {dadosClinica.carregando ? <Estado titulo="Consultando dados da clínica" carregando /> : <fieldset disabled={ocupado} className="tiss-grade-form border-0 p-0">
      <label className="tiss-campo">Código interno<input name="codigo" maxLength={64} required /></label>
      <label className="tiss-campo">{entidade ? 'Nome ou razão social' : 'Nome da unidade'}<input name="nome" maxLength={150}
        defaultValue={cadastro?.name} required /></label>
      {entidade ? <>
        <label className="tiss-campo">Tipo de documento<select value={tipo} onChange={e => setTipo(e.target.value)}>
          <option value="cnpj">CNPJ</option><option value="cpf">CPF</option>
        </select></label>
        <label className="tiss-campo">{tipo.toUpperCase()}<input key={tipo} name="numero" required
          pattern={tipo === 'cpf' ? '[0-9]{11}' : '[A-Za-z0-9]{12}[0-9]{2}'}
          maxLength={tipo === 'cpf' ? 11 : 14} defaultValue={tipo === 'cnpj' ? cadastro?.cnpj?.replace(/[^0-9A-Za-z]/g, '') : ''} /></label>
      </> : <label className="tiss-campo">CNES<input name="cnes" pattern="[0-9]{7}" maxLength={7} inputMode="numeric" required /></label>}
    </fieldset>}
    <Acoes cancelar={cancelar} ocupado={ocupado} indisponivel={dadosClinica.carregando} rotulo={entidade ? 'Salvar faturadora' : 'Salvar unidade'} />
  </form>;
}

function EditarTarifa({ item, versao, data, regra, editar, excluir }) {
  const [consulta, setConsulta] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const recorte = [item.codigoTuss, versao, data].join(':');
  async function verificar() {
    setOcupado(true);
    try {
      const resultado = await consultarTermo(item.codigoTuss, versao, data);
      setConsulta({ recorte, termo: resultado.termo });
    } catch (erro) {
      setConsulta({ recorte, erro: erroTiss(erro, 'Código indisponível na edição e data selecionadas.') });
    } finally {
      setOcupado(false);
    }
  }
  return <div className="tiss-grade-form mb-3">
    <label className="tiss-campo">Código TUSS<input pattern="[0-9]{8}" maxLength={8} inputMode="numeric" required
      value={item.codigoTuss} onChange={e => editar({ codigoTuss: e.target.value })} /></label>
    <label className="tiss-campo">Valor por sessão (R$)<input inputMode="decimal" pattern="[0-9]{1,8}([,.][0-9]{1,2})?" required
      value={item.valor} onChange={e => editar({ valor: e.target.value })} /></label>
    {regra === 'por_procedimento' && <label className="tiss-check-linha"><input type="checkbox" checked={item.exigeAutorizacao}
      onChange={e => editar({ exigeAutorizacao: e.target.checked })} /> Exige autorização</label>}
    <div className="d-flex flex-wrap align-items-center gap-2">
      <button type="button" className="tiss-link" disabled={ocupado || !/^\d{8}$/.test(item.codigoTuss) || !versao || !data}
        onClick={verificar}>{ocupado ? 'Consultando…' : 'Consultar termo'}</button>
      <button type="button" className="tiss-link" onClick={excluir}>Remover tarifa</button>
      {consulta?.recorte === recorte && <small role={consulta.erro ? 'alert' : 'status'}>{consulta.erro || consulta.termo}</small>}
    </div>
  </div>;
}

export function FormularioContrato({ contrato, cancelar, salvo }) {
  const carregar = useCallback(async signal => {
    const [vinculos, faturadoras, unidades, edicoes] = await Promise.all([
      consultarVinculos(signal), listarTodas(faturadora, {}, signal),
      listarTodas(unidade, {}, signal), consultarEdicoesTuss(signal)
    ]);
    const ativos = vinculos.filter(item => item.convenioAtivo && item.operadoraAtiva);
    const operadoras = [...new Map(ativos.map(item => [item.operadoraId, item])).values()];
    return { operadoras, faturadoras, unidades, edicoes };
  }, []);
  const consulta = useConsultaTiss(carregar);
  const [regra, setRegra] = useState(contrato?.regras?.autorizacao ?? 'sempre');
  const [inicio, setInicio] = useState(contrato?.vigenciaDeclarada.inicio ?? diaTiss());
  const [versao, setVersao] = useState(contrato?.catalogoTussVersao ?? '');
  const [tarifas, setTarifas] = useState(() => (contrato?.tarifas ?? []).map(item => ({
    id: crypto.randomUUID(), codigoTuss: item.codigoTuss, valor: (item.valorCentavos / 100).toFixed(2).replace('.', ','),
    exigeAutorizacao: item.exigeAutorizacao === true
  })));
  const { gravar, ocupado, erro } = useGravacaoTiss();

  async function publicar(evento) {
    evento.preventDefault();
    const campos = new FormData(evento.currentTarget);
    const entrada = {
      operadoraId: contrato?.operadoraId ?? campos.get('operadora'), entidadeFaturadoraId: campos.get('faturadora'),
      unidadeExecutanteId: campos.get('unidade'), codigoPrestador: campos.get('codigoPrestador'),
      vigencia: { inicio, fim: campos.get('fim') || null }, ativo: campos.has('ativo'),
      comunicacao: campos.get('comunicacao'), formatoRemessa: campos.get('formato'), limiteGuias: Number(campos.get('limite')),
      regras: {
        autorizacao: regra, ...Object.fromEntries(regras.map(([chave]) => [chave, campos.has(chave)])),
        ...(campos.get('prazoEnvioDias') && { prazoEnvioDias: Number(campos.get('prazoEnvioDias')) }),
        ...(campos.get('limiteArquivoBytes') && { limiteArquivoBytes: Number(campos.get('limiteArquivoBytes')) })
      },
      ...(versao && { catalogoTussVersao: versao }),
      tarifas: tarifas.map(item => {
        const [, reais, centavos = ''] = moeda.exec(item.valor);
        return { codigoTuss: item.codigoTuss, valorCentavos: Number(reais) * 100 + Number(centavos.padEnd(2, '0')),
          ...(regra === 'por_procedimento' && { exigeAutorizacao: item.exigeAutorizacao }) };
      }),
      ...(contrato ? { expectedRevision: contrato.versao } : { codigo: campos.get('codigo') })
    };
    if (await gravar(entrada, dados => contrato ? revisarContrato(contrato.codigo, dados) : criarCadastro('/contratos', dados))) salvo();
  }

  const dados = consulta.dados;
  return <form onSubmit={publicar} className="tiss-editar-contrato">
    <h3>{contrato ? 'Nova revisão contratual' : 'Novo contrato TISS'}</h3>
    {consulta.carregando && <Estado titulo="Consultando referências do contrato" carregando />}
    {consulta.erro && <Estado titulo="Referências indisponíveis" acao={<button type="button" className="tiss-acao" onClick={consulta.recarregar}>Tentar novamente</button>}>
      {erroTiss(consulta.erro, 'Não foi possível consultar as configurações.')}
    </Estado>}
    {erro && <Aviso tom="erro">{erro}</Aviso>}
    {dados && <>
      {!contrato && !dados.operadoras.length && <Aviso>Vincule uma operadora ANS a um convênio ativo em Convênios vinculados.</Aviso>}
      {(!dados.faturadoras.length || !dados.unidades.length) && <Aviso>Cadastre a faturadora e a unidade executante antes do contrato.</Aviso>}
      {!dados.edicoes.length && <Aviso>A preparação do catálogo TUSS é necessária para publicar tarifas.</Aviso>}
      <fieldset disabled={ocupado} className="tiss-grade-form border-0 p-0">
        <label className="tiss-campo">Código do contrato<input name="codigo" required maxLength={64} defaultValue={contrato?.codigo} readOnly={Boolean(contrato)} /></label>
        <label className="tiss-campo">Operadora contratada<select name="operadora" required disabled={Boolean(contrato)} defaultValue={contrato?.operadoraId ?? ''}>
          <option value="">Selecione</option>
          {contrato && !dados.operadoras.some(item => item.operadoraId === contrato.operadoraId) &&
            <option value={contrato.operadoraId}>Operadora da revisão existente</option>}
          {dados.operadoras.map(item => <option key={item.operadoraId} value={item.operadoraId}>
            {item.operadoraNome} · ANS {item.registroAns} · {item.convenioNome}
          </option>)}
        </select></label>
        {[['faturadora', 'Entidade faturadora', dados.faturadoras, contrato?.entidadeFaturadoraId],
          ['unidade', 'Unidade executante', dados.unidades, contrato?.unidadeExecutanteId]].map(([nome, rotulo, opcoes, inicial]) =>
          <label className="tiss-campo" key={nome}>{rotulo}<select name={nome} required defaultValue={inicial ?? ''}>
            <option value="">Selecione</option>{opcoes.map(item => <option key={item.id} value={item.id}>{item.nome}</option>)}
          </select></label>)}
        <label className="tiss-campo">Código do prestador na operadora<input name="codigoPrestador" required maxLength={14} defaultValue={contrato?.codigoPrestador} /></label>
        <label className="tiss-campo">Início da vigência<input type="date" required min={contrato?.vigenciaDeclarada.inicio}
          value={inicio} onChange={e => setInicio(e.target.value)} /></label>
        <label className="tiss-campo">Fim da vigência<input name="fim" type="date" min={inicio} defaultValue={contrato?.vigenciaDeclarada.fim ?? ''} /></label>
        <label className="tiss-campo">Versão de comunicação<input name="comunicacao" required pattern="[0-9]{2}[.][0-9]{2}[.][0-9]{2}"
          defaultValue={contrato?.comunicacao ?? '04.03.00'} /></label>
        <label className="tiss-campo">Formato da remessa<select name="formato" defaultValue={contrato?.formatoRemessa ?? 'xml'}>
          <option value="xml">XML</option><option value="zip">ZIP</option>
        </select></label>
        <label className="tiss-campo">Limite de guias<input name="limite" type="number" min={1} max={100} required defaultValue={contrato?.limiteGuias ?? 50} /></label>
        <label className="tiss-campo">Prazo de envio em dias<input name="prazoEnvioDias" type="number" min={1} defaultValue={contrato?.regras?.prazoEnvioDias ?? ''} /></label>
        <label className="tiss-campo">Limite de bytes por arquivo<input name="limiteArquivoBytes" type="number" min={1} defaultValue={contrato?.regras?.limiteArquivoBytes ?? ''} /></label>
        <label className="tiss-campo">Regra de autorização<select value={regra} onChange={e => setRegra(e.target.value)}>
          <option value="sempre">Sempre</option><option value="por_procedimento">Por procedimento</option><option value="nunca">Dispensada</option>
        </select></label>
        <label className="tiss-check-linha"><input name="ativo" type="checkbox" defaultChecked={contrato?.ativo ?? true} /> Contrato ativo</label>
      </fieldset>
      <fieldset className="tiss-regras" disabled={ocupado}>
        <legend>Regras da remessa</legend>
        {regras.map(([chave, rotulo]) => <label className="tiss-check-linha" key={chave}>
          <input type="checkbox" name={chave} defaultChecked={contrato?.regras?.[chave] === true} /> {rotulo}
        </label>)}
      </fieldset>
      <fieldset className="tiss-regras" disabled={ocupado}>
        <legend>Tarifas contratuais</legend>
        <label className="tiss-campo mb-3">Edição TUSS<select value={versao} onChange={e => setVersao(e.target.value)} required={tarifas.length > 0}>
          <option value="">{dados.edicoes.length ? 'Selecione' : 'Nenhuma edição publicada'}</option>
          {dados.edicoes.map(item => <option key={item} value={item}>{item}</option>)}
        </select></label>
        {tarifas.map(item => <EditarTarifa key={item.id} item={item} versao={versao} data={inicio} regra={regra}
          editar={mudanca => setTarifas(atual => atual.map(linha => linha.id === item.id ? { ...linha, ...mudanca } : linha))}
          excluir={() => setTarifas(atual => atual.filter(linha => linha.id !== item.id))} />)}
        <button className="tiss-acao" type="button" disabled={!dados.edicoes.length}
          onClick={() => setTarifas(atual => [...atual, { id: crypto.randomUUID(), codigoTuss: '', valor: '', exigeAutorizacao: false }])}>
          Adicionar tarifa
        </button>
      </fieldset>
    </>}
    <Acoes cancelar={cancelar} ocupado={ocupado} indisponivel={!dados || !dados.faturadoras.length || !dados.unidades.length || (!contrato && !dados.operadoras.length)}
      rotulo={contrato ? 'Publicar revisão' : 'Salvar contrato'} />
  </form>;
}
