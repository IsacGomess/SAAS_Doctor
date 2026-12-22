const { z } = require('zod');
const { dataCalendario } = require('./tiss.models.js');
const { ErroTiss } = require('./tiss.service.js');

const id = z.string().regex(/^[a-f0-9]{24}$/i).transform(value => value.toLowerCase());
const codigo = z.string().trim().min(1).max(64).refine(value => !/[\/\\\x00-\x1f\x7f]/.test(value) && value !== '.' && value !== '..');
const requestId = z.uuid().transform(value => value.toLowerCase());
const dia = z.string().refine(dataCalendario);
const pagina = z.strictObject({
  cursor: id.optional(),
  limite: z.string().regex(/^(?:[1-9]|[1-4]\d|50)$/).transform(Number).default(25)
});

function validar(schema, value) {
  const resultado = schema.safeParse(value);
  if (!resultado.success) throw new ErroTiss(400, 'TISS_ENTRADA_INVALIDA', 'Confira os dados da solicitação.');
  return resultado.data;
}

function leitura(res, data) {
  res.json({ success: true, data });
}

function escrita(res, { criado, dados }) {
  res.status(criado ? 201 : 200).json({ success: true, data: dados });
}

module.exports = { id, codigo, requestId, dia, pagina, validar, leitura, escrita };
