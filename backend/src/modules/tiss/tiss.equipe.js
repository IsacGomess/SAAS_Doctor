const { z } = require('zod');
const { conselhos, ufs, numeroRegistroParaTiss, cboProfissional, cboVigente } = require('../users/user.credenciais.js');

const grauParticipacao = /^(?:0\d|1[0-3])$/;
const codigoCredenciado = z.string().trim().min(1).max(14).refine(valor =>
  valor !== '99999999999999' && !/[^\x20-\x7e\xa0-\xff]/.test(valor));
const cpfExecutante = z.string().trim().regex(/^\d{11}$/).refine(valor => {
  if (/^(\d)\1{10}$/.test(valor)) return false;
  return [9, 10].every(tamanho => {
    const soma = [...valor.slice(0, tamanho)].reduce((total, digito, i) => total + Number(digito) * (tamanho + 1 - i), 0);
    return (soma * 10 % 11) % 10 === Number(valor[tamanho]);
  });
});
const modalidadesHonorarios = ['identificacao', 'individual', 'equipe'];
const camposProfissional = 'name conselhoProfissional registroProf numeroRegistroProfissional conselhoUf cboTiss';

function credencial(profissional, cbo, dominios = { conselhos, ufs }) {
  if (!profissional) return null;
  const conselho = dominios.conselhos[profissional.conselhoProfissional?.toUpperCase().trim()];
  const uf = dominios.ufs[profissional.conselhoUf?.toUpperCase().trim()];
  const nome = profissional.name;
  const numeroConselho = numeroRegistroParaTiss(profissional);
  return conselho && uf && nome?.trim() && nome.length <= 70 && numeroConselho && cbo
    ? { nome, conselho, numeroConselho, uf, cbo } : null;
}

async function prepararEquipe({ dataRealizacao, origem, snapshot, complemento, tarifa, credenciamentos = [], credenciamentosConvenio = [],
  identificacaoExecutante, buscarProfissional, cbos, pendencia, informar }) {
  const executanteId = origem?.executanteId && String(origem.executanteId);
  const participantes = [...(complemento?.equipe ?? [])];
  const modo = tarifa.honorarios;
  if ((modo || participantes.length) && executanteId && !participantes.some(item => item.profissionalId === executanteId)) {
    participantes.push({ profissionalId: executanteId });
  }
  if (modo && !participantes.length) return pendencia('TISS_EXECUTANTE_NA_EQUIPE', 'equipe');

  if (!participantes.length && executanteId) informar({ profissionalId: executanteId, semIdentificacaoNaTarifa: true });

  const equipe = [];
  let invalida = false;
  for (const item of participantes) {
    const { profissionalId } = item;
    const atual = await buscarProfissional(profissionalId);
    const registrado = profissionalId === executanteId ? snapshot : undefined;
    const profissional = { ...atual, ...Object.fromEntries(Object.entries(registrado ?? {}).filter(([, valor]) => valor?.trim())) };
    if (!Object.hasOwn(conselhos, profissional.conselhoProfissional?.trim().toUpperCase())) profissional.conselhoProfissional = atual?.conselhoProfissional;
    if (!Object.hasOwn(ufs, profissional.conselhoUf?.trim().toUpperCase())) profissional.conselhoUf = atual?.conselhoUf;
    if (!numeroRegistroParaTiss(profissional)) profissional.numeroRegistroProfissional = numeroRegistroParaTiss(atual);
    const cboValido = valor => cboProfissional.safeParse(valor).success && cboVigente(valor, dataRealizacao) && (!cbos || cbos.has(valor));
    const candidatos = [profissional.cboTiss?.trim(), atual?.cboTiss?.trim(), item.cbo];
    const cbo = candidatos.find(cboValido) || candidatos.find(Boolean);
    const vinculos = credenciamentos.filter(item => String(item.profissionalId) === profissionalId);
    const especifico = vinculos.find(item => item.codigoTuss === tarifa.codigoTuss);
    const doConvenio = credenciamentosConvenio.find(item => String(item.profissionalId) === profissionalId);
    const usarCpf = identificacaoExecutante === 'cpf';
    const cpf = usarCpf ? cpfExecutante.safeParse(doConvenio?.cpf).data : undefined;
    const codigoPrestador = usarCpf ? undefined : [item.codigoPrestador, especifico?.codigoPrestador,
      vinculos.find(item => !item.codigoTuss)?.codigoPrestador, doConvenio?.codigoPrestador]
      .find(valor => codigoCredenciado.safeParse(valor).success);
    // Organizacional 62.9: honorários discriminados requerem o papel documentado.
    const exigeGrau = modo === 'individual' || modo === 'equipe' || participantes.length > 1;
    const grauPart = item.grauPart || especifico?.grauPart || (modo && tarifa.grauPart);
    const dados = credencial(profissional, cbo);
    if (profissionalId === executanteId) {
      informar({ profissionalId, codigoPrestador, ...(cpf && { identificadoPorCpf: true }), cbo: cboValido(cbo) ? cbo : undefined, grauPart });
    }
    const falta = (code, campo) => { invalida = true; pendencia(code, campo, profissionalId, profissional.name); };
    if (usarCpf && !cpf) falta('TISS_CPF_EXECUTANTE_NECESSARIO', 'cpfExecutante');
    if (!usarCpf && !codigoPrestador) falta('TISS_CREDENCIAMENTO_EXECUTANTE_NECESSARIO', 'codigoPrestadorExecutante');
    if (exigeGrau && !grauPart) falta('TISS_GRAU_PARTICIPACAO_NECESSARIO', 'grauPart');
    if (!cbo) falta('TISS_CBO_EXECUTANTE_NECESSARIO', 'cboExecutante');
    else if (!cboValido(cbo)) {
      falta('TISS_CBO_EXECUTANTE_INCOMPATIVEL', 'cboExecutante');
    } else if (!dados) falta('TISS_REGISTRO_EXECUTANTE_NECESSARIO', 'equipe');
    if (dados) equipe.push({ ...dados, id: profissionalId, ...(usarCpf ? { cpf } : { codigoPrestador }), grauPart });
  }
  return invalida ? null : equipe;
}

module.exports = { cpfExecutante, credencial, camposProfissional, prepararEquipe, grauParticipacao, codigoCredenciado, modalidadesHonorarios };
