const { z } = require('zod');

const hora = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Informe o horário no formato HH:mm.');
const minutoDoDia = valor => Number(valor.slice(0, 2)) * 60 + Number(valor.slice(3));

const faixa = z.strictObject({
    diaSemana: z.number().int().min(0).max(6),
    inicio: hora,
    fim: hora
}).refine(({ inicio, fim }) => inicio < fim, {
    path: ['fim'], message: 'O fim deve ser posterior ao início.'
});

const horariosTrabalhoSchema = z.array(faixa)
    .transform(faixas => [...faixas].sort((a, b) => a.diaSemana - b.diaSemana || a.inicio.localeCompare(b.inicio)))
    .refine(faixas => faixas.every((atual, i) => {
        const anterior = faixas[i - 1];
        return !anterior || anterior.diaSemana !== atual.diaSemana || anterior.fim <= atual.inicio;
    }), 'Remova horários sobrepostos no mesmo dia.')
    .nullable();

module.exports = { horariosTrabalhoSchema, minutoDoDia };
