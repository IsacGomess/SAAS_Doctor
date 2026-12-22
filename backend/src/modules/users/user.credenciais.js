const { z } = require('zod');
const { versao, termos } = require('../tiss/tiss.cbo.json');
const cboProfissional = z.string().trim().regex(/^\d{6}$/, 'Informe seis dígitos.').refine(
  codigo => codigo !== '999999' && Object.hasOwn(termos, codigo), 'Selecione uma ocupação da tabela TUSS 24.');
const normalizar = texto => texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const descricaoCbo = codigo => Object.hasOwn(termos, codigo) ? termos[codigo][0] : null;

function cboVigente(codigo, data) {
  const termo = termos[codigo];
  return termo && data >= termo[1] && (!termo[2] || data <= termo[2]);
}

function pesquisarCbos(q, data) {
  const texto = normalizar(q);
  return {
    versao,
    ...(texto !== '999999' && /^\d{6}$/.test(texto) && { descricaoExata: descricaoCbo(texto) }),
    itens: Object.entries(termos).filter(([codigo, [nome]]) =>
      codigo !== '999999' && cboVigente(codigo, data) &&
      (codigo.startsWith(texto) || normalizar(nome).includes(texto)))
      .slice(0, 30).map(([codigo, [nome]]) => ({ codigo, nome }))
  };
}

const conselhos = Object.freeze({
    CRESS: '01', COREN: '02', CRF: '03', CREFONO: '04', CREFITO: '05', CRM: '06', CRN: '07',
    CRO: '08', CRP: '09', CRBIO: '11', CRBM: '12', CREF: '13', CRMV: '14', CRTR: '15'
});
const ufs = Object.freeze({
    RO: '11', AC: '12', AM: '13', RR: '14', PA: '15', AP: '16', TO: '17', MA: '21', PI: '22',
    CE: '23', RN: '24', PB: '25', PE: '26', AL: '27', SE: '28', BA: '29', MG: '31', ES: '32',
    RJ: '33', SP: '35', PR: '41', SC: '42', RS: '43', MS: '50', MT: '51', GO: '52', DF: '53'
});

function numeroRegistroParaTiss(user) {
    const numero = user?.numeroRegistroProfissional?.trim() || user?.registroProf?.trim();
    return numero && numero.length <= 15 && !/[\x00-\x1f\x7f]/.test(numero) ? numero : null;
}

function atualizarRegistro(entrada) {
    if (Object.hasOwn(entrada, 'numeroRegistroProfissional')) {
        const numero = entrada.numeroRegistroProfissional || null;
        return { numeroRegistroProfissional: numero, registroProf: numero };
    }
    if (Object.hasOwn(entrada, 'registroProf')) {
        const registro = entrada.registroProf || null;
        return { registroProf: registro, numeroRegistroProfissional: numeroRegistroParaTiss({ registroProf: registro }) };
    }
    return {};
}

module.exports = { cboProfissional, normalizar, descricaoCbo, pesquisarCbos, cboVigente, conselhos, ufs, numeroRegistroParaTiss, atualizarRegistro };
