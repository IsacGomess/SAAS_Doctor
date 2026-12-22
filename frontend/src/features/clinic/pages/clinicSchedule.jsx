import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { getPatientAttendanceList } from '../../medical-record/services/medicalRecordService';
import { createAppointment, getAppointmentAvailability, getAppointments, rescheduleAppointment, updateAppointmentStatus } from '../services/appointmentService';
import { createWaitingLineEntry, getWaitingLine } from '../../waiting-line/services/waitingLineService';
import { useAuth } from '../../../hooks/useAuth';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import './clinicSchedule.css';
import { Link } from 'react-router-dom';
import { PlanejamentoConvenio } from '../../tiss/PlanejamentoConvenio';
import { useCapacidadesTiss } from '../../tiss/operacaoTiss';
import { capacidadesTiss, profissionaisDaAgenda } from '../../tiss/tissApi';
import { useConsultaTiss } from '../../tiss/useConsultaTiss';
import { ErroAcao, ErroCampo } from '../../tiss/ErrosFormulario';
import { camposDaFalha, useErrosFormulario } from '../../tiss/useErrosFormulario';
import { nomeAtendimento } from '../../tiss/selecaoTiss';

const DEFAULT_CLINIC_AREA = 'Geral';
const planoVazio = { codigoCobertura: '', codigoTuss: '', autorizacaoId: '', solicitanteId: '' };
const fusoHorario = 'America/Recife';
const diaDaAgenda = new Intl.DateTimeFormat('en-CA', { timeZone: fusoHorario, year: 'numeric', month: '2-digit', day: '2-digit' });
const horaDaAgenda = new Intl.DateTimeFormat('pt-BR', { timeZone: fusoHorario, hour: '2-digit', minute: '2-digit' });
const camposAgenda = {
  patientId: 'patientId', profissionalId: 'profissionalId', appointmentDate: 'appointmentDate', notes: 'notes',
  'convenio.codigoCobertura': 'codigoCobertura', 'convenio.codigoTuss': 'codigoTuss',
  'convenio.autorizacaoId': 'autorizacaoId', 'convenio.solicitanteId': 'solicitanteId'
};

function useDisponibilidade(data, profissionalId) {
  const buscar = useCallback(signal => getAppointmentAvailability(data, profissionalId, signal), [data, profissionalId]);
  return useConsultaTiss(buscar, Boolean(data && profissionalId));
}

function DadosAtendimento({ atendimento, prontuario, resultado }) {
  return <>
    <small className="d-block text-muted">{nomeAtendimento(atendimento.convenio)}</small>
    {atendimento.execucaoConfirmada && <small className="d-block text-success">Execução clínica confirmada</small>}
    {resultado?.saldo && <small className="d-block" role="status">Sessões restantes: {resultado.saldo.disponiveis}</small>}
    {resultado?.pendencias?.map(mensagem => <small key={mensagem} className="d-block text-danger" role="status">{mensagem}</small>)}
    {prontuario && <Link className="small d-inline-block" to={prontuario}>Abrir prontuário</Link>}
  </>;
}

function CampoHorario({ id, consulta, valor, mudar, atual, bloqueado, validacao }) {
  if (consulta.carregando) return <p className="small text-muted mb-0" role="status">Consultando horários…</p>;
  if (consulta.erro) return <div className="alert alert-danger py-2 mb-0" role="alert">
    {consulta.erro.response?.data?.error || 'Não foi possível consultar os horários.'}{' '}
    <button type="button" className="btn btn-sm btn-link" onClick={consulta.recarregar}>Tentar novamente</button>
  </div>;
  if (consulta.dados?.configurado) {
    const horarios = consulta.dados.horarios;
    const horarioOfertado = atual?.appointmentDate === valor || horarios.some(item => item.appointmentDate === valor);
    return <>
      <label htmlFor={id} className="form-label text-muted small fw-bold">Horário disponível</label>
      <select id={id} className="form-select schedule-input" value={horarioOfertado ? valor : ''} onChange={evento => mudar(evento.target.value)}
        required disabled={bloqueado || (!atual && !horarios.length)} {...validacao.campo('appointmentDate')}>
        <option value="">Selecione um horário</option>
        {atual && <option value={atual.appointmentDate}>{atual.hora} (horário atual)</option>}
        {horarios.filter(item => item.appointmentDate !== atual?.appointmentDate).map(item =>
          <option key={item.appointmentDate} value={item.appointmentDate}>{item.hora}</option>)}
      </select>
      <ErroCampo validacao={validacao} campo="appointmentDate" />
      {!horarios.length && <small className="text-muted d-block mt-1">Não há novos horários disponíveis neste dia.</small>}
    </>;
  }
  return <>
    <label htmlFor={id} className="form-label text-muted small fw-bold">Horário da Consulta</label>
    <input id={id} type="time" className="form-control schedule-input" value={valor}
      onChange={evento => mudar(evento.target.value)} required disabled={bloqueado} {...validacao.campo('appointmentDate')} />
    <ErroCampo validacao={validacao} campo="appointmentDate" />
  </>;
}

const RescheduleAppointmentDialog = ({ appointment, consultarProfissional, onClose, onRescheduled }) => {
  const dialogRef = useRef(null);
  const originalDateTime = new Date(appointment.appointmentDate);
  const diaOriginal = diaDaAgenda.format(originalDateTime);
  const instanteOriginal = originalDateTime.toISOString();
  const originalTime = horaDaAgenda.format(originalDateTime);
  const [date, setDate] = useState(diaOriginal);
  const [time, setTime] = useState(originalTime);
  const [horarioSelecionado, selecionarHorario] = useState(instanteOriginal);
  const disponibilidade = useDisponibilidade(date, consultarProfissional && appointment.profissionalId);
  const configurado = disponibilidade.dados?.configurado;
  const semHorarios = Boolean(configurado && date !== diaOriginal && !disponibilidade.dados.horarios.length);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const validacao = useErrosFormulario();

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  const closeDialog = () => {
    dialogRef.current?.close();
    onClose();
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (saving || disponibilidade.carregando || disponibilidade.erro || semHorarios) return;
    const novaData = configurado
      ? horarioSelecionado
      : (date === diaOriginal && time === originalTime ? instanteOriginal : `${date}T${time}:00`);
    if (!novaData) return;
    if (novaData === instanteOriginal) {
      closeDialog();
      return;
    }

    setSaving(true);
    setErrorMessage('');
    validacao.limpar();

    try {
      await rescheduleAppointment(appointment._id, novaData);
    } catch (error) {
      const apiMessage = error?.response?.data?.error || error?.response?.data?.message;
      setErrorMessage(apiMessage || 'Não foi possível remarcar o agendamento. Tente novamente.');
      const campos = camposDaFalha(error, { 'body.appointmentDate': 'appointmentDate' });
      if (error?.response?.status === 409 && configurado) {
        campos.appointmentDate ??= 'Confira se o horário segue disponível e tente novamente.';
        disponibilidade.recarregar();
      }
      validacao.definirCampos(campos);
      setSaving(false);
      return;
    }

    await onRescheduled();
    closeDialog();
  };

  return (
    <dialog
      ref={dialogRef}
      className="schedule-reschedule-dialog schedule-panel-card border-0 rounded-3 shadow p-4"
      aria-labelledby="reschedule-appointment-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) closeDialog();
      }}
    >
      <h5 id="reschedule-appointment-title" className="fw-bold mb-4" style={{ color: 'var(--schedule-brand)' }}>
        Remarcar agendamento
      </h5>
      <form {...validacao.formProps} onSubmit={handleSubmit} aria-busy={saving}>
        <fieldset className="row g-3" disabled={saving}>
          <div className="col-sm-6">
            <label htmlFor="reschedule-date" className="form-label text-muted small fw-bold">Data da Consulta</label>
            <input
              id="reschedule-date"
              type="date"
              className="form-control schedule-input"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                selecionarHorario(e.target.value === diaOriginal ? instanteOriginal : '');
                validacao.limparCampo('appointmentDate');
              }}
              required
              {...validacao.campo('data')}
            />
            <ErroCampo validacao={validacao} campo="data" />
          </div>
          <div className="col-sm-6">
            <CampoHorario id="reschedule-time" consulta={disponibilidade} validacao={validacao}
              valor={configurado ? horarioSelecionado : time} mudar={configurado ? selecionarHorario : setTime}
              atual={date === diaOriginal ? { appointmentDate: instanteOriginal, hora: originalTime } : null} />
          </div>
        </fieldset>

        <div className="d-flex justify-content-end flex-wrap gap-2 mt-4">
          <ErroAcao mensagem={errorMessage || validacao.resumo || (disponibilidade.erro && 'Atualize os horários para confirmar a remarcação.')
            || (semHorarios && 'Escolha outra data com horários disponíveis.')} />
          <button type="button" className="btn btn-outline-secondary schedule-touch-btn" onClick={closeDialog} disabled={saving}>
            Cancelar
          </button>
          <button type="submit" className="btn text-white schedule-touch-btn" style={{ backgroundColor: 'var(--schedule-brand)' }}
            disabled={saving || disponibilidade.carregando || Boolean(disponibilidade.erro) || semHorarios}>
            {saving ? 'Salvando...' : 'Confirmar remarcação'}
          </button>
        </div>
      </form>
    </dialog>
  );
};

const ClinicSchedule = () => {
  const [selectedDate, setSelectedDate] = useState(() => diaDaAgenda.format(new Date()));
  const carregarAgenda = useCallback(signal => getAppointments(selectedDate, signal), [selectedDate]);
  const agenda = useConsultaTiss(carregarAgenda);
  const pacientes = useConsultaTiss(getPatientAttendanceList);
  const appointments = agenda.dados ?? [];
  const [submitting, setSubmitting] = useState(false);
  const [addingPatientId, setAddingPatientId] = useState(null);
  const [expandedAppointmentId, setExpandedAppointmentId] = useState(null);
  const [appointmentToReschedule, setAppointmentToReschedule] = useState(null);
  const [mensagemAgenda, setMensagemAgenda] = useState(null);
  const [falhaStatus, setFalhaStatus] = useState(null);
  const [atualizandoStatus, setAtualizandoStatus] = useState(null);
  const [resultadoRealizacao, setResultadoRealizacao] = useState({});
  const [horariosRealizados, setHorariosRealizados] = useState({});
  const validacao = useErrosFormulario();
  const { clinicArea, clinicaId, userId } = useAuth();
  const role = localStorage.getItem('role');
  const podeConvenio = useCapacidadesTiss().includes(capacidadesTiss.autorizar);
  const podeEscolherProfissional = Boolean(clinicaId && ['administrador', 'recepcionista'].includes(role));
  const profissionais = useConsultaTiss(profissionaisDaAgenda, podeEscolherProfissional);
  const [profissionalId, setProfissionalId] = useState('');
  const profissionalDaConsulta = profissionalId || (role !== 'recepcionista' ? userId : null);
  const disponibilidade = useDisponibilidade(selectedDate, profissionalDaConsulta);
  const [horarioSelecionado, selecionarHorario] = useState('');
  const configurado = disponibilidade.dados?.configurado;
  const semHorarios = Boolean(configurado && !disponibilidade.dados.horarios.length);
  const impedimentoAgenda = pacientes.erro ? 'Atualize a lista de pacientes para confirmar o agendamento.'
    : disponibilidade.erro ? 'Atualize os horários para confirmar o agendamento.'
      : semHorarios ? 'Escolha outra data ou outro profissional com horários disponíveis.' : '';
  const [modalidade, setModalidade] = useState('particular');
  const [plano, setPlano] = useState(planoVazio);
  const prefersReducedMotion = useReducedMotion();

  // Estado do formulário de marcação
  const [scheduleForm, setScheduleForm] = useState({
    patientId: '',
    time: '',
    notes: '',
    isRecurring: false
  });

  function atualizarAgenda() {
    selecionarHorario('');
    agenda.recarregar();
    disponibilidade.recarregar();
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting || pacientes.carregando || disponibilidade.carregando || impedimentoAgenda || !profissionalDaConsulta) return;
    const appointmentDate = configurado ? horarioSelecionado : `${selectedDate}T${scheduleForm.time}:00`;
    setMensagemAgenda(null);
    if (configurado && !disponibilidade.dados.horarios.some(horario => horario.appointmentDate === appointmentDate)) {
      validacao.definirCampos({ appointmentDate: 'Selecione um horário disponível.' });
      return;
    }
    validacao.limpar();
    setSubmitting(true);
    try {
      const creationResult = await createAppointment({
        patientId: scheduleForm.patientId,
        appointmentDate,
        notes: scheduleForm.notes,
        isRecurring: scheduleForm.isRecurring,
        ...(podeEscolherProfissional && profissionalId && { profissionalId }),
        ...(podeConvenio && modalidade === 'convenio' && { convenio: {
          codigoCobertura: plano.codigoCobertura, codigoTuss: plano.codigoTuss,
          ...(plano.autorizacaoId && { autorizacaoId: plano.autorizacaoId }),
          ...(plano.solicitanteId && { solicitanteId: plano.solicitanteId })
        } })
      });

      // Limpa formulário e recarrega a lista
      setScheduleForm({ patientId: '', time: '', notes: '', isRecurring: false });
      setPlano(planoVazio);
      setModalidade('particular');
      atualizarAgenda();
      setMensagemAgenda({ texto: creationResult?.createdCount > 1
        ? `${creationResult.createdCount} agendamentos confirmados para os próximos 30 dias.`
        : 'Agendamento realizado com sucesso!' });
    } catch (err) {
      const apiMessage = err?.response?.data?.error || err?.response?.data?.message;
      const campos = camposDaFalha(err, camposAgenda);
      if (err?.response?.status === 409) campos.appointmentDate ??= 'Confira se o horário segue disponível e tente novamente.';
      validacao.definirCampos(campos);
      setMensagemAgenda({ erro: true, texto: apiMessage || 'Não foi possível agendar. Confira os dados preenchidos e tente novamente.' });
      if (err?.response?.status === 409 && configurado) {
        disponibilidade.recarregar();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (appointmentId, newStatus, { estornarExecucaoId, horarioRealizado } = {}) => {
    if (atualizandoStatus) return;
    const acao = estornarExecucaoId ? 'estorno' : newStatus;
    setAtualizandoStatus({ id: appointmentId, status: acao });
    setFalhaStatus(null);
    try {
      const resultado = await updateAppointmentStatus(appointmentId, newStatus, { estornarExecucaoId, horarioRealizado });
      if (resultado.pendencias) {
        setResultadoRealizacao(atual => ({ ...atual, [appointmentId]: resultado }));
        agenda.recarregar();
      } else {
        atualizarAgenda();
      }
    } catch (erro) {
      setFalhaStatus({ id: appointmentId, status: acao, texto: erro?.response?.data?.error || erro?.response?.data?.message ||
        'Não foi possível atualizar o agendamento. Tente novamente.' });
    } finally {
      setAtualizandoStatus(null);
    }
  };

  function acaoStatus(id, status, classe, rotulo, rotuloOcupado, detalhes) {
    const acao = detalhes?.estornarExecucaoId ? 'estorno' : status;
    const emCurso = atualizandoStatus?.id === id && atualizandoStatus.status === acao;
    return <>
      {falhaStatus?.id === id && falhaStatus.status === acao && <ErroAcao mensagem={falhaStatus.texto} />}
      <button type="button" className={classe} disabled={Boolean(atualizandoStatus)}
        onClick={() => handleStatusChange(id, status, detalhes)}>
        {emCurso ? rotuloOcupado : rotulo}
      </button>
    </>;
  }

  const handleAddToWaitingLine = async (appointment) => {
    try {
      setAddingPatientId(appointment._id);

      const patientId = appointment.patientId?._id || appointment.patientId;
      if (!patientId) {
        alert('Paciente não identificado para adicionar à fila.');
        return;
      }

      // Uma fila sem área selecionada deve sempre ser registrada na área geral.
      const selectedClinicArea = clinicArea || localStorage.getItem('clinicArea') || DEFAULT_CLINIC_AREA;
      const selectedClinicaId = clinicaId || localStorage.getItem('clinicaId');

      try {
        const listResp = await getWaitingLine({ clinicArea: selectedClinicArea });
        const list = Array.isArray(listResp) ? listResp : (listResp?.waitingLine || []);
        const todays = list.filter((entry) => {
          const pid = entry.patientId && (entry.patientId._id || entry.patientId);
          if (!pid || pid.toString() !== patientId.toString()) return false;
          const checkIn = entry.checkInAt || entry.calledAt || entry.attendedAt;
          if (!checkIn) return false;
          const d = new Date(checkIn);
          const today = new Date();
          return d.getFullYear() === today.getFullYear()
            && d.getMonth() === today.getMonth()
            && d.getDate() === today.getDate()
            && entry.status !== 'finalizado'
            && entry.status !== 'cancelado';
        });

        if (todays.length > 0) {
          alert('Este paciente já foi inserido na fila hoje.');
          return;
        }
      } catch (err) {
        console.warn('Falha ao verificar duplicatas na fila:', err);
      }

      const payload = {
        patientId,
        clinicaId: selectedClinicaId,
        clinicArea: selectedClinicArea,
        assignedTo: userId || undefined,
        // Este é o valor aceito pelo validator da API para agendamento.
        source: 'consulta_agendada'
      };

      const createdEntry = await createWaitingLineEntry(payload);
      if (!createdEntry?.success && !createdEntry?.entry) {
        throw new Error('A API não confirmou a inclusão do paciente na fila.');
      }
      alert(`Paciente ${appointment.patientId?.name || 'Paciente'} adicionado à fila de espera.`);
    } catch (error) {
      console.error('Erro ao adicionar paciente à fila de espera:', error);
      alert('Não foi possível adicionar o paciente à fila. Tente novamente.');
    } finally {
      setAddingPatientId(null);
    }
  };

  const toggleDetails = (appointmentId) => {
    setExpandedAppointmentId((current) => (current === appointmentId ? null : appointmentId));
  };

  const getStatusBadgeMeta = (status) => {
    const badges = {
      agendado: { label: 'Agendado', className: 'bg-primary' },
      confirmado: { label: 'Confirmado', className: 'bg-success' },
      cancelado: { label: 'Cancelado', className: 'bg-danger' },
      atendido: { label: 'Atendido', className: 'bg-secondary' }
    };

    return badges[status] || { label: status, className: 'bg-light text-dark' };
  };

  const listTransition = prefersReducedMotion
    ? { duration: 0 }
    : { duration: 0.28, ease: 'easeOut' };

  const detailTransition = prefersReducedMotion
    ? { duration: 0 }
    : { duration: 0.2, ease: 'easeOut' };

  const isTodaySelected = selectedDate === diaDaAgenda.format(new Date());
  const prontuarioDo = appt => appt.patientId?._id &&
    `/dashboard/patients/${appt.patientId._id}/history?agendamento=${appt._id}`;

  function acoesDaAgenda(appt, mobile = false) {
    const tamanho = mobile ? 'w-100' : 'btn-sm';
    const classe = tom => `btn btn-outline-${tom} schedule-touch-btn ${tamanho}`;
    const podeConfirmarConvenio = role === 'administrador' || (role !== 'recepcionista' &&
      String(appt.profissionalId) === String(userId) && Boolean(localStorage.getItem('registroProf')?.trim()));
    if (appt.execucaoAgendaId) {
      return podeConfirmarConvenio && acaoStatus(appt._id, 'confirmado', classe('secondary'),
        'Desfazer confirmação', 'Desfazendo…', { estornarExecucaoId: appt.execucaoAgendaId });
    }
    const inicio = new Date(appt.appointmentDate);
    const fim = new Date(inicio.getTime() + (appt.durationMinutes || 30) * 60_000);
    const horarioPadrao = { inicio: horaDaAgenda.format(inicio), fim: horaDaAgenda.format(fim) };
    const horarioRealizado = horariosRealizados[appt._id];
    const horario = horarioRealizado ?? horarioPadrao;
    const hoje = diaDaAgenda.format(new Date());
    const editarHorario = appt.convenio && podeConfirmarConvenio && !appt.execucaoConfirmada &&
      appt.status !== 'cancelado' && selectedDate <= hoje;
    const podeRegistrar = editarHorario && horario.inicio && horario.fim > horario.inicio &&
      new Date(`${selectedDate}T${horario.fim}:00-03:00`) <= new Date();
    return <>
      {acaoStatus(appt._id, 'confirmado', classe('success'), 'Confirmar presença', 'Confirmando…')}
      <button type="button" className={classe('secondary')} aria-haspopup="dialog" onClick={() => setAppointmentToReschedule(appt)}>Remarcar</button>
      {(!appt.convenio || podeRegistrar) &&
        acaoStatus(appt._id, 'atendido', classe('success'), 'Marcar como atendido', 'Salvando…', { horarioRealizado })}
      {acaoStatus(appt._id, 'cancelado', classe('danger'), 'Cancelar Agendamento', 'Cancelando…')}
      {editarHorario && <>
        <small className="w-100 text-muted">{podeRegistrar
          ? `Ao marcar como atendido, você confirma o procedimento das ${horario.inicio} às ${horario.fim}.`
          : 'Para confirmar, informe um intervalo já realizado no dia do atendimento.'}</small>
        <details className="w-100 small">
          <summary>Informar um horário diferente do agendado</summary>
          <div className="d-flex flex-wrap gap-2 mt-2">
            {[['inicio', 'Início realizado'], ['fim', 'Fim realizado']].map(([campo, rotulo]) =>
              <label key={campo}>{rotulo}<input type="time" className="form-control" value={horario[campo]}
                onChange={e => setHorariosRealizados({ ...horariosRealizados, [appt._id]: { ...horario, [campo]: e.target.value } })} /></label>)}
          </div>
        </details>
      </>}
    </>;
  }

  return (
    <div className="container-fluid pt-5 ps-1 pe-0 w-100 schedule-page">
      {/* Cabeçalho */}
      <div className="d-flex flex-column flex-lg-row justify-content-between align-items-lg-center gap-3 mb-4">
        <div className="schedule-heading-wrap">
          <h2 className="fw-bold m-0 schedule-title">Agendamentos</h2>
          <p className="text-muted m-0 schedule-subtitle">Gerencie os horários de atendimentos dos seus pacientes selecionando o dia desejado.</p>
        </div>
        {/* Filtro de Data Global */}
        <div className="d-flex align-items-center gap-2 schedule-date-filter">
          <label htmlFor="schedule-date" className="fw-bold text-muted small m-0 text-nowrap">Visualizar Dia:</label>
          <input
            id="schedule-date"
            type="date"
            className="form-control shadow-sm schedule-date-input"
            value={selectedDate}
            onChange={(e) => {
              if (!e.target.value) return;
              setSelectedDate(e.target.value);
              selecionarHorario('');
              setPlano(planoVazio);
              validacao.limpar();
              setMensagemAgenda(null);
            }}
          />
        </div>
      </div>

      <div className="row g-4">
        {/* Coluna Esquerda - Novo Agendamento */}
        <div className="col-12 col-lg-4">
          <motion.div
            className="card border-0 shadow-sm rounded-3 schedule-panel-card"
            initial={prefersReducedMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={listTransition}
          >
            <div className="card-body p-4">
              <h5 className="fw-bold mb-4" style={{ color: '#1E6B65' }}>Novo Agendamento</h5>
              <form {...validacao.formProps} onSubmit={handleSubmit} aria-busy={submitting}>
                <div className="mb-3">
                  <label htmlFor="schedule-patient" className="form-label text-muted small fw-bold">Paciente</label>
                  <select
                    id="schedule-patient"
                    className="form-select schedule-input"
                    value={scheduleForm.patientId}
                    onChange={(e) => {
                      setScheduleForm({ ...scheduleForm, patientId: e.target.value });
                      setPlano(planoVazio);
                      for (const campo of Object.keys(planoVazio)) validacao.limparCampo(campo);
                    }}
                    required
                    disabled={pacientes.carregando || Boolean(pacientes.erro)}
                    {...validacao.campo('patientId')}
                  >
                    <option value="">{pacientes.carregando ? 'Consultando pacientes…' : 'Selecione o paciente'}</option>
                    {pacientes.dados?.map(p => (
                      <option key={p._id} value={p._id}>{p.name.toUpperCase()}</option>
                    ))}
                  </select>
                  <ErroCampo validacao={validacao} campo="patientId" />
                  {pacientes.erro && <div className="alert alert-danger py-2 mt-1" role="alert">
                    Não foi possível consultar pacientes. <button type="button" className="btn btn-sm btn-link"
                      onClick={pacientes.recarregar}>Tentar novamente</button>
                  </div>}
                </div>

                {podeEscolherProfissional && <label className="form-label w-100 mb-3 small fw-semibold">Profissional do atendimento
                  <select className="form-select schedule-input" aria-label="Profissional do atendimento" value={profissionalId} onChange={e => {
                    setProfissionalId(e.target.value);
                    selecionarHorario('');
                    setScheduleForm(atual => ({ ...atual, time: '' }));
                    validacao.limparCampo('appointmentDate');
                  }}
                    required={role === 'recepcionista'} {...validacao.campo('profissionalId')}>
                    <option value="">{role === 'recepcionista' ? 'Selecione o profissional' : 'Eu mesmo'}</option>
                    {profissionais.dados?.filter(item => item._id !== userId).map(item => <option key={item._id} value={item._id}>{item.name}</option>)}
                  </select>
                  <ErroCampo validacao={validacao} campo="profissionalId" />
                </label>}
                {profissionais.erro && <div className="alert alert-danger py-2" role="alert">Não foi possível consultar a equipe. <button type="button" className="btn btn-sm btn-link" onClick={profissionais.recarregar}>Tentar novamente</button></div>}
                {podeConvenio && <label className="form-label w-100 mb-3 small fw-semibold">Modalidade
                  <select className="form-select schedule-input" value={modalidade}
                    onChange={e => {
                      setModalidade(e.target.value);
                      setPlano(planoVazio);
                      for (const campo of Object.keys(planoVazio)) validacao.limparCampo(campo);
                    }}>
                    <option value="particular">Particular</option><option value="convenio">Convênio</option>
                  </select>
                </label>}
                {podeConvenio && modalidade === 'convenio' && <PlanejamentoConvenio pacienteId={scheduleForm.patientId}
                  data={selectedDate} plano={plano} mudar={novo => {
                    for (const campo of Object.keys(novo)) if (novo[campo] !== plano[campo]) validacao.limparCampo(campo);
                    setPlano(novo);
                  }} validacao={validacao} />}

                <div className="mb-3">
                  <CampoHorario id="schedule-time" consulta={disponibilidade} validacao={validacao}
                    valor={configurado ? horarioSelecionado : scheduleForm.time}
                    mudar={configurado ? selecionarHorario : time => setScheduleForm(atual => ({ ...atual, time }))}
                    bloqueado={!profissionalDaConsulta} />
                </div>

                <div className="mb-4">
                  <label htmlFor="schedule-notes" className="form-label text-muted small fw-bold">Observações / Motivo</label>
                  <textarea
                    id="schedule-notes"
                    className="form-control schedule-input"
                    rows="3"
                    placeholder="Ex: Primeira consulta, Retorno de exames..."
                    value={scheduleForm.notes}
                    maxLength={300}
                    onChange={(e) => setScheduleForm({ ...scheduleForm, notes: e.target.value })}
                    {...validacao.campo('notes')}
                  />
                  <ErroCampo validacao={validacao} campo="notes" />
                </div>

                <div className="mb-4">
                  <div className="form-check schedule-recurring-check">
                    <input
                      id="recurring-appointment"
                      className="form-check-input"
                      type="checkbox"
                      checked={scheduleForm.isRecurring}
                      onChange={(e) => setScheduleForm({ ...scheduleForm, isRecurring: e.target.checked })}
                    />
                    <label className="form-check-label text-muted small fw-semibold" htmlFor="recurring-appointment">
                      Atendimento recorrente
                    </label>
                  </div>
                  {scheduleForm.isRecurring && (
                    <small className="text-muted d-block mt-2">
                      O sistema criará ocorrências semanais no mesmo dia e horário pelos próximos 30 dias.
                    </small>
                  )}
                </div>

                {mensagemAgenda && !mensagemAgenda.erro && <div className="alert alert-success py-2" role="status">{mensagemAgenda.texto}</div>}
                <ErroAcao mensagem={(mensagemAgenda?.erro && mensagemAgenda.texto) || validacao.resumo || impedimentoAgenda} />
                <button type="submit" className="btn text-white w-100 py-2 shadow-sm" style={{ backgroundColor: '#1E6B65' }}
                  disabled={submitting || pacientes.carregando || disponibilidade.carregando || Boolean(impedimentoAgenda) ||
                    (!podeEscolherProfissional && !profissionalDaConsulta)}>
                  {submitting ? 'Agendando...' : 'Confirmar Agendamento'}
                </button>
              </form>
            </div>
          </motion.div>
        </div>

        {/* Coluna Direita - Agenda / Cronograma do Dia */}
        <div className="col-12 col-lg-8">
          <motion.div
            className="card border-0 shadow-sm rounded-3 schedule-panel-card"
            initial={prefersReducedMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.3, delay: 0.06, ease: 'easeOut' }}
          >
            <div className="card-body p-4">
              <h5 className="fw-bold mb-4 schedule-list-title" style={{ color: '#1E6B65' }}>
                Horários Solicitados para {new Date(selectedDate + 'T00:00:00').toLocaleDateString('pt-BR')}
              </h5>

              {agenda.carregando ? (
                <div className="text-center py-5">
                  <div className="spinner-border text-success" role="status"></div>
                  <p className="mt-2 text-muted">Buscando horários...</p>
                </div>
              ) : agenda.erro ? (
                <div className="alert alert-danger" role="alert">
                  Não foi possível consultar a agenda. <button type="button" className="btn btn-sm btn-link"
                    onClick={atualizarAgenda}>Tentar novamente</button>
                </div>
              ) : appointments.length === 0 ? (
                <div className="text-center py-5 text-muted">
                  <div className="fs-1 mb-2">📅</div>
                  <p>Nenhum paciente agendado para este dia.</p>
                </div>
              ) : (
                <>
                  <div className="table-responsive d-none d-md-block">
                    <table className="table table-hover align-middle m-0 schedule-table">
                    <thead className="table-light">
                      <tr>
                        <th>Horário</th>
                        <th>Paciente</th>
                        <th>Status</th>
                        <th className="text-end">Ações</th>
                      </tr>
                    </thead>
                    <tbody>
                      {appointments.map((appt, index) => {
                        const horaFormatada = horaDaAgenda.format(new Date(appt.appointmentDate));

                        const statusMeta = getStatusBadgeMeta(appt.status);
                        const isExpanded = expandedAppointmentId === appt._id;

                        return (
                          <Fragment key={`desktop-${appt._id}`}>
                            <motion.tr
                              key={appt._id}
                              initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
                              animate={{ opacity: 1, y: 0 }}
                              transition={{ ...listTransition, delay: prefersReducedMotion ? 0 : index * 0.03 }}
                            >
                              <td className="fw-bold text-dark fs-5" style={{ width: '110px' }}>
                                {horaFormatada}
                              </td>
                              <td>
                                <div className="fw-bold text-dark">{appt.patientId?.name || 'Paciente Não Identificado'}</div>
                                <DadosAtendimento atendimento={appt} prontuario={prontuarioDo(appt)} resultado={resultadoRealizacao[appt._id]} />
                                {appt.profissionalNome && <small className="d-block text-muted">{appt.profissionalNome}</small>}
                                <small className="text-muted d-block">{appt.notes || 'Sem observações'}</small>
                              </td>
                              <td>
                                <AnimatePresence mode="wait" initial={false}>
                                  <motion.span
                                    key={`${appt._id}-${appt.status}`}
                                    className={`badge ${statusMeta.className}`}
                                    initial={prefersReducedMotion ? false : { opacity: 0, y: 4 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4 }}
                                    transition={detailTransition}
                                  >
                                    {statusMeta.label}
                                  </motion.span>
                                </AnimatePresence>
                              </td>
                              <td className="text-end">
                                <button
                                  className="btn btn-sm btn-outline-secondary schedule-touch-btn"
                                  onClick={() => toggleDetails(appt._id)}
                                  aria-expanded={isExpanded}
                                  aria-controls={`appointment-details-${appt._id}`}
                                >
                                  {isExpanded ? 'Fechar detalhes' : 'Ver detalhes'}
                                </button>
                              </td>
                            </motion.tr>

                            <tr key={`${appt._id}-details-row`}>
                              <td colSpan="4" className="p-0 border-0">
                                <AnimatePresence initial={false}>
                                  {isExpanded && (
                                    <motion.div
                                      id={`appointment-details-${appt._id}`}
                                      className="schedule-row-details"
                                      initial={prefersReducedMotion ? false : { height: 0, opacity: 0 }}
                                      animate={{ height: 'auto', opacity: 1 }}
                                      exit={prefersReducedMotion ? undefined : { height: 0, opacity: 0 }}
                                      transition={detailTransition}
                                    >
                                      <div className="d-flex flex-wrap gap-2 align-items-center justify-content-between">
                                        <small className="text-muted schedule-detail-note">
                                          {appt.notes || 'Sem observações'}
                                        </small>

                                        <div className="d-flex flex-wrap gap-2">
                                          {isTodaySelected && ['agendado', 'confirmado'].includes(appt.status) && (
                                            <button
                                              className="btn btn-sm btn-outline-success schedule-touch-btn"
                                              onClick={() => handleAddToWaitingLine(appt)}
                                              disabled={addingPatientId === appt._id}
                                            >
                                              {addingPatientId === appt._id ? 'Adicionando...' : 'Add à Fila de espera'}
                                            </button>
                                          )}

                                          {acoesDaAgenda(appt)}
                                        </div>
                                      </div>
                                    </motion.div>
                                  )}
                                </AnimatePresence>
                              </td>
                            </tr>
                          </Fragment>
                        );
                      })}
                    </tbody>
                    </table>
                  </div>

                  <div className="d-md-none schedule-mobile-list">
                    {appointments.map((appt, index) => {
                      const horaFormatada = horaDaAgenda.format(new Date(appt.appointmentDate));

                      const statusMeta = getStatusBadgeMeta(appt.status);
                      const isExpanded = expandedAppointmentId === appt._id;

                      return (
                        <motion.article
                          className="schedule-mobile-item"
                          key={`mobile-${appt._id}`}
                          initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ ...listTransition, delay: prefersReducedMotion ? 0 : index * 0.04 }}
                        >
                          <div className="schedule-mobile-top">
                            <strong className="schedule-mobile-time">{horaFormatada}</strong>
                            <AnimatePresence mode="wait" initial={false}>
                              <motion.span
                                key={`mobile-${appt._id}-${appt.status}`}
                                className={`badge ${statusMeta.className}`}
                                initial={prefersReducedMotion ? false : { opacity: 0, y: 4 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4 }}
                                transition={detailTransition}
                              >
                                {statusMeta.label}
                              </motion.span>
                            </AnimatePresence>
                          </div>

                          <div className="schedule-mobile-patient">{appt.patientId?.name || 'Paciente Não Identificado'}</div>
                          <DadosAtendimento atendimento={appt} prontuario={prontuarioDo(appt)} resultado={resultadoRealizacao[appt._id]} />
                          {appt.profissionalNome && <small className="d-block text-muted">{appt.profissionalNome}</small>}
                          <small className="text-muted d-block">{appt.notes || 'Sem observações'}</small>

                          <button
                            className="btn btn-outline-secondary schedule-touch-btn w-100 mt-3"
                            onClick={() => toggleDetails(appt._id)}
                            aria-expanded={isExpanded}
                            aria-controls={`appointment-mobile-details-${appt._id}`}
                          >
                            {isExpanded ? 'Fechar detalhes' : 'Abrir detalhes e ações'}
                          </button>

                          <AnimatePresence initial={false}>
                            {isExpanded && (
                              <motion.div
                                id={`appointment-mobile-details-${appt._id}`}
                                className="schedule-mobile-details"
                                initial={prefersReducedMotion ? false : { height: 0, opacity: 0 }}
                                animate={{ height: 'auto', opacity: 1 }}
                                exit={prefersReducedMotion ? undefined : { height: 0, opacity: 0 }}
                                transition={detailTransition}
                              >
                                {isTodaySelected && ['agendado', 'confirmado'].includes(appt.status) && (
                                  <button
                                    className="btn btn-outline-success schedule-touch-btn w-100"
                                    onClick={() => handleAddToWaitingLine(appt)}
                                    disabled={addingPatientId === appt._id}
                                  >
                                    {addingPatientId === appt._id ? 'Adicionando...' : 'Add à Fila de espera'}
                                  </button>
                                )}

                                {acoesDaAgenda(appt, true)}
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </motion.article>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </motion.div>
        </div>
      </div>

      {appointmentToReschedule && (
        <RescheduleAppointmentDialog
          appointment={appointmentToReschedule}
          consultarProfissional={podeEscolherProfissional || appointmentToReschedule.profissionalId === userId}
          onClose={() => setAppointmentToReschedule(null)}
          onRescheduled={atualizarAgenda}
        />
      )}
    </div>
  );
};

export default ClinicSchedule;
