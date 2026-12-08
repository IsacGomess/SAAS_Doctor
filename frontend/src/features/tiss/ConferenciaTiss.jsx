import { useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { comprovarSessao } from './tissApi';
import { dataBR, descreverPendencia, erroTiss } from './selecaoTiss';
import { Aviso, Drawer, Icone } from './PainelTiss';
import { ErroAcao } from './ErrosFormulario';
import { RevisarAutorizacaoTiss } from './RevisarAutorizacaoTiss';
import { BuscaCboTiss } from './BuscaCboTiss';

const simNao = [['S', 'Sim'], ['N', 'Não']];
const booleano = [['true', 'Sim'], ['false', 'Não']];
const campos = [
  ['atendimentoRN', 'Atendimento a recém-nascido', { opcoes: simNao }],
  ['solicitanteDoContrato', 'Solicitante do próprio contrato', { opcoes: booleano, booleano: true }],
  ['dataSolicitacao', 'Data da solicitação', { type: 'date' }],
  ['caraterAtendimento', 'Caráter do atendimento', { opcoes: [['1', 'Eletivo'], ['2', 'Urgência ou emergência']] }],
  ['tipoAtendimento', 'Tipo de atendimento', { opcoes: [
    ['01', 'Remoção'], ['02', 'Pequena cirurgia'], ['03', 'Outras terapias'], ['04', 'Consulta'],
    ['08', 'Quimioterapia'], ['09', 'Radioterapia'], ['10', 'Terapia renal substitutiva'],
    ['13', 'Pequeno atendimento'], ['23', 'Exame']
  ] }],
  ['indicacaoAcidente', 'Indicador de acidente', { opcoes: [['9', 'Sem acidente'], ['0', 'Trabalho'], ['1', 'Trânsito'], ['2', 'Outros']] }],
  ['regimeAtendimento', 'Regime do atendimento', { opcoes: [
    ['01', 'Ambulatorial'], ['02', 'Domiciliar'], ['03', 'Internação'], ['04', 'Pronto-socorro'], ['05', 'Telessaúde']
  ] }],
  ['seriado', 'Tratamento seriado', { opcoes: booleano, booleano: true }],
  ['indicacaoClinica', 'Indicação clínica conforme a solicitação', { maxLength: 500, textarea: true }]
];
const condicionais = {
  prestador: [['codigoPrestadorSolicitante', 'Código do prestador solicitante', { maxLength: 14 }],
    ['nomeContratadoSolicitante', 'Nome do prestador solicitante', { maxLength: 70 }]],
  consulta: [['tipoConsulta', 'Tipo de consulta', { opcoes: [
    ['1', 'Primeira consulta'], ['2', 'Retorno'], ['3', 'Pré-natal'], ['4', 'Por encaminhamento']
  ] }]],
  outros: [
    ['guiaPrincipal', 'Número da guia principal', { maxLength: 20 }],
    ['validadeSenha', 'Validade da senha', { type: 'date' }],
    ['indCobEspecial', 'Cobertura especial', { opcoes: [['01', 'Gestante'], ['02', 'Pré-operatório'], ['03', 'Pós-operatório']] }],
    ['codValidacao', 'Código de validação', { maxLength: 10 }],
    ['ausenciaCodValidacao', 'Motivo de ausência do código', { opcoes: [
      ['01', 'Beneficiário internado'], ['02', 'Urgência ou emergência'], ['03', 'Instabilidade do sistema'],
      ['04', 'Beneficiário não forneceu o token'], ['05', 'Coleta domiciliar'], ['06', 'Material enviado por terceiros'],
      ['07', 'Beneficiário sem celular']
    ] }],
    ['omitirNumeroGuiaOperadora', 'Omitir o número da guia da operadora', { opcoes: booleano, booleano: true }]
  ]
};
const camposLinha = [
  ['horaInicial', 'Hora inicial', { type: 'time', step: 1 }],
  ['horaFinal', 'Hora final', { type: 'time', step: 1 }],
  ['viaAcesso', 'Via de acesso', { opcoes: [['1', 'Única'], ['2', 'Mesma via'], ['3', 'Vias diferentes']] }],
  ['tecnicaUtilizada', 'Técnica', { opcoes: [['1', 'Convencional'], ['2', 'Vídeo'], ['3', 'Robótica']] }]
];
const graus = ['Cirurgião', 'Primeiro auxiliar', 'Segundo auxiliar', 'Terceiro auxiliar', 'Quarto auxiliar', 'Instrumentador',
  'Anestesista', 'Auxiliar de anestesista', 'Consultor', 'Perfusionista', 'Pediatra na sala de parto', 'Auxiliar SADT', 'Clínico', 'Intensivista'];
const rotulos = Object.fromEntries([...campos, ...Object.values(condicionais).flat(), ...camposLinha].map(([campo, nome]) => [campo, nome]));
const camposOrigem = { origem: 'Evolução clínica', contrato: 'Contrato', cobertura: 'Cobertura', solicitante: 'Solicitante',
  comprovacao: 'Comprovação', estabelecimento: 'Unidade executante', tarifa: 'Tarifa', sessoesIds: 'Sessões', xml: 'Validação XML' };

function campoComErro(problemas, nome) {
  return problemas.find(p => p.campo === nome);
}

Object.assign(rotulos, {
  cboSolicitante: 'CBO do solicitante',
  nomeSolicitante: 'Nome do profissional solicitante', conselhoSolicitante: 'Conselho do solicitante',
  registroSolicitante: 'Registro do solicitante', ufSolicitante: 'UF do solicitante'
});

export function Campo({ definicao, valor, mudar, problema }) {
  const [nome, rotulo, opcoesCampo] = definicao;
  const { opcoes, booleano: converter, textarea, ...atributos } = opcoesCampo;
  const id = useId();
  const comuns = {
    id, value: valor === undefined ? '' : String(valor), 'aria-invalid': problema ? true : undefined,
    'aria-describedby': problema ? id + '-erro' : undefined,
    onChange: evento => {
      const valor = evento.target.value;
      mudar(nome, converter && valor !== '' ? valor === 'true' : valor);
    }
  };
  return <div className={'tiss-campo' + (textarea ? ' tiss-campo-largo' : '')}>
    <label htmlFor={id}>{rotulo}</label>
    {opcoes ? <select {...comuns} required={atributos.required}>
      <option value="">Selecionar</option>
      {opcoes.map(([codigo, legenda]) => <option key={codigo} value={codigo}>{legenda}</option>)}
    </select> : textarea ? <textarea rows={2} {...comuns} {...atributos} />
      : <input autoComplete="off" {...comuns} {...atributos} />}
    {problema && <small id={id + '-erro'} className="tiss-entrada-erro">{descreverPendencia(problema.code)}</small>}
  </div>;
}

function CamposGuia({ dados, mudar, problemas = [], compartilhados = false }) {
  const renderizar = definicao => <Campo key={definicao[0]} definicao={definicao} valor={dados[definicao[0]]}
    mudar={mudar} problema={campoComErro(problemas, definicao[0])} />;
  return <>
    <div className="tiss-grade-form">
      {campos.map(renderizar)}
      {compartilhados && renderizar(['cboSolicitante', 'CBO do solicitante', { maxLength: 6, pattern: '[0-9]{6}', inputMode: 'numeric' }])}
      {dados.solicitanteDoContrato === false && condicionais.prestador.map(renderizar)}
      {dados.tipoAtendimento === '04' && condicionais.consulta.map(renderizar)}
    </div>
    <details className="tiss-detalhes-form" open={problemas.some(p => condicionais.outros.some(([chave]) => chave === p.campo)) || undefined}>
      <summary>Dados complementares da autorização</summary>
      <div className="tiss-grade-form">{condicionais.outros.map(renderizar)}</div>
    </details>
  </>;
}

function limpar(dados) {
  return Object.fromEntries(Object.entries(dados).flatMap(([campo, valor]) => {
    if (typeof valor !== 'string') return [[campo, valor]];
    const texto = valor.trim();
    return texto ? [[campo, campo.startsWith('hora') && texto.length === 5 ? texto + ':00' : texto]] : [];
  }));
}

function dadosDaGuia(dados) {
  const resultado = limpar(dados);
  if (resultado.solicitanteDoContrato !== false) {
    delete resultado.codigoPrestadorSolicitante;
    delete resultado.nomeContratadoSolicitante;
  }
  if (resultado.tipoAtendimento !== '04') delete resultado.tipoConsulta;
  return resultado;
}

export function Pendencias({ itens, sessoes = [] }) {
  if (!itens.length) return null;
  return <ul className="tiss-pendencias">
    {itens.map((item, indice) => {
      const sessao = sessoes.find(linha => linha.id === item.sessaoId);
      const rotulo = rotulos[item.campo] ?? camposOrigem[item.campo];
      return <li key={`${item.code}-${item.campo}-${item.sessaoId}-${indice}`}>
        {sessao && <span>{dataBR(sessao.dataRealizacao)} · TUSS {sessao.codigoTuss} · </span>}
        {rotulo && <strong>{rotulo} · </strong>}{descreverPendencia(item.code)}
      </li>;
    })}
  </ul>;
}

function Comprovante({ guia, sessao, salvar }) {
  const [referencia, setReferencia] = useState('');
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const tentativa = useRef(null);

  async function gravar(evento) {
    evento.preventDefault();
    const texto = referencia.trim();
    if (!texto || salvando) return;
    if (tentativa.current?.referencia !== texto) tentativa.current = { referencia: texto, requestId: crypto.randomUUID() };
    setSalvando(true);
    setErro('');
    try {
      await comprovarSessao(guia.id, sessao.id, tentativa.current);
      salvar(sessao.id);
    } catch (falha) {
      setErro(erroTiss(falha, 'Não foi possível registrar o comprovante.'));
    } finally {
      setSalvando(false);
    }
  }

  return <form className="tiss-comprovante" onSubmit={gravar}>
    <label className="tiss-campo">Referência do comprovante
      <input value={referencia} onChange={evento => setReferencia(evento.target.value)} required maxLength={100} />
    </label>
    <button className="tiss-acao" disabled={salvando}>{salvando ? 'Registrando…' : 'Registrar comprovante'}</button>
    {erro && <Aviso tom="erro">{erro}</Aviso>}
  </form>;
}

function CamposSessao({ sessao, valor, mudar, profissionais, exigeExecutante }) {
  const equipe = valor.equipe ?? [];
  const atualizarEquipe = (indice, campo, entrada) => mudar('equipe', equipe.map((membro, i) =>
    i === indice ? { ...membro, [campo]: entrada } : membro));
  return <details className="tiss-detalhes-form" open={exigeExecutante || undefined}>
    <summary>Complementos da sessão de {dataBR(sessao.dataRealizacao)} · TUSS {sessao.codigoTuss}</summary>
    {sessao.origem === 'assistencial' && <p className="tiss-muted">
      Horários da evolução{sessao.horaInicial && sessao.horaFinal ? ` · ${sessao.horaInicial} a ${sessao.horaFinal}` : ' · indisponíveis na origem'}
    </p>}
    <div className="tiss-grade-form">
      {camposLinha.filter(([campo]) => sessao.origem === 'manual' || !campo.startsWith('hora')).map(definicao =>
        <Campo key={definicao[0]} definicao={definicao} valor={valor[definicao[0]]} mudar={mudar} />)}
    </div>
    {equipe.map((membro, indice) => <fieldset key={indice} className="tiss-equipe">
      <legend>Profissional da equipe</legend>
      <div className="tiss-grade-form">
        <Campo definicao={['profissionalId', 'Profissional', { opcoes: profissionais, required: true }]}
          valor={membro.profissionalId} mudar={(campo, entrada) => atualizarEquipe(indice, campo, entrada)} />
        <Campo definicao={['codigoPrestador', 'Credenciamento', { maxLength: 14, required: true }]}
          valor={membro.codigoPrestador} mudar={(campo, entrada) => atualizarEquipe(indice, campo, entrada)} />
        <Campo definicao={['cbo', 'CBO da equipe (quando ausente no cadastro)', { maxLength: 6, pattern: '[0-9]{6}' }]}
          valor={membro.cbo} mudar={(campo, entrada) => atualizarEquipe(indice, campo, entrada)} />
        <Campo definicao={['grauPart', 'Grau de participação', { opcoes: graus.map((grau, i) => [String(i).padStart(2, '0'), grau]) }]}
          valor={membro.grauPart} mudar={(campo, entrada) => atualizarEquipe(indice, campo, entrada)} />
      </div>
      <button type="button" className="tiss-link" onClick={() => mudar('equipe', equipe.filter((_, i) => i !== indice))}>Remover profissional</button>
    </fieldset>)}
    {sessao.executanteId && !equipe.some(item => item.profissionalId === sessao.executanteId) &&
      <button type="button" className="tiss-link me-2" disabled={equipe.length >= 20}
        onClick={() => mudar('equipe', [...equipe, { profissionalId: sessao.executanteId }])}>Identificar executante da sessão</button>}
    <button type="button" className="tiss-link" disabled={!profissionais.length || equipe.length >= 20}
      onClick={() => mudar('equipe', [...equipe, {}])}><Icone nome="plus-circle" /> Adicionar profissional à equipe</button>
  </details>;
}

export function EditarGuia({ guia, complemento, problemas, selecionadas, podeComprovar, profissionais,
  pendencias, alternar, confirmarComprovante, salvar, fechar, abrirContrato, aoRevisarAutorizacao }) {
  const [dados, setDados] = useState(complemento?.dados ?? {});
  const [linhas, setLinhas] = useState(complemento?.linhas ?? {});
  const [erro, setErro] = useState('');
  const [verAutorizacao, setVerAutorizacao] = useState(false);
  const [noticiaRevisao, setNoticiaRevisao] = useState(null);
  const [solicitanteRevisado, setSolicitanteRevisado] = useState(null);
  const idForm = useId();
  const muitosDados = problemas.length > 0;

  function gravar(evento) {
    evento.preventDefault();
    const revisadas = {};
    for (const [id, dadosLinha] of Object.entries(linhas)) {
      const { equipe, ...campos } = limpar(dadosLinha);
      const { horaInicial, horaFinal } = campos;
      if ((horaInicial || horaFinal) && (!horaInicial || !horaFinal || horaFinal < horaInicial)) {
        setErro('Informe início e fim da sessão em ordem.');
        return;
      }
      if (equipe?.length && new Set(equipe.map(membro => membro.profissionalId)).size !== equipe.length) {
        setErro('Cada profissional pode aparecer uma vez por sessão.');
        return;
      }
      if (Object.keys(campos).length || equipe?.length) revisadas[id] = { ...campos, ...(equipe?.length ? { equipe: equipe.map(limpar) } : {}) };
    }
    salvar({ dados: dadosDaGuia(dados), linhas: revisadas });
  }

  return <Drawer titulo={guia.pacienteNome ?? 'Paciente indisponível'} contexto={guia.dispensada ? 'Dispensa contratual' : `Autorização ${guia.numeroGuia}`}
    fechar={fechar} rodape={<><ErroAcao mensagem={erro} />
      <button type="button" className="tiss-acao" onClick={fechar}>Voltar</button>
      <button form={idForm} className="tiss-acao tiss-primaria">Salvar dados da guia</button></>}>
    <dl className="tiss-fatos">
      <div><dt>Convênio</dt><dd>{guia.operadoraNome ?? 'Indisponível'}</dd></div>
      <div><dt>Solicitante</dt><dd>{solicitanteRevisado ?? guia.solicitanteNome ?? 'Indisponível'}</dd></div>
      <div><dt>Contrato</dt><dd>{abrirContrato ? <button type="button" className="tiss-link" onClick={abrirContrato}>{guia.contratoNome || 'Abrir contrato do convênio'}</button> : guia.contratoNome || 'Contrato do convênio'}</dd></div>
    </dl>
    {podeComprovar && !guia.dispensada && <div className="mb-3">
      <button type="button" className="tiss-link" onClick={() => setVerAutorizacao(!verAutorizacao)}>
        {verAutorizacao ? 'Ocultar autorização e solicitante' : 'Ver autorização e solicitante'}
      </button>
      {noticiaRevisao && <Aviso tom={noticiaRevisao.tom}>{noticiaRevisao.texto}</Aviso>}
      {verAutorizacao && <RevisarAutorizacaoTiss id={guia.id} concluir={async resultado => {
        setSolicitanteRevisado(resultado.solicitante?.nome);
        setNoticiaRevisao(await aoRevisarAutorizacao(resultado, { dados: dadosDaGuia(dados), linhas: complemento?.linhas ?? {} }));
      }} />}
    </div>}
    {muitosDados && <Aviso tom="erro"><strong>Pendências impeditivas</strong><Pendencias itens={problemas} sessoes={guia.sessoes} /></Aviso>}
    {problemas.some(item => ['cobertura', 'carteira'].includes(item.campo)) &&
      <Link className="tiss-link" to="/dashboard/patients" state={{ pacienteTiss: { _id: guia.pacienteId, name: guia.pacienteNome } }}>
        Revisar cobertura do beneficiário
      </Link>}
    {problemas.some(item => ['solicitante', 'equipe'].includes(item.campo)) &&
      <Link className="tiss-link" to="/dashboard/clinica">Revisar credenciais profissionais</Link>}
    <h3>Sessões realizadas</h3>
    <div className="tiss-sessoes">
      {guia.sessoes.map(sessao => {
        const bloqueios = pendencias(sessao);
        const foiSelecionada = selecionadas?.has(sessao.id) ?? false;
        return <div key={sessao.id} className="tiss-sessao">
          <label className="tiss-check-linha">
            <input type="checkbox" checked={foiSelecionada} disabled={Boolean(!foiSelecionada && sessao.pendencias.length)}
              onChange={() => alternar(sessao, foiSelecionada)} />
            <span><strong>{dataBR(sessao.dataRealizacao)} · TUSS {sessao.codigoTuss}</strong>
              <small>{sessao.executanteNome ?? (sessao.origem === 'manual' ? 'Registro manual' : 'Executante indisponível')}</small></span>
          </label>
          {bloqueios.length > 0 && <Pendencias itens={bloqueios.map(code => ({ code }))} />}
          {bloqueios.includes('TISS_COMPROVACAO_NECESSARIA') && podeComprovar && !sessao.comprovada &&
            <Comprovante guia={guia} sessao={sessao} salvar={confirmarComprovante} />}
        </div>;
      })}
    </div>
    {guia.pacienteNome && <Link className="tiss-link" to={`/dashboard/patients/${guia.pacienteId}/history`}>
      <Icone nome="box-arrow-up-right" /> Abrir prontuário de origem
    </Link>}
    <form id={idForm} onSubmit={gravar}>
      <h3>Dados da guia SP/SADT</h3>
      <p className="small tiss-muted">Selecione o tipo de atendimento conforme o serviço realizado.</p>
      <CamposGuia dados={dados} mudar={(campo, valor) => setDados(atual => ({ ...atual, [campo]: valor }))} problemas={problemas} />
      {guia.dispensada && podeComprovar && <details className="tiss-detalhes-form">
        <summary>CBO do solicitante</summary>
        <BuscaCboTiss data={dados.dataSolicitacao || guia.sessoes[0]?.dataRealizacao} valor={dados.cboSolicitante}
          selecionar={cbo => setDados(atual => ({ ...atual, cboSolicitante: cbo }))} />
      </details>}
      {guia.sessoes.map(sessao => <CamposSessao key={sessao.id} sessao={sessao} valor={linhas[sessao.id] ?? {}}
        exigeExecutante={problemas.some(item => item.sessaoId === sessao.id && item.code === 'TISS_EXECUTANTE_NA_EQUIPE')}
        profissionais={profissionais} mudar={(campo, valor) => setLinhas(atual => ({ ...atual,
          [sessao.id]: { ...atual[sessao.id], [campo]: valor }
        }))} />)}
    </form>
  </Drawer>;
}

export function DadosEmComum({ quantidade, fechar, aplicar }) {
  const [dados, setDados] = useState({});
  const idForm = useId();
  return <Drawer titulo="Dados em comum" contexto={`${quantidade} autorizações selecionadas`} fechar={fechar}
    rodape={<><button type="button" className="tiss-acao" onClick={fechar}>Cancelar</button>
      <button className="tiss-acao tiss-primaria" form={idForm}>Aplicar aos selecionados</button></>}>
    <p>Preencha apenas os dados que se aplicam a todas as autorizações selecionadas. Os campos já preenchidos em cada guia serão preservados.</p>
    <form id={idForm} onSubmit={evento => { evento.preventDefault(); aplicar(dadosDaGuia(dados)); }}>
      <CamposGuia compartilhados dados={dados} mudar={(campo, valor) => setDados(atual => ({ ...atual, [campo]: valor }))} />
    </form>
  </Drawer>;
}
