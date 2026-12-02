import { useCallback, useState } from 'react';
import api from '../../../services/api';
import { Aviso, Estado } from '../../tiss/PainelTiss';
import { useConsultaTiss } from '../../tiss/useConsultaTiss';
import { erroTiss } from '../../tiss/selecaoTiss';

const diasDaSemana = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
const conselhos = ['CRESS', 'COREN', 'CRF', 'CREFONO', 'CREFITO', 'CRM', 'CRN', 'CRO',
  'CRP', 'CRBIO', 'CRBM', 'CREF', 'CRMV', 'CRTR'];
const ufs = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA',
  'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];

function HorariosTrabalho({ faixas, mudar }) {
  function atualizar(indice, campo, valor) {
    mudar(faixas.map((faixa, atual) => atual === indice ? { ...faixa, [campo]: valor } : faixa));
  }

  return <fieldset className="border rounded p-3 mt-3">
    <legend className="float-none w-auto mb-0 px-1 fs-6 fw-semibold">Horários de trabalho</legend>
    <label className="tiss-check mb-2">
      <input type="checkbox" checked={faixas !== null} onChange={evento => mudar(evento.target.checked ? [] : null)} />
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
        value={faixa.inicio} onChange={evento => atualizar(indice, 'inicio', evento.target.value)} /></label>
      <label className="tiss-campo">Fim<input aria-label={`Fim da faixa ${indice + 1}`} type="time" required
        value={faixa.fim} onChange={evento => atualizar(indice, 'fim', evento.target.value)} /></label>
      <button type="button" className="tiss-acao" aria-label={`Remover faixa ${indice + 1}`}
        onClick={() => mudar(faixas.filter((_, atual) => atual !== indice))}>Remover</button>
    </div>)}
    {faixas && <button type="button" className="tiss-acao" onClick={() => mudar([...faixas, { diaSemana: 1, inicio: '', fim: '' }])}>
      Adicionar faixa
    </button>}
  </fieldset>;
}

function FormCredencial({ inicial, caminho, salvo, cancelar }) {
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');
  const [faixas, mudarFaixas] = useState(inicial.horariosTrabalho ?? null);
  const registroInicial = inicial.numeroRegistroProfissional || inicial.registroProf || '';
  const registroDivergente = Boolean(registroInicial && registroInicial !== inicial.registroProf);
  async function enviar(evento) {
    evento.preventDefault();
    if (ocupado) return;
    const campos = new FormData(evento.currentTarget);
    const credenciais = {};
    for (const [nome, valor] of campos) {
      const valorInicial = nome === 'registroProf' ? registroInicial : inicial[nome];
      const informado = valor.trim() || null;
      if (informado !== (valorInicial?.trim() || null) || (nome === 'registroProf' && registroDivergente)) {
        credenciais[nome] = informado;
      }
    }
    setOcupado(true);
    setErro('');
    try {
      const resposta = await api.patch(caminho, { ...credenciais, horariosTrabalho: faixas });
      salvo(resposta.data.user ?? resposta.data.membro);
    } catch (falha) {
      const detalhes = Object.values(falha.response?.data?.errors ?? {}).flat().filter(item => typeof item === 'string');
      setErro(detalhes[0] || erroTiss(falha, 'Não foi possível salvar os dados profissionais.'));
    } finally {
      setOcupado(false);
    }
  }

  return <form onSubmit={enviar}>
    {erro && <Aviso tom="erro">{erro}</Aviso>}
    <fieldset disabled={ocupado} className="border-0 p-0">
      <div className="tiss-grade-form">
        <label className="tiss-campo">Conselho profissional<select name="conselhoProfissional" defaultValue={inicial.conselhoProfissional ?? ''}>
          <option value="">Selecione</option>
          {inicial.conselhoProfissional && !conselhos.includes(inicial.conselhoProfissional) &&
            <option>{inicial.conselhoProfissional}</option>}
          {conselhos.map(item => <option key={item}>{item}</option>)}
        </select></label>
        <label className="tiss-campo">UF do conselho<select name="conselhoUf" defaultValue={inicial.conselhoUf ?? ''}>
          <option value="">Selecione</option>
          {inicial.conselhoUf && !ufs.includes(inicial.conselhoUf) && <option>{inicial.conselhoUf}</option>}
          {ufs.map(uf => <option key={uf}>{uf}</option>)}
        </select></label>
        <label className="tiss-campo">Número do registro<input name="registroProf" maxLength={40} defaultValue={registroInicial} /></label>
        <label className="tiss-campo">CBO<input name="cboTiss" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} defaultValue={inicial.cboTiss ?? ''} /></label>
        {registroDivergente && <p className="tiss-campo-largo small text-muted mb-0">
          Ao salvar, o número exibido será usado no perfil e nas próximas guias.
        </p>}
      </div>
      <HorariosTrabalho faixas={faixas} mudar={mudarFaixas} />
    </fieldset>
    <div className="tiss-form-acoes">
      {cancelar && <button type="button" className="tiss-acao" disabled={ocupado} onClick={cancelar}>Cancelar</button>}
      <button className="tiss-acao tiss-primaria" disabled={ocupado}>{ocupado ? 'Salvando…' : 'Salvar credenciais'}</button>
    </div>
  </form>;
}

export function CredenciaisTiss({ membro, salvo, cancelar }) {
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
    {dados && <FormCredencial inicial={dados} caminho={membro ? `/api/users/membros/${membro._id}` : '/api/users/me'}
      cancelar={cancelar} salvo={usuario => {
        setMensagem('Credenciais e horários salvos.');
        if (!membro) consulta.recarregar();
        salvo?.(usuario);
      }} />}
  </div>;
}
