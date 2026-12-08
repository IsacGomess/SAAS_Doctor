import { dataBR, nomeAtendimento } from '../../tiss/selecaoTiss';

export function ResumoAtendimento({ atendimento }) {
  const { convenio, saldo } = atendimento;
  return <div className="mb-3 rounded border bg-light p-3">
    <strong className="d-block">{nomeAtendimento(convenio)}</strong>
    <small className="d-block text-muted">Atendimento em {dataBR(atendimento.data)} às {
      new Date(atendimento.horario).toLocaleTimeString('pt-BR', { timeZone: 'America/Recife', hour: '2-digit', minute: '2-digit' })
    }</small>
    {saldo && <small className="d-flex flex-wrap gap-2 mt-1" aria-label="Saldo da autorização por procedimento">
      <span>Autorizadas: {saldo.autorizadas}</span>
      <span>Agendadas: {saldo.agendadas}</span>
      <span>Realizadas na autorização: {saldo.realizadas}</span>
      <span>Restantes: {saldo.disponiveis}</span>
      <span>A faturar: {saldo.realizadas - saldo.faturadas}</span>
      <span>Faturadas: {saldo.faturadas}</span>
    </small>}
    {convenio?.exigeAutorizacao && !saldo && <small className="d-block text-muted">Saldo da autorização indisponível.</small>}
  </div>;
}
