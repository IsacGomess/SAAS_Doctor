const { minutoDoDia } = require('../users/user.horarios.js');

const fusoHorario = 'America/Recife';
const duracaoMinutos = 30;
const minutoMs = 60_000;
const calendario = new Intl.DateTimeFormat('en-CA', {
    timeZone: fusoHorario,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
});

function erroAgenda(statusCode, message) {
    return Object.assign(new Error(message), { statusCode });
}

function interpretarDataAgendamento(valor) {
    // O formato local já é usado pela agenda antiga. Datas com offset mantêm o instante informado.
    const semFuso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(valor);
    const data = new Date(semFuso ? valor + '-03:00' : valor);
    if (!Number.isFinite(data.getTime())) throw erroAgenda(400, 'Data de agendamento inválida.');
    return data;
}

function diaDaAgenda(data) {
    return calendario.format(data);
}

function comecoDoDia(dia) {
    return new Date(dia + 'T00:00:00-03:00');
}

function faixasDoDia(horariosTrabalho, dia) {
    const diaSemana = new Date(dia + 'T00:00:00Z').getUTCDay();
    return (horariosTrabalho ?? []).filter(faixa => faixa.diaSemana === diaSemana);
}

function intervalo(inicio, duracao = duracaoMinutos) {
    return { inicio, fim: new Date(inicio.getTime() + duracao * minutoMs) };
}

function estaNaJornada(horariosTrabalho, datas, duracao = duracaoMinutos) {
    if (!Array.isArray(horariosTrabalho)) return true;
    return datas.every(inicio => {
        const dia = diaDaAgenda(inicio);
        const comeco = comecoDoDia(dia).getTime();
        const { fim } = intervalo(inicio, duracao);
        return faixasDoDia(horariosTrabalho, dia).some(faixa =>
            inicio.getTime() >= comeco + minutoDoDia(faixa.inicio) * minutoMs &&
            fim.getTime() <= comeco + minutoDoDia(faixa.fim) * minutoMs);
    });
}

function calcularHorariosDisponiveis(horariosTrabalho, dia, agendamentos) {
    const comeco = comecoDoDia(dia).getTime();
    const ocupados = agendamentos.map(item => intervalo(
        item.appointmentDate, item.durationMinutes > 0 ? item.durationMinutes : duracaoMinutos
    ));
    const livres = [];
    for (const faixa of faixasDoDia(horariosTrabalho, dia)) {
        const limite = minutoDoDia(faixa.fim);
        for (let minuto = minutoDoDia(faixa.inicio); minuto + duracaoMinutos <= limite; minuto += duracaoMinutos) {
            const { inicio, fim } = intervalo(new Date(comeco + minuto * minutoMs));
            if (ocupados.some(ocupado => inicio < ocupado.fim && ocupado.inicio < fim)) continue;
            const hora = String(Math.floor(minuto / 60)).padStart(2, '0') + ':' + String(minuto % 60).padStart(2, '0');
            livres.push({ hora, appointmentDate: inicio.toISOString() });
        }
    }
    return livres;
}

// Em Mongo, somente intervalos ativos que de fato cruzam a faixa precisam retornar.
function cruzaIntervalo({ inicio, fim }) {
    const duracao = {
        $cond: [
            { $and: [{ $isNumber: '$durationMinutes' }, { $gt: ['$durationMinutes', 0] }] },
            '$durationMinutes', duracaoMinutos
        ]
    };
    return {
        appointmentDate: { $lt: fim },
        $expr: { $gt: [{ $add: ['$appointmentDate', { $multiply: [duracao, minutoMs] }] }, inicio] }
    };
}

module.exports = {
    fusoHorario, duracaoMinutos, minutoMs, erroAgenda, interpretarDataAgendamento, diaDaAgenda,
    comecoDoDia, intervalo, estaNaJornada, calcularHorariosDisponiveis, cruzaIntervalo
};
