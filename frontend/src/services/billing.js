import api from './api';
import { compartilharEmCurso } from './requisicaoEmCurso.js';

export async function createCheckout(plan) {
  const res = await api.post('/api/billing/checkout', { plan });
  return res.data;
}

async function consultarAssinatura(config) {
  const res = await api.get('/api/billing/subscription', config);
  return res.data;
}

const consultarAssinaturaEmCurso = compartilharEmCurso(consultarAssinatura);

export function getSubscription(config) {
  return config === undefined ? consultarAssinaturaEmCurso() : consultarAssinatura(config);
}

export async function confirmCheckout(config) {
  const res = await api.post('/api/billing/checkout/confirm', {}, config);
  return res.data;
}

export async function openPortal() {
  const res = await api.post('/api/billing/portal');
  return res.data;
}
