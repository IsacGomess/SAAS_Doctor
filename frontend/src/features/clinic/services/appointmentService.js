import api from "../../../services/api"; // Ajuste o caminho para a sua instância do axios

// ✅ Exportação nomeada idêntica ao que o componente espera
export const createAppointment = async (appointmentData) => {
  const response = await api.post("/api/appointments/create", appointmentData);
  return response.data;
};

export const getAppointments = async (date, signal) => {
  const response = await api.get('/api/appointments/list', { params: { date }, signal });
  return response.data.appointments || [];
};

export const getAppointmentAvailability = async (date, profissionalId, signal) => {
  const response = await api.get('/api/appointments/disponibilidade', { params: { date, profissionalId }, signal });
  return response.data;
};

export const rescheduleAppointment = async (appointmentId, appointmentDate) => {
  const response = await api.patch(`/api/appointments/${appointmentId}/reschedule`, { appointmentDate });
  return response.data;
};

export const updateAppointmentStatus = async (appointmentId, status, { estornarExecucaoId, horarioRealizado } = {}) => {
  const response = await api.patch(`/api/appointments/${appointmentId}/status`, { status, estornarExecucaoId, horarioRealizado });
  return response.data;
};
