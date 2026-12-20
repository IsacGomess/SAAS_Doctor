import { useCallback, useState } from 'react';
import { Estado, Aviso } from './PainelTiss';
import { consultarClinicaCadastro, consultarVinculos, criarCadastro, listarTodas, revisarContrato } from './tissApi';
import { diaTiss, useGravacaoTiss } from './operacaoTiss';
import { codigoErro, erroTiss, grausParticipacao } from './selecaoTiss';
import { useConsultaTiss } from './useConsultaTiss';
import { useErrosFormulario } from './useErrosFormulario';
import { ErroAcao, ErroCampo } from './ErrosFormulario';
import BuscaProcedimentoTuss from './BuscaProcedimentoTuss';
import { CamposModeloFaturamento } from './ConferenciaTiss';
import { CredenciamentosContratoTiss } from './CredenciamentosContratoTiss';

const faturadora = '/entidades-faturadoras';
const unidade = '/unidades-executantes';
const regras = [
  ['agruparPorCompetencia', 'Separar competências'], ['separarSeriados', 'Separar seriados'],
  ['exigirSeriadoCompleto', 'Exigir série completa'], ['guiaUnicaPorAutorizacao', 'Uma guia por autorização'],
  ['exigirComprovacao', 'Exigir comprovação'], ['permitirValorZero', 'Permitir tarifa zero'],
  ['exigirAssinaturaDigital', 'Exigir assinatura digital']
];

function centavos(texto) {
  const resultado = /^(\d{1,8})(?:[.,](\d{1,2}))?$/.exec(texto.trim());
  if (!resultado) return null;
  const [, reais, fracao = ''] = resultado;
  return Number(reais) * 100 + Number(fracao.padEnd(2, '0'));
}

function Acoes({ cancelar, ocupado, indisponivel, rotulo, erro, rascunho }) {
  return <div className="tiss-acao-final mt-3">
    <ErroAcao mensagem={erro} />
    <div className="tiss-registro-acoes">
      <button type="button" className="tiss-acao" onClick={cancelar} disabled={ocupado}>Cancelar</button>
      <button type="submit" className="tiss-acao tiss-primaria" disabled={ocupado || indisponivel}>
        {ocupado ? 'Gravando…' : rotulo}
      </button>
      {rascunho && <button type="submit" name="destino" value="rascunho" formNoValidate
        className="tiss-acao" disabled={ocupado || indisponivel}>Salvar rascunho</button>}
    </div>
  </div>;
}

export function FormularioPrestador({ caminho, clinica, cancelar, salvo }) {
  const entidade = caminho === faturadora;
  const [tipo, setTipo] = useState('cnpj');
  const dadosClinica = useConsultaTiss(consultarClinicaCadastro, !clinica);
  const cadastro = clinica ?? dadosClinica.dados;
  const { gravar, ocupado, erro } = useGravacaoTiss();
  const validacao = useErrosFormulario();

  async function publicar(evento) {
    evento.preventDefault();
    validacao.limpar();
    const campos = new FormData(evento.currentTarget);
    const dados = { nome: campos.get('nome') };
    if (entidade) dados.documento = { tipo, numero: campos.get('numero') };
    else dados.cnes = campos.get('cnes');
    if (await gravar(dados, entrada => criarCadastro(caminho, entrada))) salvo();
  }

  return <form {...validacao.formProps} onSubmit={publicar} className="tiss-editar-contrato" aria-busy={ocupado}>
    <h3>{entidade ? 'Nova entidade faturadora' : 'Nova unidade executante'}</h3>
    {dadosClinica.carregando ? <Estado titulo="Consultando dados da clínica" carregando /> : <fieldset disabled={ocupado} className="tiss-grade-form border-0 p-0">
      <label className="tiss-campo">{entidade ? 'Nome ou razão social' : 'Nome da unidade'}
        <input name="nome" maxLength={150} defaultValue={cadastro?.name} required {...validacao.campo('nome')} />
        <ErroCampo validacao={validacao} campo="nome" />
      </label>
      {entidade ? <>
        <label className="tiss-campo">Tipo de documento<select value={tipo} onChange={e => setTipo(e.target.value)}>
          <option value="cnpj">CNPJ</option><option value="cpf">CPF</option>
        </select></label>
        <label className="tiss-campo">{tipo.toUpperCase()}<input key={tipo} name="numero" required
          pattern={tipo === 'cpf' ? '[0-9]{11}' : '[A-Za-z0-9]{12}[0-9]{2}'}
          maxLength={tipo === 'cpf' ? 11 : 14} defaultValue={tipo === 'cnpj' ? cadastro?.cnpj?.replace(/[^0-9A-Za-z]/g, '') : ''}
          {...validacao.campo('numero', 'Informe o documento sem pontuação.')} />
          <ErroCampo validacao={validacao} campo="numero" />
        </label>
      </> : <label className="tiss-campo">CNES<input name="cnes" pattern="[0-9]{7}" maxLength={7} inputMode="numeric" required
        {...validacao.campo('cnes', 'Informe os sete dígitos do CNES.')} />
        <ErroCampo validacao={validacao} campo="cnes" />
      </label>}
    </fieldset>}
    <Acoes cancelar={cancelar} ocupado={ocupado} indisponivel={dadosClinica.carregando}
      erro={validacao.resumo || erro} rotulo={entidade ? 'Salvar faturadora' : 'Salvar unidade'} />
  </form>;
}

function TarifasContrato({ tarifas, alterar, data, regra, ocupado, validacao, versao, permitirZero }) {
  const [procedimento, setProcedimento] = useState(null);
  const [valor, setValor] = useState('');
  const [mensagem, setMensagem] = useState(null);

  function adicionar() {
    const montante = centavos(valor);
    if (!procedimento) return setMensagem({ campo: 'procedimento', texto: 'Selecione um procedimento nos resultados TUSS.' });
    if (tarifas.some(item => item.codigoTuss === procedimento.codigo)) {
      return setMensagem({ campo: 'procedimento', texto: 'O procedimento já tem uma tarifa. Edite o valor na lista.' });
    }
    if (procedimento.inicioVigencia > data || (procedimento.fimVigencia && procedimento.fimVigencia < data)) {
      return setMensagem({ campo: 'procedimento', texto: 'Selecione um procedimento vigente na data do contrato.' });
    }
    if (montante === null || (montante === 0 && !permitirZero)) {
      return setMensagem({ campo: 'valor', texto: 'Informe um valor válido. Para usar zero, habilite a regra correspondente.' });
    }
    alterar([...tarifas, { codigoTuss: procedimento.codigo, termo: procedimento.termo, versao: procedimento.versao, valor, exigeAutorizacao: false }]);
    setValor('');
    setProcedimento(null);
    setMensagem(null);
  }

  function editar(codigo, entrada) {
    alterar(tarifas.map(item => item.codigoTuss === codigo ? { ...item, ...entrada } : item));
  }

  return <fieldset className="tiss-regras" disabled={ocupado}>
    <legend>Tarifas contratuais</legend>
    {versao && <p className="tiss-muted mb-2">Edição TUSS {versao}</p>}
    <div className="tiss-grade-form">
      <BuscaProcedimentoTuss data={data} versao={versao} selecionado={procedimento}
        aoSelecionar={item => { setProcedimento(item); setMensagem(null); }}
        erro={mensagem?.campo === 'procedimento' ? mensagem.texto : undefined} desabilitado={ocupado} />
      <label className="tiss-campo">Valor por sessão (R$)
        <input value={valor} inputMode="decimal" maxLength={11} onChange={e => { setValor(e.target.value); setMensagem(null); }}
          {...validacao.campo('valor-tarifa')} aria-invalid={mensagem?.campo === 'valor' || undefined}
          aria-describedby={mensagem?.campo === 'valor' ? validacao.idErro('valor-tarifa') : undefined} />
        {mensagem?.campo === 'valor' && <small id={validacao.idErro('valor-tarifa')} className="tiss-erro-campo">{mensagem.texto}</small>}
      </label>
    </div>
    <div className="tiss-acao-final mt-2">
      <ErroAcao mensagem={mensagem?.texto ?? validacao.campos.tarifas} />
      <button className="tiss-acao" type="button" onClick={adicionar}>Adicionar tarifa</button>
    </div>
    {!!tarifas.length && <ul className="tiss-lista-registros mt-3">
      {tarifas.map(item => <li key={item.codigoTuss} className="tiss-tarifa-linha">
        <div><strong>{item.termo || 'Procedimento TUSS'}</strong><small>{item.codigoTuss}</small></div>
        <label className="tiss-campo">Tarifa do código {item.codigoTuss}
          <input inputMode="decimal" maxLength={11} value={item.valor}
            onChange={e => editar(item.codigoTuss, { valor: e.target.value })}
            {...validacao.campo('tarifa-' + item.codigoTuss)} />
          <ErroCampo validacao={validacao} campo={'tarifa-' + item.codigoTuss} />
        </label>
        {regra === 'por_procedimento' && <label className="tiss-check-linha"><input type="checkbox" checked={item.exigeAutorizacao}
          onChange={e => editar(item.codigoTuss, { exigeAutorizacao: e.target.checked })} /> Exige autorização</label>}
        <details className="tiss-campo-largo">
          <summary>Regras específicas do procedimento</summary>
          <label className="tiss-campo mt-2">Identificação do executante na guia
            <select value={item.honorarios ?? ''} onChange={e => editar(item.codigoTuss, { honorarios: e.target.value })}>
              <option value="">Sem discriminação do profissional</option>
              <option value="identificacao">Identificar executante por exigência contratual, sem honorários</option>
              <option value="individual">Honorários de profissional individual</option>
              <option value="equipe">Honorários de procedimento realizado por equipe</option>
            </select>
          </label>
          {item.honorarios && <label className="tiss-campo">Grau padrão do procedimento
            <select value={item.grauPart ?? ''} onChange={e => editar(item.codigoTuss, { grauPart: e.target.value })}>
              <option value="">Sem padrão</option>
              {grausParticipacao.map(([codigo, nome]) => <option key={codigo} value={codigo}>{nome}</option>)}
            </select>
            <small>Use somente o grau previsto no contrato. A exceção do profissional neste procedimento prevalece.</small>
          </label>}
          <small className="d-block tiss-muted">{item.honorarios
            ? 'O XML usará o executante confirmado na agenda. Confira o credenciamento e, para honorários, o grau de participação por procedimento.'
            : 'Sem equipeSadt automática. Use esta opção quando não houver honorários ou exigência de identificação individual.'}</small>
          <label className="tiss-check-linha"><input type="checkbox" checked={item.exigeIndicacaoClinica ?? false}
            onChange={e => editar(item.codigoTuss, { exigeIndicacaoClinica: e.target.checked })} /> Exige indicação clínica pela regra do procedimento</label>
          <label className="tiss-check-linha"><input type="checkbox" checked={item.exigeDadosCirurgicos ?? false}
            onChange={e => editar(item.codigoTuss, { exigeDadosCirurgicos: e.target.checked })} /> Exige via de acesso e técnica cirúrgica</label>
        </details>
        <button type="button" className="tiss-link" onClick={() => alterar(tarifas.filter(tarifa => tarifa.codigoTuss !== item.codigoTuss))}>
          Remover tarifa <span className="visually-hidden">{item.codigoTuss}</span>
        </button>
      </li>)}
    </ul>}
  </fieldset>;
}

export function FormularioContrato({ contrato, operadoraInicial, cancelar, salvo }) {
  const carregar = useCallback(async signal => {
    const [vinculos, faturadoras, unidades] = await Promise.all([
      consultarVinculos(signal), listarTodas(faturadora, {}, signal), listarTodas(unidade, {}, signal)
    ]);
    const ativos = vinculos.filter(item => item.convenioAtivo && item.operadoraAtiva);
    const operadoras = [...new Map(ativos.map(item => [item.operadoraId, item])).values()];
    return { operadoras, faturadoras, unidades };
  }, []);
  const consulta = useConsultaTiss(carregar);
  const [regra, setRegra] = useState(contrato?.regras?.autorizacao ?? 'sempre');
  const [inicio, setInicio] = useState(contrato?.vigenciaDeclarada.inicio ?? diaTiss());
  const [permitirZero, setPermitirZero] = useState(contrato?.regras?.permitirValorZero === true);
  const [modelo, setModelo] = useState(contrato?.regras?.modeloFaturamento ?? {});
  const [credenciamentos, setCredenciamentos] = useState(contrato?.regras?.credenciamentosExecutantes ?? []);
  const [tarifas, setTarifas] = useState(() => (contrato?.tarifas ?? []).map(item => ({
    codigoTuss: item.codigoTuss, termo: item.termo, versao: contrato.catalogoTussVersao,
    valor: (item.valorCentavos / 100).toFixed(2).replace('.', ','), exigeAutorizacao: item.exigeAutorizacao === true,
    honorarios: item.honorarios, grauPart: item.grauPart, exigeIndicacaoClinica: item.exigeIndicacaoClinica, exigeDadosCirurgicos: item.exigeDadosCirurgicos
  })));
  const validacao = useErrosFormulario();
  const { gravar, ocupado, erro } = useGravacaoTiss();
  const versao = tarifas[0]?.versao;

  async function publicar(evento) {
    evento.preventDefault();
    const campos = new FormData(evento.currentTarget);
    const rascunho = evento.nativeEvent.submitter?.value === 'rascunho';
    const nome = campos.get('nome')?.trim();
    const operadoraId = contrato?.operadoraId || campos.get('operadora');
    const fim = campos.get('fim') || null;
    const invalidos = {};
    if (!nome) invalidos.nome = 'Informe o nome pelo qual a clínica identifica o contrato.';
    if (!operadoraId) invalidos.operadora = 'Selecione uma operadora vinculada à clínica.';
    if (!inicio) invalidos.inicio = 'Informe o início da vigência.';
    if (fim && fim <= inicio) invalidos.fim = 'O fim deve ser posterior ao início da vigência.';
    if (!rascunho && !tarifas.length) invalidos.tarifas = 'Adicione pelo menos uma tarifa ou salve como rascunho.';
    const registros = credenciamentos.map(item => Object.fromEntries(Object.entries(item).flatMap(([campo, valor]) =>
      valor?.trim() ? [[campo, valor.trim()]] : [])));
    const chaves = new Set(registros.map(item => [item.profissionalId, item.codigoTuss].join(':')));
    if (chaves.size !== registros.length || registros.some(item => !item.profissionalId || (!item.codigoPrestador && !item.grauPart) ||
      (item.codigoTuss && !tarifas.some(tarifa => tarifa.codigoTuss === item.codigoTuss)))) {
      invalidos.credenciamentos = 'Informe o profissional e o código ou grau documentado. Use uma entrada por profissional e procedimento com tarifa.';
    }
    const precos = tarifas.map(item => {
      const valorCentavos = centavos(item.valor);
      if (valorCentavos === null || (valorCentavos === 0 && !permitirZero)) {
        invalidos['tarifa-' + item.codigoTuss] = 'Informe um valor válido para este procedimento.';
      }
      return { codigoTuss: item.codigoTuss, valorCentavos,
        ...(regra === 'por_procedimento' && { exigeAutorizacao: item.exigeAutorizacao }),
        honorarios: item.honorarios || null, grauPart: item.honorarios && item.grauPart || null,
        exigeIndicacaoClinica: item.exigeIndicacaoClinica === true,
        exigeDadosCirurgicos: item.exigeDadosCirurgicos === true };
    });
    validacao.definirCampos(invalidos);
    if (Object.keys(invalidos).length) return;

    const codigoPrestador = campos.get('codigoPrestador')?.trim();
    const entrada = {
      nome, rascunho, operadoraId, vigencia: { inicio, fim }, ativo: campos.has('ativo'),
      ...(campos.get('faturadora') && { entidadeFaturadoraId: campos.get('faturadora') }),
      ...(campos.get('unidade') && { unidadeExecutanteId: campos.get('unidade') }),
      ...(codigoPrestador && { codigoPrestador }),
      comunicacao: campos.get('comunicacao'), formatoRemessa: campos.get('formato'), limiteGuias: Number(campos.get('limite')),
      regras: {
        autorizacao: regra, ...Object.fromEntries(regras.map(([chave]) => [chave, campos.has(chave)])),
        modeloFaturamento: Object.fromEntries(Object.entries(modelo).filter(([, valor]) => valor !== '')),
        credenciamentosExecutantes: registros,
        ...(campos.get('prazoEnvioDias') && { prazoEnvioDias: Number(campos.get('prazoEnvioDias')) }),
        ...(campos.get('limiteArquivoBytes') && { limiteArquivoBytes: Number(campos.get('limiteArquivoBytes')) })
      },
      ...(versao && { catalogoTussVersao: versao }),
      tarifas: precos,
      ...(contrato && { expectedRevision: contrato.versao })
    };
    const resultado = await gravar(entrada, async dados => {
      try {
        return await (contrato ? revisarContrato(contrato.codigo, dados) : criarCadastro('/contratos', dados));
      } catch (falha) {
        const codigo = codigoErro(falha);
        const mensagem = erroTiss(falha, 'Confira os dados do contrato.');
        if (codigo === 'TISS_VIGENCIA_FATURADA') validacao.definirCampos({ inicio: mensagem });
        if (codigo?.startsWith('TISS_TARIFA')) validacao.definirCampos({ tarifas: mensagem });
        throw falha;
      }
    });
    if (resultado) salvo(resultado);
  }

  const dados = consulta.dados;
  return <form {...validacao.formProps} onSubmit={publicar} className="tiss-editar-contrato" aria-busy={ocupado}>
    <h3>{contrato ? 'Nova revisão contratual' : 'Novo contrato TISS'}</h3>
    {consulta.carregando && <Estado titulo="Consultando referências do contrato" carregando />}
    {consulta.erro && <Estado titulo="Referências indisponíveis" acao={<button type="button" className="tiss-acao" onClick={consulta.recarregar}>Tentar novamente</button>}>
      {erroTiss(consulta.erro, 'Não foi possível consultar as configurações.')}
    </Estado>}
    {dados && <>
      {!contrato && !dados.operadoras.length && <Aviso>Vincule uma operadora ANS na seção Convênios.</Aviso>}
      {(!dados.faturadoras.length || !dados.unidades.length) && <Aviso>Complete os dados da clínica antes de publicar o contrato.</Aviso>}
      <fieldset disabled={ocupado} className="tiss-grade-form border-0 p-0">
        <label className="tiss-campo">Nome do contrato<input name="nome" required maxLength={150}
          defaultValue={contrato?.nome ?? ''} placeholder="Ex. Fisioterapia ambulatorial" {...validacao.campo('nome')} />
          <ErroCampo validacao={validacao} campo="nome" />
        </label>
        <label className="tiss-campo">Operadora contratada<select name="operadora" required disabled={Boolean(contrato)}
          defaultValue={contrato?.operadoraId ?? operadoraInicial ?? ''} {...validacao.campo('operadora')}>
          <option value="">Selecione</option>
          {contrato && !dados.operadoras.some(item => item.operadoraId === contrato.operadoraId) &&
            <option value={contrato.operadoraId}>Operadora da revisão existente</option>}
          {dados.operadoras.map(item => <option key={item.operadoraId} value={item.operadoraId}>
            {item.operadoraNome} · ANS {item.registroAns}
          </option>)}
        </select><ErroCampo validacao={validacao} campo="operadora" /></label>
        {[['faturadora', 'Entidade faturadora', dados.faturadoras, contrato?.entidadeFaturadoraId],
          ['unidade', 'Unidade executante', dados.unidades, contrato?.unidadeExecutanteId]].map(([nomeCampo, rotulo, opcoes, inicial]) =>
          <label className="tiss-campo" key={nomeCampo}>{rotulo}
            <select name={nomeCampo} required defaultValue={inicial ?? (opcoes.length === 1 ? opcoes[0].id : '')} {...validacao.campo(nomeCampo)}>
              <option value="">Selecione</option>{opcoes.map(item => <option key={item.id} value={item.id}>{item.nome}</option>)}
            </select><ErroCampo validacao={validacao} campo={nomeCampo} />
          </label>)}
        <label className="tiss-campo">Código do prestador na operadora<input name="codigoPrestador" required maxLength={14}
          defaultValue={contrato?.codigoPrestador} {...validacao.campo('codigoPrestador')} />
          <small>Código do prestador contratado. A identificação individual é configurada nos credenciamentos.</small>
          <ErroCampo validacao={validacao} campo="codigoPrestador" />
        </label>
        <label className="tiss-campo">Início da vigência<input type="date" required value={inicio} onChange={e => setInicio(e.target.value)}
          {...validacao.campo('inicio')} /><ErroCampo validacao={validacao} campo="inicio" /></label>
        <label className="tiss-campo">Fim da vigência<input name="fim" type="date" min={inicio} defaultValue={contrato?.vigenciaDeclarada.fim ?? ''}
          {...validacao.campo('fim')} /><ErroCampo validacao={validacao} campo="fim" /></label>
        <label className="tiss-campo">Regra de autorização<select value={regra} onChange={e => setRegra(e.target.value)}>
          <option value="sempre">Sempre</option><option value="por_procedimento">Por procedimento</option><option value="nunca">Dispensada</option>
        </select></label>
        <label className="tiss-check-linha"><input name="ativo" type="checkbox" defaultChecked={contrato?.ativo ?? true} /> Contrato ativo ao publicar</label>
      </fieldset>
      <TarifasContrato tarifas={tarifas} alterar={setTarifas} data={inicio} regra={regra} ocupado={ocupado}
        validacao={validacao} versao={versao} permitirZero={permitirZero} />
      <details className="tiss-regras" onInvalidCapture={evento => { evento.currentTarget.open = true; }}>
        <summary>Emissão e regras adicionais</summary>
        <fieldset disabled={ocupado} className="tiss-grade-form border-0 p-0 mt-2">
          <label className="tiss-campo">Versão de comunicação<input name="comunicacao" required pattern="[0-9]{2}[.][0-9]{2}[.][0-9]{2}"
            defaultValue={contrato?.comunicacao ?? '04.03.00'} {...validacao.campo('comunicacao')} />
            <ErroCampo validacao={validacao} campo="comunicacao" /></label>
          <label className="tiss-campo">Formato da remessa<select name="formato" defaultValue={contrato?.formatoRemessa ?? 'xml'}>
            <option value="xml">XML</option><option value="zip">ZIP</option>
          </select></label>
          {[
            ['limite', 'Limite de guias', contrato?.limiteGuias ?? 50, 100],
            ['prazoEnvioDias', 'Prazo de envio em dias', contrato?.regras?.prazoEnvioDias],
            ['limiteArquivoBytes', 'Limite de bytes por arquivo', contrato?.regras?.limiteArquivoBytes]
          ].map(([chave, rotulo, valor, max]) => <label className="tiss-campo" key={chave}>{rotulo}
            <input name={chave} type="number" min={1} max={max} required={chave === 'limite'} defaultValue={valor ?? ''}
              {...validacao.campo(chave)} /><ErroCampo validacao={validacao} campo={chave} />
            {chave === 'limiteArquivoBytes' && <small>Somente se a operadora limitar o tamanho da remessa. 1 KiB = 1.024 bytes. Em branco, vale o teto do sistema de 4 MiB.</small>}
          </label>)}
          {regras.map(([chave, rotulo]) => <label className="tiss-check-linha" key={chave}>
            {chave === 'permitirValorZero' ? <input type="checkbox" name={chave} checked={permitirZero} onChange={e => setPermitirZero(e.target.checked)} />
              : <input type="checkbox" name={chave} defaultChecked={contrato?.regras?.[chave] === true} />} {rotulo}
          </label>)}
        </fieldset>
      </details>
      <details className="tiss-regras">
        <summary>Modelo de faturamento deste contrato</summary>
        <p className="small tiss-muted mt-2">Os valores definidos prevalecem sobre os modelos do convênio e da clínica durante a vigência desta revisão.</p>
        <fieldset className="border-0 p-0" disabled={ocupado}>
          <p className="small tiss-muted">Defina o prestador solicitante apenas se o contrato estabelecer a regra para pedidos internos sem prestador registrado.</p>
          <CamposModeloFaturamento contrato dados={modelo} vazio="Herdar do convênio ou da clínica"
            mudar={(campo, valor) => setModelo(atual => ({ ...atual, [campo]: valor }))} />
        </fieldset>
      </details>
      <CredenciamentosContratoTiss itens={credenciamentos} mudar={setCredenciamentos} tarifas={tarifas}
        validacao={validacao} ocupado={ocupado} />
    </>}
    <Acoes cancelar={cancelar} ocupado={ocupado} indisponivel={!dados} rascunho
      erro={erro || validacao.resumo} rotulo={contrato ? 'Publicar revisão' : 'Salvar contrato'} />
  </form>;
}
