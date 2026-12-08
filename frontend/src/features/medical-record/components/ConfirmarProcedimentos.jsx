import { useCallback, useState } from 'react';
import { Aviso, Drawer, Estado } from '../../tiss/PainelTiss';
import { diaTiss } from '../../tiss/operacaoTiss';
import { confirmarExecucao, consultarExecucaoClinica } from '../../tiss/tissApi';
import { codigoErro, dataBR, erroTiss } from '../../tiss/selecaoTiss';
import { useConsultaTiss } from '../../tiss/useConsultaTiss';
import { ErroAcao, ErroCampo } from '../../tiss/ErrosFormulario';
import { useErrosFormulario } from '../../tiss/useErrosFormulario';
import { getAppointments } from '../../clinic/services/appointmentService';
import { consultarAtendimentosClinicos } from '../services/medicalRecordService';
import { ResumoAtendimento } from './ResumoAtendimento';
import '../../tiss/FaturamentoTiss.css';

const horaCompleta = hora => hora.length === 5 ? `${hora}:00` : hora;
const itemVazio = { codigoTuss: '', horaInicial: '', horaFinal: '' };
const camposDaExecucao = {
  EXECUCAO_DATA_FUTURA: 'dataRealizacao',
  EXECUCAO_DATA_APOS_ASSINATURA: 'dataRealizacao',
  EXECUCAO_AGENDAMENTO_INCOMPATIVEL: 'agendamentoId',
  EXECUCAO_MODALIDADE_INCOMPATIVEL: 'agendamentoId',
  EXECUCAO_AGENDAMENTO_JA_VINCULADO: 'agendamentoId'
};

export function ConfirmarProcedimentos({ pacienteId, evolucao, atendimentoInicial, imprimir, aoConfirmar, fechar }) {
  const vinculo = evolucao.agendamentoId ?? atendimentoInicial?.id;
  const [diaEscolhido, setDiaEscolhido] = useState(diaTiss(new Date(evolucao.signingRecord.completedAt)));
  const [agendamentoEscolhido, setAgendamentoId] = useState('');
  const [modalidadeEscolhida, setModalidadeEscolhida] = useState(null);
  const [itensInformados, setItens] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');
  const validacao = useErrosFormulario();
  const [confirmacao, setConfirmacao] = useState(null);
  const buscarAtendimento = useCallback(signal => consultarAtendimentosClinicos(pacienteId, vinculo, signal), [pacienteId, vinculo]);
  const consultaAtendimento = useConsultaTiss(buscarAtendimento, Boolean(vinculo && !atendimentoInicial));
  const atendimento = atendimentoInicial ?? consultaAtendimento.dados;
  const data = atendimento?.data ?? diaEscolhido;
  const agendamentoId = vinculo ?? agendamentoEscolhido;
  const carregar = useCallback(signal => consultarExecucaoClinica(pacienteId, evolucao._id, signal), [pacienteId, evolucao._id]);
  const carregarAgenda = useCallback(signal => getAppointments(data, signal), [data]);
  const existente = useConsultaTiss(carregar);
  const agenda = useConsultaTiss(carregarAgenda, !vinculo && Boolean(data));
  const registro = confirmacao ?? existente.dados;
  const autor = String(evolucao.belongsTo?._id ?? evolucao.belongsTo);
  const compativeis = agenda.dados?.filter(item => item.status !== 'cancelado' &&
    String(item.patientId?._id ?? item.patientId) === pacienteId &&
    String(item.profissionalId?._id ?? item.profissionalId) === autor) ?? [];
  const agendado = vinculo ? atendimento : compativeis.find(item => item._id === agendamentoId);
  const modalidade = modalidadeEscolhida ?? (agendado?.convenio ? 'convenio' : 'particular');
  const itens = itensInformados ?? [{ ...itemVazio, codigoTuss: agendado?.convenio?.codigoTuss ?? '' }];

  async function enviar(evento) {
    evento.preventDefault();
    if (ocupado || (agendamentoId && !agendado)) return;
    setOcupado(true);
    setErro('');
    validacao.limpar();
    try {
      const resultado = await confirmarExecucao(pacienteId, evolucao._id, {
        modalidade, dataRealizacao: data, ...(agendado && { agendamentoId }),
        itens: itens.map(item => ({
          codigoTuss: item.codigoTuss,
          ...(item.horaInicial && { horaInicial: horaCompleta(item.horaInicial) }),
          ...(item.horaFinal && { horaFinal: horaCompleta(item.horaFinal) })
        }))
      });
      setConfirmacao(resultado);
      aoConfirmar?.();
    } catch (falha) {
      const mensagem = erroTiss(falha, 'Confira os procedimentos e tente confirmar novamente. A evolução assinada está salva.');
      const campo = camposDaExecucao[codigoErro(falha)];
      if (campo) validacao.definirCampos({ [campo]: mensagem });
      setErro(mensagem);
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
      {registro.encaminhamento?.pendencias.length > 0 && <Aviso>
        A execução clínica está registrada. Pendências de faturamento
        <ul className="mb-0">{registro.encaminhamento.pendencias.map(mensagem => <li key={mensagem}>{mensagem}</li>)}</ul>
      </Aviso>}
      {registro.encaminhamento?.pendencias.length === 0 && <Aviso tom="sucesso">Sessão encaminhada ao Faturamento TISS.</Aviso>}
    </>}
    {imprimir && <button type="button" className="tiss-link mb-3" onClick={imprimir}>Imprimir evolução assinada</button>}
    {!registro && consultaAtendimento.carregando && <Estado titulo="Carregando atendimento vinculado" carregando />}
    {!registro && consultaAtendimento.erro && <Aviso tom="erro">
      O atendimento vinculado está indisponível. A evolução assinada permanece salva.
      <button type="button" className="tiss-link ms-2" onClick={consultaAtendimento.recarregar}>Tentar novamente</button>
    </Aviso>}
    {!registro && !existente.carregando && !existente.erro && (!vinculo || atendimento) &&
    <form {...validacao.formProps} onSubmit={enviar} aria-busy={ocupado}>
      {atendimento && <ResumoAtendimento atendimento={atendimento} />}
      {!vinculo && <fieldset className="tiss-grade-form border-0 p-0 mb-3" disabled={ocupado}>
        <label className="tiss-campo">Data de realização<input aria-label="Data de realização" type="date" value={data} required
          max={diaTiss(new Date(evolucao.signingRecord.completedAt))}
          {...validacao.campo('dataRealizacao')}
          onChange={e => { setDiaEscolhido(e.target.value); setAgendamentoId(''); validacao.limparCampo('agendamentoId'); }} />
          <ErroCampo validacao={validacao} campo="dataRealizacao" />
        </label>
        <label className="tiss-campo">Modalidade<select value={modalidade} onChange={e => setModalidadeEscolhida(e.target.value)}>
          <option value="particular">Particular</option><option value="convenio">Convênio</option>
        </select></label>
        <label className="tiss-campo">Agendamento<select aria-label="Agendamento" value={agenda.carregando ? '' : agendamentoId}
          {...validacao.campo('agendamentoId')}
          onChange={e => {
            setAgendamentoId(e.target.value);
            setModalidadeEscolhida(null);
            setItens(null);
          }}>
          <option value="">{agenda.carregando ? 'Consultando agenda…' : 'Sem vínculo com agenda'}</option>
          {compativeis.map(item => <option key={item._id} value={item._id}>
            {new Date(item.appointmentDate).toLocaleTimeString('pt-BR', { timeZone: 'America/Recife', hour: '2-digit', minute: '2-digit' })}
            {item.convenio ? ` · TUSS ${item.convenio.codigoTuss}` : ''}
          </option>)}
        </select><ErroCampo validacao={validacao} campo="agendamentoId" /></label>
      </fieldset>}
      {agenda.erro && <Aviso>A consulta da agenda falhou. Você pode confirmar a execução sem vinculá-la.</Aviso>}
      {agendamentoId && !agendado && !agenda.carregando && <Aviso>O agendamento informado está indisponível.
        <button type="button" className="tiss-link ms-2" onClick={() => {
          setAgendamentoId(''); validacao.limparCampo('agendamentoId');
        }}>Remover vínculo</button>
      </Aviso>}
      <fieldset className="tiss-regras" disabled={ocupado}>
        <legend>Procedimentos efetivamente realizados</legend>
        {itens.map((item, indice) => <div className="tiss-grade-form mb-2" key={indice}>
          {[
            ['codigoTuss', `Código TUSS ${indice + 1}`, { inputMode: 'numeric', pattern: '[0-9]{8}', maxLength: 8, required: true }],
            ['horaInicial', 'Hora inicial', { type: 'time', required: Boolean(item.horaFinal) }],
            ['horaFinal', 'Hora final', { type: 'time', min: item.horaInicial, required: Boolean(item.horaInicial) }]
          ].map(([chave, rotulo, atributos]) => <label className="tiss-campo" key={chave}>{rotulo}
            <input {...atributos} aria-label={rotulo} value={item[chave]}
              {...validacao.campo(`${chave}-${indice}`, chave === 'codigoTuss' ? 'Informe os oito dígitos do código TUSS.' : undefined)}
              onChange={e => {
                const valor = e.target.value;
                setItens(itens.map((linha, posicao) => posicao === indice ? { ...linha, [chave]: valor } : linha));
              }} />
            <ErroCampo validacao={validacao} campo={`${chave}-${indice}`} />
          </label>)}
        </div>)}
        <button type="button" className="tiss-acao" disabled={itens.length >= 100} onClick={() => setItens([...itens, itemVazio])}>Adicionar procedimento</button>
        {itens.length > 1 && <button type="button" className="tiss-acao ms-2" onClick={() => {
          for (const chave of Object.keys(itemVazio)) validacao.limparCampo(`${chave}-${itens.length - 1}`);
          setItens(itens.slice(0, -1));
        }}>Remover último</button>}
      </fieldset>
      <div className="tiss-form-acoes">
        <ErroAcao mensagem={erro || validacao.resumo || (agendamentoId && !agendado && !agenda.carregando
          ? 'Selecione um agendamento disponível ou remova o vínculo para confirmar a realização.' : '')} />
        <button type="button" className="tiss-acao" onClick={fechar} disabled={ocupado}>Cancelar</button>
        <button className="tiss-acao tiss-primaria" disabled={ocupado || (agendamentoId && !agendado)}>{ocupado ? 'Confirmando…' : 'Confirmar realização'}</button>
      </div>
    </form>}
  </Drawer>;
}
