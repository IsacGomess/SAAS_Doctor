function abrirFaturamentoPeloMenu(clicar) {
  return clicar('Faturamento TISS', 'a[href="/dashboard/faturamento-tiss"]', { papelAlvo: 'link' });
}

async function verificarListasIsoladas({ clicar, ver, verificarRota }) {
  await clicar('Pacientes', 'a[href="/dashboard/patients"]', {
    papelAlvo: 'link',
    resposta: { metodo: 'GET', caminho: /^\/api\/patients\/list$/, status: 200 }
  });
  await verificarRota('/dashboard/patients');
  await ver('Nenhum paciente encontrado');

  await abrirFaturamentoPeloMenu(clicar);
  await verificarRota('/dashboard/faturamento-tiss');
  await clicar('Lotes', 'button[aria-controls="tiss-painel-lotes"]', {
    papelAlvo: 'tab',
    resposta: { metodo: 'GET', caminho: /^\/api\/tiss\/lotes$/, status: 200 }
  });
  await ver('Nenhum lote gerado');
}

module.exports = { abrirFaturamentoPeloMenu, verificarListasIsoladas };
