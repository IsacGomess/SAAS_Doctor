import { useCallback, useState } from 'react';
import { Aviso, Drawer, Estado } from './PainelTiss';
import { capacidadesTiss, consultarAutorizacoes, consultarCarteira, consultarCoberturas, consultarConveniosClinica,
  consultarContratosElegiveis, consultarPlanejamento, consultarVinculos, criarCadastro,
  listarTodas, profissionaisDaAgenda, salvarCobertura } from './tissApi';
import { diaTiss, useGravacaoTiss, versoesAtuais } from './operacaoTiss';
import { codigoErro, dataBR, erroTiss } from './selecaoTiss';
import { useConsultaTiss } from './useConsultaTiss';
import { useErrosFormulario } from './useErrosFormulario';
import { ErroAcao, ErroCampo } from './ErrosFormulario';
import { SolicitanteExternoTiss } from './SolicitanteExternoTiss';
import { RevisarAutorizacaoTiss } from './RevisarAutorizacaoTiss';
import './FaturamentoTiss.css';

function CarteiraBeneficiario({ pacienteId, cobertura }) {
  const carregar = useCallback(signal => consultarCarteira(pacienteId, cobertura.codigo, cobertura.versao, signal),
    [pacienteId, cobertura.codigo, cobertura.versao]);
  const carteira = useConsultaTiss(carregar);
  if (carteira.erro) return <small role="alert">{erroTiss(carteira.erro, 'Carteirinha indisponível.')}
    <button type="button" className="tiss-link ms-2" onClick={carteira.recarregar}>Tentar novamente</button></small>;
  return <small role="status">{carteira.carregando ? 'Consultando carteirinha…' : `Carteirinha ${carteira.dados?.carteira ?? 'indisponível'}`}</small>;
}

function CoberturaForm({ pacienteId, cobertura, convenios, contratoAtual, salvar, cancelar }) {
  const { gravar, ocupado, erro } = useGravacaoTiss();
  const validacao = useErrosFormulario();
  const [convenioId, setConvenioId] = useState(cobertura?.convenioId ?? '');
  const [inicio, setInicio] = useState(cobertura?.vigenciaDeclarada.inicio ?? diaTiss());
  const [contratoEscolhido, setContratoEscolhido] = useState('');
  const contratoFixo = cobertura?.codigoContrato;
  const carregar = useCallback(signal => consultarContratosElegiveis(convenioId, inicio, signal), [convenioId, inicio]);
  const consulta = useConsultaTiss(carregar, Boolean(convenioId && inicio && !contratoFixo));
  const elegiveis = consulta.dados ?? [];
  const codigoContrato = contratoFixo ?? (elegiveis.length === 1 ? elegiveis[0].codigo : contratoEscolhido);
  const opcoes = convenios.filter(item => item.ativo !== false || item._id === convenioId);
  const nomeConvenio = opcoes.find(item => item._id === convenioId)?.nome;

  async function enviar(evento) {
    evento.preventDefault();
    const campos = new FormData(evento.currentTarget);
    const carteira = String(campos.get('carteira')).trim();
    const fim = campos.get('fim') || null;
    const validade = campos.get('validade') || null;
    const ativo = campos.has('ativo');
    const invalidos = {};
    if (fim && fim <= inicio) invalidos.fim = 'O fim deve ser posterior ao início da cobertura.';
    if (ativo && validade && validade < inicio) invalidos.validade = 'A carteirinha deve estar válida no início da cobertura.';
    if (elegiveis.length > 1 && !elegiveis.some(item => item.codigo === codigoContrato)) {
      invalidos.contrato = 'Selecione um contrato para distinguir as opções do convênio.';
    }
    validacao.definirCampos(invalidos);
    if (Object.keys(invalidos).length) return;
    const entrada = {
      ...(convenioId && { convenioId }),
      ...(codigoContrato && { codigoContrato }),
      ativo, vigencia: { inicio, fim }, validadeCarteira: validade, plano: String(campos.get('plano')).trim() || null,
      ...(carteira && { carteira }),
      ...(cobertura && { expectedRevision: cobertura.versao })
    };
    const resultado = await gravar(entrada, async dados => {
      try { return await salvarCobertura(pacienteId, cobertura?.codigo, dados); }
      catch (falha) {
        const campo = { TISS_CARTEIRA_EXPIRADA: 'validade', TISS_CONVENIO_NAO_ENCONTRADO: 'convenio',
          TISS_CONTRATO_NAO_ENCONTRADO: 'contrato', TISS_VIGENCIA_REVISAO: 'inicio' }[codigoErro(falha)];
        if (campo) validacao.definirCampos({ [campo]: erroTiss(falha, 'Confira este campo.') });
        throw falha;
      }
    });
    if (resultado) salvar(resultado);
  }

  return <form {...validacao.formProps} onSubmit={enviar} className="tiss-editar-contrato">
    <h3>{cobertura ? 'Revisar cobertura' : 'Adicionar cobertura'}</h3>
    <fieldset disabled={ocupado} className="tiss-grade-form border-0 m-0 p-0">
      {(!contratoFixo || convenioId) && <label className="tiss-campo">Convênio<select value={convenioId} required
        disabled={Boolean(cobertura?.convenioId)} onChange={e => { setConvenioId(e.target.value); setContratoEscolhido(''); }}
        {...validacao.campo('convenio')}>
        <option value="">{opcoes.length ? 'Selecione o convênio' : 'Cadastre ou vincule um convênio em Minha Clínica'}</option>
        {opcoes.map(item => <option key={item._id} value={item._id}>{item.nome}</option>)}
      </select><ErroCampo validacao={validacao} campo="convenio" /></label>}
      {(contratoFixo || elegiveis.length === 1) && <div className="tiss-campo">
        <strong>Contrato</strong>
        <span>{contratoAtual?.nome || elegiveis[0]?.nome || 'Contrato cadastrado'}</span>
      </div>}
      {elegiveis.length > 1 && <label className="tiss-campo">Contrato<select value={contratoEscolhido} required
        onChange={e => setContratoEscolhido(e.target.value)} {...validacao.campo('contrato')}>
        <option value="">Selecione o contrato</option>
        {elegiveis.map((item, indice) => <option value={item.codigo} key={item.codigo}>{item.nome || 'Contrato elegível ' + (indice + 1)}</option>)}
      </select><ErroCampo validacao={validacao} campo="contrato" /></label>}
      <label className="tiss-campo">Carteira do beneficiário<input name="carteira" required={!cobertura} maxLength={20}
        autoComplete="off" placeholder={cobertura ? 'Em branco mantém a carteira atual' : undefined} {...validacao.campo('carteira')} />
        <ErroCampo validacao={validacao} campo="carteira" />
      </label>
      <label className="tiss-campo">Plano (opcional)<input name="plano" maxLength={100} defaultValue={cobertura?.plano ?? ''} /></label>
      <label className="tiss-campo">Validade da carteira<input name="validade" type="date" defaultValue={cobertura?.validadeCarteira ?? ''}
        {...validacao.campo('validade')} /><ErroCampo validacao={validacao} campo="validade" /></label>
      <label className="tiss-campo">Início da cobertura<input name="inicio" type="date" required value={inicio}
        onChange={e => { setInicio(e.target.value); setContratoEscolhido(''); }} min={cobertura?.vigenciaDeclarada.inicio}
        {...validacao.campo('inicio')} /><ErroCampo validacao={validacao} campo="inicio" /></label>
      <label className="tiss-campo">Fim da cobertura<input name="fim" type="date" defaultValue={cobertura?.vigenciaDeclarada.fim ?? ''}
        {...validacao.campo('fim')} /><ErroCampo validacao={validacao} campo="fim" /></label>
      <label className="tiss-check-linha"><input name="ativo" type="checkbox" defaultChecked={cobertura?.ativo ?? true} /> Cobertura ativa</label>
    </fieldset>
    {consulta.carregando && <small role="status">Consultando contratos na data informada…</small>}
    {consulta.erro && <Aviso>Contrato ainda sem confirmação. A carteirinha pode ser salva. <button type="button" className="tiss-link"
      onClick={consulta.recarregar}>Tentar novamente</button></Aviso>}
    {convenioId && !contratoFixo && consulta.dados?.length === 0 && <Aviso>
      {nomeConvenio || 'Este convênio'} ainda não tem contrato elegível nesta data. Salve a carteirinha e complete o cadastro em Contratos e tarifas.
    </Aviso>}
    <div className="tiss-form-acoes">
      <button type="button" className="tiss-acao" onClick={cancelar} disabled={ocupado}>Cancelar</button>
      <div className="tiss-acao-final">
        <ErroAcao mensagem={erro || validacao.resumo} />
        <button className="tiss-acao tiss-primaria" disabled={ocupado}>{ocupado ? 'Salvando…' : 'Salvar cobertura'}</button>
      </div>
    </div>
  </form>;
}

function AutorizacaoForm({ pacienteId, salvar, cancelar }) {
  const [inicio, setInicio] = useState(diaTiss);
  const [codigo, setCodigo] = useState('');
  const [tipoSolicitante, setTipoSolicitante] = useState('interno');
  const [externo, setExterno] = useState(null);
  const [contratadoProprio, setContratadoProprio] = useState(false);
  const [codigoNaoInformado, setCodigoNaoInformado] = useState(false);
  const [quantidadeLinhas, setQuantidadeLinhas] = useState(1);
  const carregar = useCallback(signal => consultarPlanejamento(pacienteId, inicio, signal), [pacienteId, inicio]);
  const plano = useConsultaTiss(carregar, Boolean(inicio));
  const equipe = useConsultaTiss(profissionaisDaAgenda, tipoSolicitante === 'interno');
  const cobertura = plano.dados?.coberturas.find(item => item.codigo === codigo);
  const equipeSolicitante = equipe.dados?.filter(item => item.role !== 'administrador') ?? [];
  const { gravar, ocupado, erro } = useGravacaoTiss();
  const validacao = useErrosFormulario();
  function selecionarExterno(profissional) {
    if (profissional?.id !== externo?.id) {
      setContratadoProprio(false);
      setCodigoNaoInformado(false);
    }
    setExterno(profissional);
    validacao.limparCampo('solicitante');
  }
  async function enviar(evento) {
    evento.preventDefault();
    if (!cobertura) return;
    const campos = new FormData(evento.currentTarget);
    if (tipoSolicitante === 'externo' && !externo) {
      validacao.definirCampos({ solicitante: 'Selecione ou salve o cadastro do solicitante externo.' });
      return;
    }
    const codigos = campos.getAll('tuss');
    if (new Set(codigos).size !== codigos.length) {
      validacao.definirCampos({ 'procedimento-0': 'Adicione cada procedimento apenas uma vez.' });
      return;
    }
    validacao.limpar();
    const senha = String(campos.get('senha')).trim();
    const entrada = {
      pacienteId, codigoCobertura: cobertura.codigo, codigoContrato: cobertura.codigoContrato,
      ...(tipoSolicitante === 'interno' ? { solicitanteId: campos.get('solicitante') } : {
        solicitanteExternoId: externo.id,
        ...(campos.get('motivoCbo')?.trim() && { motivoCboDesconhecido: campos.get('motivoCbo').trim() }),
        contratadoSolicitante: contratadoProprio ? { proprio: true } : {
          ...(campos.get('codigoContratado')?.trim() && { codigo: campos.get('codigoContratado').trim() }),
          ...(codigoNaoInformado && { codigoNaoInformado: true }),
          ...(campos.get('nomeContratado')?.trim() && { nome: campos.get('nomeContratado').trim() })
        }
      }),
      numeroGuia: campos.get('guia'), dataAutorizacao: campos.get('data'),
      vigencia: { inicio, fim: campos.get('fim') || null },
      ...(senha && { senha }),
      procedimentos: codigos.map((codigoTuss, index) =>
        ({ codigoTuss, quantidadeAutorizada: Number(campos.getAll('sessoes')[index]) }))
    };
    if (await gravar(entrada, async dados => {
      try { return await criarCadastro('/autorizacoes', dados); }
      catch (falha) {
        const campo = { TISS_GUIA_DUPLICADA: 'guia', TISS_DATA_FUTURA: 'data',
          TISS_SOLICITANTE_NAO_ENCONTRADO: 'solicitante', TISS_CBO_EXCECAO_INCOMPATIVEL: 'motivoCbo', TISS_AUTORIZACAO_PROCEDIMENTO_INVALIDO: 'procedimento-0' }[codigoErro(falha)];
        if (campo) validacao.definirCampos({ [campo]: erroTiss(falha, 'Confira este campo.') });
        throw falha;
      }
    })) salvar();
  }
  return <form {...validacao.formProps} onSubmit={enviar} className="tiss-editar-contrato">
    <h3>Registrar autorização da operadora</h3>
    <fieldset className="tiss-grade-form border-0 m-0 p-0" disabled={ocupado}>
      <label className="tiss-campo">Início da autorização<input type="date" value={inicio} required
        onChange={evento => { setInicio(evento.target.value); setCodigo(''); }} {...validacao.campo('inicio')} />
        <ErroCampo validacao={validacao} campo="inicio" /></label>
      <label className="tiss-campo">Fim da autorização<input type="date" name="fim" min={inicio} {...validacao.campo('fim')} />
        <ErroCampo validacao={validacao} campo="fim" /></label>
      <label className="tiss-campo">Cobertura<select value={codigo} onChange={evento => setCodigo(evento.target.value)} required
        {...validacao.campo('cobertura')}>
        <option value="">{plano.carregando ? 'Carregando…' : 'Selecione'}</option>
        {plano.dados?.coberturas.map(item => <option key={item.codigo} value={item.codigo}>{[item.convenioNome || item.operadora, item.plano, item.nomeContrato, item.finalCarteira && '•••• ' + item.finalCarteira].filter(Boolean).join(' — ')}</option>)}
      </select><ErroCampo validacao={validacao} campo="cobertura" /></label>
      <label className="tiss-campo">Tipo de solicitante<select value={tipoSolicitante}
        onChange={evento => { setTipoSolicitante(evento.target.value); validacao.limparCampo('solicitante'); }}>
        <option value="interno">Interno da clínica</option><option value="externo">Externo</option>
      </select></label>
      {tipoSolicitante === 'interno' ? <label className="tiss-campo">Profissional solicitante<select name="solicitante" required {...validacao.campo('solicitante')}>
        <option value="">{equipe.carregando ? 'Carregando…' : 'Selecione'}</option>
        {equipeSolicitante.map(item => <option key={item._id} value={item._id}>{item.name}</option>)}
      </select><ErroCampo validacao={validacao} campo="solicitante" /></label> : <>
        <SolicitanteExternoTiss data={inicio} selecionado={externo} selecionar={selecionarExterno} validacao={validacao} />
        {externo && <div className="tiss-grade-form tiss-campo-largo" key={externo.id}>
          <label className="tiss-check-linha"><input type="checkbox" checked={contratadoProprio}
            onChange={evento => setContratadoProprio(evento.target.checked)} /> Contratado solicitante é o mesmo prestador do contrato</label>
          {!contratadoProprio && <>
            <label className="tiss-campo">Nome do contratado solicitante<input name="nomeContratado" maxLength={70} /></label>
            {!codigoNaoInformado && <label className="tiss-campo">Código do contratado solicitante na operadora
              <input name="codigoContratado" maxLength={14} /></label>}
            <label className="tiss-check-linha"><input type="checkbox" checked={codigoNaoInformado}
              onChange={evento => setCodigoNaoInformado(evento.target.checked)} /> Código do contratado não informado pelo solicitante</label>
          </>}
          {!externo.cbo && <label className="tiss-campo">Justificativa se não foi possível obter o CBO do solicitante
            <input name="motivoCbo" maxLength={240} {...validacao.campo('motivoCbo')} />
            <ErroCampo validacao={validacao} campo="motivoCbo" /></label>}
        </div>}
      </>}
      <label className="tiss-campo">Número da guia da operadora<input name="guia" maxLength={20} required {...validacao.campo('guia')} />
        <ErroCampo validacao={validacao} campo="guia" /></label>
      <label className="tiss-campo">Data da autorização<input name="data" type="date" required max={diaTiss()} defaultValue={diaTiss()}
        {...validacao.campo('data')} /><ErroCampo validacao={validacao} campo="data" /></label>
      <label className="tiss-campo">Senha da autorização (quando informada)<input name="senha" maxLength={20} type="password" autoComplete="off" /></label>
    </fieldset>
    {cobertura && <fieldset key={cobertura.codigo} className="tiss-regras" disabled={ocupado}>
      <legend>Procedimentos e sessões autorizadas</legend>
      {Array.from({ length: quantidadeLinhas }, (_, indice) => <div className="tiss-grade-form mb-2" key={indice}>
        <label className="tiss-campo">Procedimento {indice + 1}<select name="tuss" required defaultValue=""
          {...validacao.campo('procedimento-' + indice)}>
          <option value="">Selecione</option>
          {cobertura.procedimentos.map(item => <option key={item.codigoTuss} value={item.codigoTuss}>{item.codigoTuss} · {item.termo}</option>)}
        </select><ErroCampo validacao={validacao} campo={'procedimento-' + indice} /></label>
        <label className="tiss-campo">Sessões<input name="sessoes" type="number" min={1} max={1000} defaultValue={1} required
          {...validacao.campo('sessoes-' + indice)} /><ErroCampo validacao={validacao} campo={'sessoes-' + indice} /></label>
      </div>)}
      {quantidadeLinhas < cobertura.procedimentos.length && <button type="button" className="tiss-acao" onClick={() => setQuantidadeLinhas(valor => valor + 1)}>Adicionar procedimento</button>}
      {quantidadeLinhas > 1 && <button type="button" className="tiss-acao ms-2" onClick={() => setQuantidadeLinhas(valor => valor - 1)}>Remover último</button>}
    </fieldset>}
    {plano.dados?.pendencias?.map(item => <Aviso key={item}>{item}</Aviso>)}
    {!plano.dados?.pendencias?.length && plano.dados?.coberturas.length === 0 && <Aviso>Cadastre uma cobertura vigente para esta data.</Aviso>}
    <div className="tiss-form-acoes">
      <button type="button" className="tiss-acao" onClick={cancelar} disabled={ocupado}>Cancelar</button>
      <div className="tiss-acao-final">
        <ErroAcao mensagem={erro || validacao.resumo || ((plano.erro || equipe.erro) &&
          erroTiss(plano.erro ?? equipe.erro, 'Não foi possível consultar coberturas e profissionais.'))} />
        <button className="tiss-acao tiss-primaria" disabled={ocupado || plano.carregando || equipe.carregando}>
          {ocupado ? 'Salvando…' : 'Salvar autorização'}
        </button>
      </div>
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
  const contratos = useConsultaTiss(carregarContratos, podeConfigurar);
  const convenios = useConsultaTiss(consultarConveniosClinica, podeConfigurar);
  const vinculos = useConsultaTiss(consultarVinculos, podeConfigurar);
  const contratosAtuais = new Map(versoesAtuais(contratos.dados ?? []).map(item => [item.codigo, item]));
  const contratosPublicados = new Map(versoesAtuais((contratos.dados ?? []).filter(item => !item.rascunho)).map(item => [item.codigo, item]));
  const nomeDoConvenio = new Map((convenios.dados ?? []).map(item => [item._id, item.nome]));
  const nomeDaOperadora = new Map((vinculos.dados ?? []).map(item => [item.operadoraId, item.convenioNome || item.operadoraNome]));
  const ultimaCobertura = [...versoesAtuais(coberturas.dados ?? []), ...(coberturas.dados ?? []).filter(item => !item.codigo)];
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
        <ul className="tiss-lista-registros">{ultimaCobertura.map(item => <li key={item.id}>
          <div><strong>{[nomeDoConvenio.get(item.convenioId) || nomeDaOperadora.get(contratosPublicados.get(item.codigoContrato)?.operadoraId),
            item.plano, contratosPublicados.get(item.codigoContrato)?.nome].filter(Boolean).join(' — ') || 'Cobertura cadastrada'}</strong>
            <small>{item.versao ? 'Revisão ' + item.versao : 'Cadastro legado'} · {item.ativo ? 'Ativa' : 'Inativa'} · {dataBR(item.vigenciaDeclarada.inicio)}</small>
            {!item.codigoContrato && <small>Contrato será conferido na data do atendimento.</small>}
            {carteiraVisivel === item.id ? <CarteiraBeneficiario pacienteId={paciente._id} cobertura={item} />
              : <small>Carteirinha {item.finalCarteira ? `•••• ${item.finalCarteira}` : 'protegida'} · Validade {dataBR(item.validadeCarteira)}</small>}
          </div>
          {!edicao && item.codigo && <div className="tiss-registro-acoes">
            <button className="tiss-link" type="button" onClick={() => setCarteiraVisivel(carteiraVisivel === item.id ? null : item.id)}>
              {carteiraVisivel === item.id ? 'Ocultar carteirinha' : 'Ver carteirinha'}
            </button>
            <button className="tiss-link" type="button" onClick={() => { setCarteiraVisivel(null); setEdicao({ tipo: 'cobertura', item }); }}>Revisar cobertura</button>
          </div>}
        </li>)}</ul>
        {edicao?.tipo === 'cobertura' && <>
          {convenios.carregando && <Estado titulo="Consultando convênios da clínica" carregando />}
          {convenios.erro && <Aviso tom="erro">Não foi possível consultar os convênios.
            <button type="button" className="tiss-link" onClick={convenios.recarregar}>Tentar novamente</button></Aviso>}
          {!convenios.carregando && <CoberturaForm pacienteId={paciente._id} cobertura={edicao.item}
            convenios={convenios.dados ?? []} contratoAtual={contratosAtuais.get(edicao.item?.codigoContrato)}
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
          <div><strong>Guia {item.numeroGuia}</strong><small>{item.solicitanteNome ? item.solicitanteNome + ' · ' : ''}{item.contagem.disponiveis} sessões disponíveis · {item.vigenteNaData ? 'Vigente' : 'Fora da vigência'}</small></div>
          {!edicao && <button className="tiss-link" type="button" onClick={() => setEdicao({ tipo: 'revisar-autorizacao', item })}>Ver detalhes</button>}
        </li>)}</ul>
        {edicao?.tipo === 'revisar-autorizacao' && <>
          <RevisarAutorizacaoTiss id={edicao.item.id} concluir={() => { autorizacoes.recarregar(); setMensagem('Autorização revisada.'); }} />
          <button type="button" className="tiss-link mt-2" onClick={() => setEdicao(null)}>Fechar detalhes</button>
        </>}
        {edicao?.tipo === 'autorizacao' && <AutorizacaoForm pacienteId={paciente._id} cancelar={() => setEdicao(null)}
          salvar={() => concluir(autorizacoes, 'Autorização registrada.')} />}
      </section>}
    </div>
  </Drawer>;
}
