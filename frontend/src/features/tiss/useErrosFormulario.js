import { useId, useState } from 'react';

function valorFormatado(valor) {
  return /^\d{4}-\d{2}-\d{2}$/.test(valor) ? valor.split('-').reverse().join('/') : valor;
}

export function mensagemValidacaoNativa(controle) {
  const { validity, min, max, maxLength, minLength, localName, dataset } = controle;
  if (validity.valueMissing) return localName === 'select' ? 'Selecione uma opção.' : 'Preencha este campo.';
  if (validity.rangeUnderflow) return `Informe um valor a partir de ${valorFormatado(min)}.`;
  if (validity.rangeOverflow) return `Informe um valor até ${valorFormatado(max)}.`;
  if (validity.tooLong) return `Use até ${maxLength} caracteres.`;
  if (validity.tooShort) return `Use pelo menos ${minLength} caracteres.`;
  return dataset?.mensagemValidacao || 'Confira o formato do valor informado.';
}

export function camposDaFalha(falha, nomes) {
  const resposta = falha?.response?.data;
  return Object.fromEntries(Object.entries(nomes).flatMap(([origem, destino]) => {
    const dados = origem.split('.').reduce((valor, chave) => valor?.[chave], resposta?.errors ?? resposta?.campos);
    const mensagem = typeof dados === 'string' ? dados : (dados?._errors ?? dados)?.[0];
    return typeof mensagem === 'string' && mensagem ? [[destino, mensagem]] : [];
  }));
}

export function useErrosFormulario() {
  const id = useId();
  const [campos, definirCampos] = useState({});
  const idErro = nome => `${id}-${nome}-erro`;

  function campo(nome, formato) {
    return {
      'data-campo-formulario': nome,
      'data-mensagem-validacao': formato,
      'aria-invalid': campos[nome] ? true : undefined,
      'aria-describedby': campos[nome] ? idErro(nome) : undefined
    };
  }

  function onInvalidCapture(evento) {
    const controle = evento.target;
    const nome = controle.dataset?.campoFormulario;
    if (!nome) return;
    evento.preventDefault();
    definirCampos(atual => ({ ...atual, [nome]: mensagemValidacaoNativa(controle) }));
  }

  function limparCampo(nome) {
    definirCampos(atual => {
      if (!atual[nome]) return atual;
      const proximos = { ...atual };
      delete proximos[nome];
      return proximos;
    });
  }

  function onChangeCapture(evento) {
    const nome = evento.target.dataset?.campoFormulario;
    if (nome) limparCampo(nome);
  }

  return {
    campo, campos, idErro, definirCampos,
    resumo: Object.keys(campos).length ? 'Confira os campos destacados e tente novamente.' : '',
    limpar: () => definirCampos({}), limparCampo,
    formProps: { onInvalidCapture, onChangeCapture }
  };
}
