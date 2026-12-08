const fusoAgenda = 'America/Recife';
const dataAgenda = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeZone: fusoAgenda });
const horaAgenda = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: fusoAgenda });

export const formatarDataAgenda = dia => dataAgenda.format(new Date(dia + 'T12:00:00Z'));
export function formatarHoraAgenda(valor) {
  if (!valor) return '--:--';
  const data = new Date(valor);
  return Number.isNaN(data.getTime()) ? '--:--' : horaAgenda.format(data);
}

export const acoesAgendaHoje = [
  { status: 'confirmado', rotulo: 'Confirmar', cor: 'success' },
  { status: 'cancelado', rotulo: 'Cancelar Agendamento', cor: 'danger' }
];
