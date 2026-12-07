import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarCsrfEmMemoria } from '../src/services/csrfEmMemoria.js';
import { compartilharEmCurso, reiniciarLeiturasDaSessao } from '../src/services/requisicaoEmCurso.js';

test('quatro inicializações simultâneas consultam uma vez usuário, clínica, assinatura e CSRF', async () => {
    const chamadas = { usuario: 0, clinica: 0, assinatura: 0, csrf: 0 };
    const consultar = chave => async () => { chamadas[chave]++; return chave; };
    const inicializar = (usuario, clinica, assinatura, carregarCsrf) => Promise.all(
        Array.from({ length: 4 }, async () => {
            await Promise.all([assinatura(), (async () => {
                await usuario();
                await clinica();
                await carregarCsrf();
            })()]);
        })
    );
    await inicializar(consultar('usuario'), consultar('clinica'), consultar('assinatura'), consultar('csrf'));
    assert.deepEqual(chamadas, { usuario: 4, clinica: 4, assinatura: 4, csrf: 4 });
    for (const chave of Object.keys(chamadas)) chamadas[chave] = 0;

    const usuario = compartilharEmCurso(consultar('usuario'));
    const clinica = compartilharEmCurso(consultar('clinica'));
    const assinatura = compartilharEmCurso(consultar('assinatura'));
    const csrf = criarCsrfEmMemoria(consultar('csrf'));
    await inicializar(usuario, clinica, assinatura, csrf.carregar);
    assert.deepEqual(chamadas, { usuario: 1, clinica: 1, assinatura: 1, csrf: 1 });
    await Promise.all([usuario(), clinica(), assinatura(), csrf.carregar()]);
    assert.deepEqual(chamadas, { usuario: 2, clinica: 2, assinatura: 2, csrf: 1 });
});

test('uma leitura expirada ou de outra sessão não é compartilhada com a nova sessão', async () => {
    const anterior = Promise.withResolvers();
    let chamadas = 0;
    const ler = compartilharEmCurso(async () => {
        chamadas++;
        if (chamadas === 1) return anterior.promise;
        if (chamadas === 2) throw new Error('Falha transitória');
        return 'nova sessão';
    });
    const pendente = ler();
    await Promise.resolve();
    reiniciarLeiturasDaSessao();
    await assert.rejects(ler(), /Falha transitória/);
    anterior.resolve('sessão anterior');
    assert.equal(await pendente, 'sessão anterior');
    assert.equal(await ler(), 'nova sessão');
    assert.equal(chamadas, 3);
});

test('o CSRF ignorado após trocar de sessão não sobrescreve o token do novo login', async () => {
    const anterior = Promise.withResolvers();
    let chamadas = 0;
    const csrf = criarCsrfEmMemoria(() => ++chamadas === 1 ? anterior.promise : 'token novo');
    const pendente = csrf.carregar();
    await Promise.resolve();
    csrf.limpar();
    assert.equal(await csrf.carregar(), 'token novo');
    anterior.resolve('token antigo');
    assert.equal(await pendente, null);
    assert.equal(csrf.ler(), 'token novo');
});

test('renovações concorrentes de CSRF compartilham uma única nova consulta e falhas são recuperáveis', async () => {
    let chamadas = 0;
    const csrf = criarCsrfEmMemoria(() => {
        chamadas++;
        if (chamadas === 2) throw new Error('Erro temporário');
        return 'token ' + chamadas;
    });
    assert.equal(await csrf.carregar(), 'token 1');
    assert.deepEqual(await Promise.all([csrf.carregar({ renovar: true }), csrf.carregar({ renovar: true })]), [null, null]);
    assert.equal(csrf.ler(), null);
    assert.equal(await csrf.carregar(), 'token 3');
    assert.equal(chamadas, 3);
});
