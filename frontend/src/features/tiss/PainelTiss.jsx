import { useEffect, useRef } from 'react';

export function Icone({ nome }) {
  return <i className={'bi bi-' + nome} aria-hidden="true" />;
}

export function Aviso({ tom = 'info', children }) {
  return <div className={'tiss-aviso tiss-' + tom} role={tom === 'erro' ? 'alert' : 'status'}>
    <Icone nome={tom === 'erro' ? 'exclamation-circle' : tom === 'sucesso' ? 'check-circle' : 'info-circle'} />
    <div>{children}</div>
  </div>;
}

export function Estado({ titulo, children, acao, icone = 'inbox', carregando = false }) {
  return <div className="tiss-estado" role={carregando ? 'status' : undefined} aria-busy={carregando}>
    <span className="tiss-estado-icone">
      {carregando ? <span className="spinner-border spinner-border-sm" aria-hidden="true" /> : <Icone nome={icone} />}
    </span>
    <h3>{titulo}</h3>
    {children && <p>{children}</p>}
    {acao}
  </div>;
}

export function Drawer({ titulo, contexto, children, rodape, fechar, ocupado = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialogo = ref.current;
    const origem = document.activeElement;
    dialogo.showModal();
    dialogo.querySelector('button').focus();
    return () => {
      dialogo.close();
      if (origem instanceof HTMLElement && origem.isConnected) origem.focus();
    };
  }, []);

  return <dialog ref={ref} className="tiss-drawer" aria-labelledby="tiss-drawer-titulo"
    onCancel={evento => { evento.preventDefault(); if (!ocupado) fechar(); }}>
    <header className="tiss-drawer-topo">
      <div>
        {contexto && <small>{contexto}</small>}
        <h2 id="tiss-drawer-titulo">{titulo}</h2>
      </div>
      <button type="button" className="tiss-acao tiss-icone" aria-label="Fechar conferência" onClick={fechar} disabled={ocupado}>
        <Icone nome="x-lg" />
      </button>
    </header>
    <div className="tiss-drawer-corpo">{children}</div>
    {rodape && <footer className="tiss-drawer-rodape">{rodape}</footer>}
  </dialog>;
}
