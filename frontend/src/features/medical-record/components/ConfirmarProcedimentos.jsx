import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { Aviso, Drawer, Estado } from '../../tiss/PainelTiss';
import { diaTiss } from '../../tiss/operacaoTiss';
import { confirmarExecucao, consultarExecucaoClinica } from '../../tiss/tissApi';
import { dataBR, erroTiss } from '../../tiss/selecaoTiss';
import { useConsultaTiss } from '../../tiss/useConsultaTiss';
import { getAppointments } from '../../clinic/services/appointmentService';
import '../../tiss/FaturamentoTiss.css';

const horaCompleta = hora => hora.length === 5 ? `${hora}:00` : hora;
const itemVazio = { codigoTuss: '', horaInicial: '', horaFinal: '' };

export function ConfirmarProcedimentos({ pacienteId, evolucao, agendamentoInicial, dataInicial, fechar }) {
  const [data, setData] = useState(dataInicial || diaTiss(new Date(evolucao.signingRecord.completedAt)));
  const [agendamentoId, setAgendamentoId] = useState(agendamentoInicial || '');
  const [modalidadeEscolhida, setModalidadeEscolhida] = useState(null);
  const [itens, setItens] = useState([itemVazio]);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');
  const [confirmacao, setConfirmacao] = useState(null);
  const carregar = useCallback(signal => consultarExecucaoClinica(pacienteId, evolucao._id, signal), [pacienteId, evolucao._id]);
  const carregarAgenda = useCallback(signal => getAppointments(data, signal), [data]);
  const existente = useConsultaTiss(carregar);
  const agenda = useConsultaTiss(carregarAgenda, Boolean(data));
  const registro = confirmacao ?? existente.dados;
  const autor = String(evolucao.belongsTo?._id ?? evolucao.belongsTo);
  const compativeis = agenda.dados?.filter(item => item.status !== 'cancelado' &&
    String(item.patientId?._id ?? item.patientId) === pacienteId &&
    String(item.profissionalId?._id ?? item.profissionalId) === autor) ?? [];
  const agendado = compativeis.find(item => item._id === agendamentoId);
  const modalidade = modalidadeEscolhida ?? (agendado?.convenio ? 'convenio' : 'particular');

  async function enviar(evento) {
    evento.preventDefault();
    if (ocupado) return;
    setOcupado(true);
    setErro('');
    try {
      const resultado = await confirmarExecucao(pacienteId, evolucao._id, {
        modalidade, dataRealizacao: data, ...(agendado && { agendamentoId: agendado._id }),
        itens: itens.map(item => ({
          codigoTuss: item.codigoTuss,
          ...(item.horaInicial && { horaInicial: horaCompleta(item.horaInicial) }),
          ...(item.horaFinal && { horaFinal: horaCompleta(item.horaFinal) })
        }))
      });
      setConfirmacao(resultado);
    } catch (falha) {
      setErro(erroTiss(falha, 'A confirmação não pôde ser registrada. A evolução assinada está salva.'));
    } finally {
      setOcupado(false);
    }
  }

  return <Drawer titulo="Confirmar procedimentos realizados" contexto={evolucao.belongsTo?.name} fechar={fechar} ocupado={ocupado}>
    {existente.carregando && <Estado titulo="Consultando confirmação" carregando />}
    {existente.erro && <Estado titulo="Confirmação indisponível" acao={<button className="tiss-acao" onClick={existente.recarregar}>Tentar novamente</button>}>
      {erroTiss(existente.erro, 'A evolução assinada permanece disponível.')}
    </Estado>}
    {registro && <>
      <Aviso tom="sucesso">Procedimentos confirmados em {dataBR(registro.dataRealizacao)}.</Aviso>
      <ul className="tiss-lista-registros">{registro.itens.map(item => <li key={item.id}>
        <span>TUSS {item.codigoTuss}</span><span>{[item.horaInicial, item.horaFinal].filter(Boolean).join('–')}</span>
      </li>)}</ul>
      {registro.modalidade === 'convenio' && <Link to="/dashboard/faturamento-tiss" className="tiss-link">Abrir Faturamento TISS</Link>}
    </>}
    {!registro && !existente.carregando && !existente.erro && <form onSubmit={enviar}>
      {erro && <Aviso tom="erro">{erro}</Aviso>}
      <fieldset className="tiss-grade-form border-0 p-0 mb-3" disabled={ocupado}>
        <label className="tiss-campo">Data de realização<input type="date" value={data} required
          max={diaTiss(new Date(evolucao.signingRecord.completedAt))}
          onChange={e => { setData(e.target.value); setAgendamentoId(''); }} /></label>
        <label className="tiss-campo">Modalidade<select value={modalidade} onChange={e => setModalidadeEscolhida(e.target.value)}>
          <option value="particular">Particular</option><option value="convenio">Convênio</option>
        </select></label>
        <label className="tiss-campo">Agendamento<select value={agenda.carregando ? '' : agendamentoId}
          onChange={e => {
            setAgendamentoId(e.target.value);
            setModalidadeEscolhida(null);
          }}>
          <option value="">{agenda.carregando ? 'Consultando agenda…' : 'Sem vínculo com agenda'}</option>
          {compativeis.map(item => <option key={item._id} value={item._id}>
            {new Date(item.appointmentDate).toLocaleTimeString('pt-BR', { timeZone: 'America/Recife', hour: '2-digit', minute: '2-digit' })}
            {item.convenio ? ` · TUSS ${item.convenio.codigoTuss}` : ''}
          </option>)}
        </select></label>
      </fieldset>
      {agenda.erro && <Aviso>A consulta da agenda falhou. Você pode confirmar a execução sem vinculá-la.</Aviso>}
      {agendamentoId && !agendado && !agenda.carregando && <Aviso>O agendamento informado está indisponível.
        <button type="button" className="tiss-link ms-2" onClick={() => setAgendamentoId('')}>Remover vínculo</button>
      </Aviso>}
      {agendado?.convenio && !itens[0].codigoTuss && <button type="button" className="tiss-acao mb-2"
        onClick={() => setItens(atual => [{ ...atual[0], codigoTuss: agendado.convenio.codigoTuss }, ...atual.slice(1)])}>
        Usar procedimento da agenda
      </button>}
      <fieldset className="tiss-regras" disabled={ocupado}>
        <legend>Procedimentos efetivamente realizados</legend>
        {itens.map((item, indice) => <div className="tiss-grade-form mb-2" key={indice}>
          {[
            ['codigoTuss', `Código TUSS ${indice + 1}`, { inputMode: 'numeric', pattern: '[0-9]{8}', maxLength: 8, required: true }],
            ['horaInicial', 'Hora inicial', { type: 'time', required: Boolean(item.horaFinal) }],
            ['horaFinal', 'Hora final', { type: 'time', min: item.horaInicial, required: Boolean(item.horaInicial) }]
          ].map(([chave, rotulo, atributos]) => <label className="tiss-campo" key={chave}>{rotulo}
            <input {...atributos} value={item[chave]} onChange={e => {
              const valor = e.target.value;
              setItens(atual => atual.map((linha, posicao) => posicao === indice ? { ...linha, [chave]: valor } : linha));
            }} />
          </label>)}
        </div>)}
        <button type="button" className="tiss-acao" disabled={itens.length >= 100} onClick={() => setItens(atual => [...atual, itemVazio])}>Adicionar procedimento</button>
        {itens.length > 1 && <button type="button" className="tiss-acao ms-2" onClick={() => setItens(atual => atual.slice(0, -1))}>Remover último</button>}
      </fieldset>
      <div className="tiss-form-acoes">
        <button type="button" className="tiss-acao" onClick={fechar} disabled={ocupado}>Cancelar</button>
        <button className="tiss-acao tiss-primaria" disabled={ocupado || (agendamentoId && !agendado)}>{ocupado ? 'Confirmando…' : 'Confirmar realização'}</button>
      </div>
    </form>}
  </Drawer>;
}
