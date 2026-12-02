import { Icone } from './PainelTiss';
import './ErrosFormulario.css';

export function ErroAcao({ mensagem, id }) {
  if (!mensagem) return null;
  return <div className="tiss-erro-acao" role="alert" id={id}>
    <Icone nome="exclamation-circle" /> <span>{mensagem}</span>
  </div>;
}

export function ErroCampo({ validacao, campo }) {
  const mensagem = validacao?.campos[campo];
  return mensagem ? <small className="tiss-erro-campo" id={validacao.idErro(campo)}>{mensagem}</small> : null;
}
