import { useCallback, useState } from 'react';
import api from '../../../services/api';
import { Aviso, Estado } from '../../tiss/PainelTiss';
import { useConsultaTiss } from '../../tiss/useConsultaTiss';
import { erroTiss } from '../../tiss/selecaoTiss';
import { ErroAcao, ErroCampo } from '../../tiss/ErrosFormulario';
import { camposDaFalha, useErrosFormulario } from '../../tiss/useErrosFormulario';
import { buscarOcupacao } from '../../tiss/tissApi';
import { BuscaCboTiss } from '../../tiss/BuscaCboTiss';
import { diaTiss } from '../../tiss/operacaoTiss';

const diasDaSemana = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
const conselhos = ['CRESS', 'COREN', 'CRF', 'CREFONO', 'CREFITO', 'CRM', 'CRN', 'CRO',
  'CRP', 'CRBIO', 'CRBM', 'CREF', 'CRMV', 'CRTR'];
const ufs = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA',
  'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];

function HorariosTrabalho({ faixas, mudar, validacao }) {
  function atualizar(indice, campo, valor) {
    if (campo === 'inicio') validacao.limparCampo(`faixa-${indice}-fim`);
    mudar(faixas.map((faixa, atual) => atual === indice ? { ...faixa, [campo]: valor } : faixa));
  }

  return <fieldset className="border rounded p-3 mt-3" {...validacao.campo('horariosTrabalho')}>
    <legend className="float-none w-auto mb-0 px-1 fs-6 fw-semibold">Horários de trabalho</legend>
    <label className="tiss-check mb-2">
      <input type="checkbox" checked={faixas !== null} onChange={evento => {
        validacao.limpar();
        mudar(evento.target.checked ? [] : null);
      }} />
      Configurar horários de trabalho
    </label>
    <p className="small text-muted mb-2">{faixas === null
      ? 'A agenda permite informar o horário manualmente.'
      : 'A agenda oferece horários de 30 minutos dentro das faixas abaixo, no fuso de Recife. Dias sem faixa ficam indisponíveis.'}</p>
    {faixas?.map((faixa, indice) => <div className="tiss-grade-form border-top py-2 align-items-end" key={indice}>
      <label className="tiss-campo">Dia da semana<select aria-label={`Dia da semana ${indice + 1}`}
        value={faixa.diaSemana} onChange={evento => atualizar(indice, 'diaSemana', Number(evento.target.value))}>
        {diasDaSemana.map((dia, numero) => <option key={dia} value={numero}>{dia}</option>)}
      </select></label>
      <label className="tiss-campo">Início<input aria-label={`Início da faixa ${indice + 1}`} type="time" required
        value={faixa.inicio} onChange={evento => atualizar(indice, 'inicio', evento.target.value)}
        {...validacao.campo(`faixa-${indice}-inicio`)} />
        <ErroCampo validacao={validacao} campo={`faixa-${indice}-inicio`} />
      </label>
      <label className="tiss-campo">Fim<input aria-label={`Fim da faixa ${indice + 1}`} type="time" required
        value={faixa.fim} onChange={evento => atualizar(indice, 'fim', evento.target.value)}
        {...validacao.campo(`faixa-${indice}-fim`)} />
        <ErroCampo validacao={validacao} campo={`faixa-${indice}-fim`} />
      </label>
      <button type="button" className="tiss-acao" aria-label={`Remover faixa ${indice + 1}`}
        onClick={() => { validacao.limpar(); mudar(faixas.filter((_, atual) => atual !== indice)); }}>Remover</button>
    </div>)}
    {faixas && <button type="button" className="tiss-acao" onClick={() => mudar([...faixas, { diaSemana: 1, inicio: '', fim: '' }])}>
      Adicionar faixa
    </button>}
    <ErroCampo validacao={validacao} campo="horariosTrabalho" />
  </fieldset>;
}

function FormCredencial({ inicial, caminho, salvo, cancelar, somenteCredenciais }) {
  const [escolha, selecionar] = useState(null);
  const data = diaTiss();
  const codigo = inicial.cboTiss?.trim() || '';
  const consultar = useCallback(signal => buscarOcupacao(codigo, data, signal), [codigo, data]);
  const busca = useConsultaTiss(consultar, /^\d{6}$/.test(codigo));
  const atual = busca.dados?.itens.find(item => item.codigo === codigo);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');
  const validacao = useErrosFormulario();
  const [faixas, mudarFaixas] = useState(inicial.horariosTrabalho ?? null);
  const registroInicial = inicial.numeroRegistroProfissional?.trim() || inicial.registroProf?.trim() || '';
  const registroDivergente = Boolean(registroInicial && registroInicial !== inicial.registroProf);
  async function enviar(evento) {
    evento.preventDefault();
    if (ocupado) return;
    setErro('');
    const faixasInvalidas = Object.fromEntries((somenteCredenciais ? [] : faixas ?? []).flatMap(({ inicio, fim }, indice) =>
      fim <= inicio ? [[`faixa-${indice}-fim`, 'O fim deve ser posterior ao início.']] : []));
    validacao.definirCampos(faixasInvalidas);
    if (Object.keys(faixasInvalidas).length) return;
    const campos = new FormData(evento.currentTarget);
    if (campos.get('registroProf')?.trim().length > 15) {
      validacao.definirCampos({ registroProf: 'Informe o número do registro com até 15 caracteres, sem o nome do conselho.' });
      return;
    }
    const credenciais = {};
    if (escolha) credenciais.cboTiss = escolha.codigo;
    for (const [nome, valor] of campos) {
      const valorInicial = nome === 'registroProf' ? registroInicial : inicial[nome];
      const informado = valor.trim() || null;
      if (informado !== (valorInicial?.trim() || null) || (nome === 'registroProf' && registroDivergente)) {
        credenciais[nome] = informado;
      }
    }
    setOcupado(true);
    try {
      const resposta = await api.patch(caminho, somenteCredenciais ? credenciais : { ...credenciais, horariosTrabalho: faixas });
      salvo(resposta.data.user ?? resposta.data.membro);
    } catch (falha) {
      const campos = ['conselhoProfissional', 'conselhoUf', 'registroProf', 'cboTiss', 'horariosTrabalho'];
      validacao.definirCampos(camposDaFalha(falha, Object.fromEntries(campos.map(nome => [nome, nome]))));
      setErro(erroTiss(falha, 'Não foi possível salvar as credenciais. Confira os dados e tente novamente.'));
    } finally {
      setOcupado(false);
    }
  }

  return <form {...validacao.formProps} onSubmit={enviar} aria-busy={ocupado}>
    <fieldset disabled={ocupado} className="border-0 p-0">
      <div className="tiss-grade-form">
        <label className="tiss-campo">Conselho profissional<select name="conselhoProfissional" aria-label="Conselho profissional" defaultValue={inicial.conselhoProfissional ?? ''}
          {...validacao.campo('conselhoProfissional')}>
          <option value="">Selecione</option>
          {inicial.conselhoProfissional && !conselhos.includes(inicial.conselhoProfissional) &&
            <option>{inicial.conselhoProfissional}</option>}
          {conselhos.map(item => <option key={item}>{item}</option>)}
        </select><ErroCampo validacao={validacao} campo="conselhoProfissional" /></label>
        <label className="tiss-campo">UF do conselho<select name="conselhoUf" aria-label="UF do conselho" defaultValue={inicial.conselhoUf ?? ''}
          {...validacao.campo('conselhoUf')}>
          <option value="">Selecione</option>
          {inicial.conselhoUf && !ufs.includes(inicial.conselhoUf) && <option>{inicial.conselhoUf}</option>}
          {ufs.map(uf => <option key={uf}>{uf}</option>)}
        </select><ErroCampo validacao={validacao} campo="conselhoUf" /></label>
        <label className="tiss-campo">Número do registro<input name="registroProf" aria-label="Número do registro" maxLength={15} defaultValue={registroInicial}
          {...validacao.campo('registroProf')} /><ErroCampo validacao={validacao} campo="registroProf" /></label>
        <fieldset className="tiss-campo-largo tiss-regras">
          <legend>Ocupação profissional</legend>
          {codigo && <p>CBO salvo · {codigo}{atual && ' · ' + atual.nome}</p>}
          {busca.erro && <ErroAcao mensagem="Não foi possível consultar o CBO salvo. Pesquise novamente." />}
          {codigo && !busca.carregando && !busca.erro && !atual &&
            <ErroAcao mensagem="CBO legado inválido ou fora de vigência. Pesquise e selecione a ocupação correta para atualizar." />}
          <BuscaCboTiss data={data} consultar={buscarOcupacao} ocupado={ocupado} campo={validacao.campo('cboTiss')}
            valor={escolha?.codigo} selecionar={(codigo, nome) => selecionar(codigo ? { codigo, nome } : null)} />
          {escolha && <p role="status">CBO selecionado · {escolha.codigo} · {escolha.nome}</p>}
          <ErroCampo validacao={validacao} campo="cboTiss" />
        </fieldset>
        {registroDivergente && <p className="tiss-campo-largo small text-muted mb-0">
          Ao salvar, o número exibido será usado no perfil e nas próximas guias.
        </p>}
      </div>
      {!somenteCredenciais && <HorariosTrabalho faixas={faixas} validacao={validacao} mudar={novas => {
        validacao.limparCampo('horariosTrabalho');
        mudarFaixas(novas);
      }} />}
    </fieldset>
    <div className="tiss-form-acoes">
      <ErroAcao mensagem={erro || validacao.resumo} />
      {cancelar && <button type="button" className="tiss-acao" disabled={ocupado} onClick={cancelar}>Cancelar</button>}
      <button className="tiss-acao tiss-primaria" disabled={ocupado}>{ocupado ? 'Salvando…' : 'Salvar credenciais'}</button>
    </div>
  </form>;
}

export function CredenciaisTiss({ membro, salvo, cancelar, proprio = false, somenteCredenciais = false }) {
  const [mensagem, setMensagem] = useState('');
  const carregar = useCallback(async signal => (await api.get('/api/users/me', { signal })).data.user, []);
  const consulta = useConsultaTiss(carregar, !membro);
  const dados = membro ?? consulta.dados;
  return <div>
    {consulta.carregando && !membro && <Estado titulo="Consultando credenciais" carregando />}
    {consulta.erro && <Estado titulo="Credenciais indisponíveis" acao={<button className="tiss-acao" onClick={consulta.recarregar}>Tentar novamente</button>}>
      {erroTiss(consulta.erro, 'Não foi possível consultar os dados profissionais.')}
    </Estado>}
    {mensagem && <Aviso tom="sucesso">{mensagem}</Aviso>}
    {dados && <FormCredencial key={[dados._id, dados.cboTiss, dados.numeroRegistroProfissional, dados.conselhoUf, dados.conselhoProfissional].join(':')}
      somenteCredenciais={somenteCredenciais} inicial={dados} caminho={membro && !proprio ? `/api/users/membros/${membro._id}` : '/api/users/me'}
      cancelar={cancelar} salvo={usuario => {
        setMensagem(somenteCredenciais ? 'Credenciais salvas.' : 'Credenciais e horários salvos.');
        if (!membro) consulta.recarregar();
        salvo?.(usuario);
      }} />}
  </div>;
}
