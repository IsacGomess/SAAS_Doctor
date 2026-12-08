import api from '../../../services/api';

export const getDashboardSummary = async signal => {
  const response = await api.get('api/reports/dashboard-summary', { signal });
  return response.data;
};
