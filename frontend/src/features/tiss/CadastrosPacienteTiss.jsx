import { useCallback, useState } from 'react';
import { Aviso, Drawer, Estado } from './PainelTiss';
import { capacidadesTiss, consultarAutorizacoes, consultarCarteira, consultarCoberturas, consultarPlanejamento, criarCadastro,
  listarTodas, profissionaisDaAgenda, salvarCobertura } from './tissApi';
import { diaTiss, useGravacaoTiss, versoesAtuais } from './operacaoTiss';
import { dataBR, erroTiss } from './selecaoTiss';
import { useConsultaTiss } from './useConsultaTiss';
import './FaturamentoTiss.css';

function CarteiraBeneficiario({ pacienteId, cobertura }) {
  const carregar = useCallback(signal => consultarCarteira(pacienteId, cobertura.codigo, cobertura.versao, signal),
    [pacienteId, cobertura.codigo, cobertura.versao]);
  const carteira = useConsultaTiss(carregar);
  if (carteira.erro) return <small role="alert">{erroTiss(carteira.erro, 'Carteirinha indisponível.')}
    <button type="button" className="tiss-link ms-2" onClick={carteira.recarregar}>Tentar novamente</button></small>;
  return <small role="status">{carteira.carregando ? 'Consultando carteirinha…' : `Carteirinha ${carteira.dados?.carteira ?? 'indisponível'}`}</small>;
}

function CoberturaForm({ pacienteId, cobertura, contratos, salvar, cancelar }) {
  const { gravar, ocupado, erro } = useGravacaoTiss();
  async function enviar(evento) {
    evento.preventDefault();
    const campos = new FormData(evento.currentTarget);
    const carteira = String(campos.get('carteira')).trim();
    const entrada = {
      codigoContrato: cobertura?.codigoContrato ?? campos.get('contrato'),
      ativo: campos.has('ativo'),
      vigencia: { inicio: campos.get('inicio'), fim: campos.get('fim') || null },
      validadeCarteira: campos.get('validade') || null,
      ...(carteira && { carteira }),
      ...(cobertura ? { expectedRevision: cobertura.versao } : { codigo: campos.get('codigo') })
    };
    if (await gravar(entrada, dados => salvarCobertura(pacienteId, cobertura?.codigo, dados))) salvar();
  }
  return <form onSubmit={enviar} className="tiss-editar-contrato">
    <h3>{cobertura ? 'Revisar cobertura' : 'Adicionar cobertura'}</h3>
    {erro && <Aviso tom="erro">{erro}</Aviso>}
    <fieldset disabled={ocupado} className="tiss-grade-form border-0 m-0 p-0">
      <label className="tiss-campo">Identificação da cobertura<input name="codigo" required maxLength={64}
        defaultValue={cobertura?.codigo} readOnly={Boolean(cobertura)} /></label>
      <label className="tiss-campo">Convênio e contrato<select name="contrato" required disabled={Boolean(cobertura)}
        defaultValue={cobertura?.codigoContrato ?? ''}>
        <option value="">Selecione</option>
        {versoesAtuais(contratos).filter(item => item.ativo || item.codigo === cobertura?.codigoContrato).map(item =>
          <option key={item.codigo} value={item.codigo}>{item.operadoraNome ? `${item.operadoraNome} · ${item.codigo}` : item.codigo}</option>)}
      </select></label>
      <label className="tiss-campo">Carteira do beneficiário<input name="carteira" required={!cobertura} maxLength={20}
        autoComplete="off" placeholder={cobertura ? 'Em branco mantém a carteira atual' : undefined} /></label>
      <label className="tiss-campo">Validade da carteira<input name="validade" type="date" defaultValue={cobertura?.validadeCarteira ?? ''} /></label>
      <label className="tiss-campo">Início da cobertura<input name="inicio" type="date" required
        min={cobertura?.vigenciaDeclarada.inicio} defaultValue={cobertura?.vigenciaDeclarada.inicio ?? diaTiss()} /></label>
      <label className="tiss-campo">Fim da cobertura<input name="fim" type="date" defaultValue={cobertura?.vigenciaDeclarada.fim ?? ''} /></label>
      <label className="tiss-check-linha"><input name="ativo" type="checkbox" defaultChecked={cobertura?.ativo ?? true} /> Cobertura ativa</label>
    </fieldset>
    <div className="tiss-form-acoes">
      <button type="button" className="tiss-acao" onClick={cancelar} disabled={ocupado}>Cancelar</button>
      <button className="tiss-acao tiss-primaria" disabled={ocupado}>{ocupado ? 'Salvando…' : 'Salvar cobertura'}</button>
    </div>
  </form>;
}

function AutorizacaoForm({ pacienteId, salvar, cancelar }) {
  const [inicio, setInicio] = useState(diaTiss);
  const [codigo, setCodigo] = useState('');
  const [quantidadeLinhas, setQuantidadeLinhas] = useState(1);
  const carregar = useCallback(signal => consultarPlanejamento(pacienteId, inicio, signal), [pacienteId, inicio]);
  const plano = useConsultaTiss(carregar, Boolean(inicio));
  const equipe = useConsultaTiss(profissionaisDaAgenda);
  const cobertura = plano.dados?.coberturas.find(item => item.codigo === codigo);
  const equipeSolicitante = equipe.dados?.filter(item => item.role !== 'administrador') ?? [];
  const { gravar, ocupado, erro } = useGravacaoTiss();
  async function enviar(evento) {
    evento.preventDefault();
    const campos = new FormData(evento.currentTarget);
    const senha = String(campos.get('senha')).trim();
    const entrada = {
      pacienteId, codigoCobertura: cobertura.codigo, codigoContrato: cobertura.codigoContrato,
      solicitanteId: campos.get('solicitante'), numeroGuia: campos.get('guia'), dataAutorizacao: campos.get('data'),
      vigencia: { inicio, fim: campos.get('fim') || null },
      ...(senha && { senha }),
      procedimentos: campos.getAll('tuss').map((codigoTuss, index) =>
        ({ codigoTuss, quantidadeAutorizada: Number(campos.getAll('sessoes')[index]) }))
    };
    if (await gravar(entrada, dados => criarCadastro('/autorizacoes', dados))) salvar();
  }
  return <form onSubmit={enviar} className="tiss-editar-contrato">
    <h3>Registrar autorização da operadora</h3>
    {erro && <Aviso tom="erro">{erro}</Aviso>}
    {(plano.erro || equipe.erro) && <Aviso tom="erro">{erroTiss(plano.erro ?? equipe.erro, 'Não foi possível consultar coberturas e profissionais.')}</Aviso>}
    <fieldset className="tiss-grade-form border-0 m-0 p-0" disabled={ocupado}>
      <label className="tiss-campo">Início da autorização<input type="date" value={inicio} required
        onChange={evento => { setInicio(evento.target.value); setCodigo(''); }} /></label>
      <label className="tiss-campo">Fim da autorização<input type="date" name="fim" min={inicio} /></label>
      <label className="tiss-campo">Cobertura<select value={codigo} onChange={evento => setCodigo(evento.target.value)} required>
        <option value="">{plano.carregando ? 'Carregando…' : 'Selecione'}</option>
        {plano.dados?.coberturas.map(item => <option key={item.codigo} value={item.codigo}>{item.operadora} · {item.codigo}</option>)}
      </select></label>
      <label className="tiss-campo">Profissional solicitante<select name="solicitante" required>
        <option value="">{equipe.carregando ? 'Carregando…' : 'Selecione'}</option>
        {equipeSolicitante.map(item => <option key={item._id} value={item._id}>{item.name}</option>)}
      </select></label>
      <label className="tiss-campo">Número da guia da operadora<input name="guia" maxLength={20} required /></label>
      <label className="tiss-campo">Data da autorização<input name="data" type="date" required max={diaTiss()} defaultValue={diaTiss()} /></label>
      <label className="tiss-campo">Senha da autorização (quando informada)<input name="senha" maxLength={20} type="password" autoComplete="off" /></label>
    </fieldset>
    {cobertura && <fieldset key={cobertura.codigo} className="tiss-regras" disabled={ocupado}>
      <legend>Procedimentos e sessões autorizadas</legend>
      {Array.from({ length: quantidadeLinhas }, (_, indice) => <div className="tiss-grade-form mb-2" key={indice}>
        <label className="tiss-campo">Procedimento {indice + 1}<select name="tuss" required defaultValue="">
          <option value="">Selecione</option>
          {cobertura.procedimentos.map(item => <option key={item.codigoTuss} value={item.codigoTuss}>{item.codigoTuss} · {item.termo}</option>)}
        </select></label>
        <label className="tiss-campo">Sessões<input name="sessoes" type="number" min={1} max={1000} defaultValue={1} required /></label>
      </div>)}
      {quantidadeLinhas < cobertura.procedimentos.length && <button type="button" className="tiss-acao" onClick={() => setQuantidadeLinhas(valor => valor + 1)}>Adicionar procedimento</button>}
      {quantidadeLinhas > 1 && <button type="button" className="tiss-acao ms-2" onClick={() => setQuantidadeLinhas(valor => valor - 1)}>Remover último</button>}
    </fieldset>}
    {!plano.carregando && plano.dados?.coberturas.length === 0 && <Aviso>Cadastre uma cobertura vigente para esta data.</Aviso>}
    <div className="tiss-form-acoes">
      <button type="button" className="tiss-acao" onClick={cancelar} disabled={ocupado}>Cancelar</button>
      <button className="tiss-acao tiss-primaria" disabled={ocupado || !cobertura || !equipeSolicitante.length}>
        {ocupado ? 'Salvando…' : 'Salvar autorização'}
      </button>
    </div>
  </form>;
}

export function CadastrosPacienteTiss({ paciente, capacidades, fechar }) {
  const [edicao, setEdicao] = useState(null);
  const [mensagem, setMensagem] = useState('');
  const [carteiraVisivel, setCarteiraVisivel] = useState(null);
  const podeConfigurar = capacidades.includes(capacidadesTiss.configurar);
  const podeAutorizar = capacidades.includes(capacidadesTiss.autorizar);
  const carregarCoberturas = useCallback(signal => consultarCoberturas(paciente._id, signal), [paciente._id]);
  const carregarAutorizacoes = useCallback(signal => consultarAutorizacoes(paciente._id, signal), [paciente._id]);
  const carregarContratos = useCallback(signal => listarTodas('/contratos', {}, signal), []);
  const coberturas = useConsultaTiss(carregarCoberturas, podeConfigurar);
  const autorizacoes = useConsultaTiss(carregarAutorizacoes, podeAutorizar);
  const contratos = useConsultaTiss(carregarContratos, podeConfigurar && edicao?.tipo === 'cobertura');
  const concluir = (consulta, texto) => {
    setEdicao(null); setCarteiraVisivel(null); consulta.recarregar(); setMensagem(texto);
  };

  return <Drawer titulo="Convênios e autorizações" contexto={paciente.name} fechar={fechar}>
    <div className="tiss-app">
      {mensagem && <Aviso tom="sucesso">{mensagem}</Aviso>}
      {podeConfigurar && <section className="mb-4">
        <header className="tiss-secao-topo"><h3>Coberturas do beneficiário</h3>
          {!edicao && <button className="tiss-acao" onClick={() => setEdicao({ tipo: 'cobertura' })}>Adicionar cobertura</button>}
        </header>
        {coberturas.carregando && <Estado titulo="Consultando coberturas" carregando />}
        {coberturas.erro && <Aviso tom="erro">{erroTiss(coberturas.erro, 'Não foi possível consultar as coberturas.')}</Aviso>}
        {coberturas.dados?.length === 0 && <p>Nenhuma cobertura TISS cadastrada.</p>}
        <ul className="tiss-lista-registros">{versoesAtuais(coberturas.dados ?? []).map(item => <li key={item.id}>
          <div><strong>{item.codigo} · {item.codigoContrato}</strong><small>Revisão {item.versao} · {item.ativo ? 'Ativa' : 'Inativa'} · {dataBR(item.vigenciaDeclarada.inicio)}</small>
            {carteiraVisivel === item.id ? <CarteiraBeneficiario pacienteId={paciente._id} cobertura={item} />
              : <small>Carteirinha {item.finalCarteira ? `•••• ${item.finalCarteira}` : 'protegida'} · Validade {dataBR(item.validadeCarteira)}</small>}
          </div>
          {!edicao && <div className="tiss-registro-acoes">
            <button className="tiss-link" type="button" onClick={() => setCarteiraVisivel(carteiraVisivel === item.id ? null : item.id)}>
              {carteiraVisivel === item.id ? 'Ocultar carteirinha' : 'Ver carteirinha'}
            </button>
            <button className="tiss-link" type="button" onClick={() => { setCarteiraVisivel(null); setEdicao({ tipo: 'cobertura', item }); }}>Revisar cobertura</button>
          </div>}
        </li>)}</ul>
        {edicao?.tipo === 'cobertura' && <>
          {contratos.carregando && <Estado titulo="Consultando contratos" carregando />}
          {contratos.erro && <Aviso tom="erro">{erroTiss(contratos.erro, 'Não foi possível consultar os contratos.')}</Aviso>}
          {contratos.dados?.length === 0 && <Aviso>Cadastre um contrato em Faturamento TISS antes de adicionar a cobertura.</Aviso>}
          {contratos.dados?.length > 0 && <CoberturaForm pacienteId={paciente._id} cobertura={edicao.item} contratos={contratos.dados}
            cancelar={() => setEdicao(null)} salvar={() => concluir(coberturas, 'Cobertura gravada.')} />}
        </>}
      </section>}
      {podeAutorizar && <section>
        <header className="tiss-secao-topo"><h3>Autorizações</h3>
          {!edicao && <button className="tiss-acao" onClick={() => setEdicao({ tipo: 'autorizacao' })}>Registrar autorização</button>}
        </header>
        {autorizacoes.carregando && <Estado titulo="Consultando autorizações" carregando />}
        {autorizacoes.erro && <Aviso tom="erro">{erroTiss(autorizacoes.erro, 'Não foi possível consultar as autorizações.')}</Aviso>}
        {autorizacoes.dados?.length === 0 && <p>Nenhuma autorização cadastrada.</p>}
        <ul className="tiss-lista-registros">{autorizacoes.dados?.map(item => <li key={item.id}>
          <div><strong>Guia {item.numeroGuia}</strong><small>{item.codigoCobertura} · {item.contagem.disponiveis} sessões disponíveis · {item.vigenteNaData ? 'Vigente' : 'Fora da vigência'}</small></div>
        </li>)}</ul>
        {edicao?.tipo === 'autorizacao' && <AutorizacaoForm pacienteId={paciente._id} cancelar={() => setEdicao(null)}
          salvar={() => concluir(autorizacoes, 'Autorização registrada.')} />}
      </section>}
    </div>
  </Drawer>;
}
