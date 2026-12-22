import { useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { erroTiss } from './selecaoTiss';

const calendario = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Recife', year: 'numeric', month: '2-digit', day: '2-digit'
});
export const diaTiss = (data = new Date()) => calendario.format(data);

export function useCapacidadesTiss() {
  return useOutletContext()?.contextoTiss?.dados?.capacidades ?? [];
}

export function versoesAtuais(registros) {
  const atuais = new Map();
  for (const registro of registros) {
    if (registro.codigo && (!atuais.has(registro.codigo) || registro.versao > atuais.get(registro.codigo).versao)) {
      atuais.set(registro.codigo, registro);
    }
  }
  return [...atuais.values()];
}

export function useGravacaoTiss() {
  const tentativa = useRef(null);
  const emCurso = useRef(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');
  async function gravar(entrada, enviar) {
    if (emCurso.current) return null;
    const impressao = JSON.stringify(entrada);
    if (tentativa.current?.impressao !== impressao) {
      tentativa.current = { impressao, requestId: crypto.randomUUID() };
    }
    emCurso.current = true;
    setOcupado(true);
    setErro('');
    try {
      const resultado = await enviar({ ...entrada, requestId: tentativa.current.requestId });
      tentativa.current = null;
      return resultado;
    } catch (falha) {
      setErro(erroTiss(falha, 'Não foi possível gravar. Confira os dados e tente novamente.'));
      return null;
    } finally {
      emCurso.current = false;
      setOcupado(false);
    }
  }
  return { gravar, ocupado, erro };
}
