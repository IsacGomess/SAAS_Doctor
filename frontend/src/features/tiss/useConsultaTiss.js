import { useCallback, useEffect, useState } from 'react';

export function useConsultaTiss(consultar, habilitada = true) {
  const [versao, alterarVersao] = useState(0);
  const [resposta, setResposta] = useState(null);
  const recarregar = useCallback(() => alterarVersao(valor => valor + 1), []);
  const atual = resposta?.versao === versao && resposta?.consultar === consultar;

  useEffect(() => {
    if (!habilitada) return;
    const controller = new AbortController();
    consultar(controller.signal).then(
      dados => { if (!controller.signal.aborted) setResposta({ versao, consultar, dados, erro: null }); },
      erro => { if (!controller.signal.aborted) setResposta({ versao, consultar, dados: null, erro }); }
    );
    return () => controller.abort();
  }, [consultar, habilitada, versao]);

  return {
    carregando: habilitada && !atual,
    dados: habilitada && atual ? resposta.dados : null,
    erro: habilitada && atual ? resposta.erro : null,
    recarregar,
    versao
  };
}
