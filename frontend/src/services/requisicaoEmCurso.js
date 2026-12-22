let sessao = 0;

export function reiniciarLeiturasDaSessao() {
    sessao++;
}

// Compartilha somente requisições simultâneas. A próxima leitura volta ao servidor.
export function compartilharEmCurso(executar) {
    let atual;
    return () => {
        if (atual?.sessao === sessao) return atual.promessa;
        const leitura = { sessao };
        leitura.promessa = Promise.resolve().then(executar).finally(() => {
            if (atual === leitura) atual = undefined;
        });
        atual = leitura;
        return leitura.promessa;
    };
}
