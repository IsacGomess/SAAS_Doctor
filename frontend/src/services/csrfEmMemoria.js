export function criarCsrfEmMemoria(buscarToken) {
    let token = null;
    let pendente = null;

    function carregar({ renovar = false } = {}) {
        if (pendente) return pendente;
        if (!renovar && token) return Promise.resolve(token);
        const tentativa = Promise.resolve().then(buscarToken).catch(() => null).then(valor => {
            if (pendente !== tentativa) return null;
            pendente = null;
            token = valor || null;
            return token;
        });
        pendente = tentativa;
        return tentativa;
    }

    function limpar() {
        pendente = null;
        token = null;
    }

    return { carregar, limpar, ler: () => token };
}
