import { useState } from 'react';
import { CamposModeloFaturamento } from './ConferenciaTiss';
import { CredenciamentosConvenioTiss } from './CredenciamentosContratoTiss';
import { Aviso, Estado } from './PainelTiss';
import { ErroAcao } from './ErrosFormulario';
import { consultarModeloGlobal, consultarVinculos, salvarModeloFaturamento } from './tissApi';
import { useConsultaTiss } from './useConsultaTiss';
import { erroTiss } from './selecaoTiss';

function FormularioModelo({ convenioId, valores, aoSalvar }) {
  const [campos, setCampos] = useState(valores);
  const [ocupado, setOcupado] = useState(false);
  const [mensagem, setMensagem] = useState('');
  const [erro, setErro] = useState('');
  const efetivos = Object.fromEntries(Object.entries(campos).filter(([, valor]) => valor !== ''));

  async function salvar(evento) {
    evento.preventDefault();
    if (ocupado) return;
    setOcupado(true);
    setMensagem('');
    setErro('');
    try {
      const persistido = await salvarModeloFaturamento({ ...(convenioId && { convenioId }), valores: efetivos });
      aoSalvar(persistido);
      setCampos(persistido);
      setMensagem(Object.keys(persistido).length ? 'Modelo salvo.' : 'Valores padrão removidos deste escopo.');
    } catch (falha) {
      setErro(erroTiss(falha, 'Não foi possível salvar o modelo de faturamento.'));
    } finally {
      setOcupado(false);
    }
  }

  return <form className="tiss-editar-contrato" onSubmit={salvar} aria-busy={ocupado}>
    <fieldset className="border-0 p-0" disabled={ocupado}>
      <CamposModeloFaturamento dados={campos} vazio={convenioId ? 'Herdar do modelo global' : 'Sem valor padrão'}
        mudar={(campo, valor) => { setMensagem(''); setCampos(atual => ({ ...atual, [campo]: valor })); }} />
    </fieldset>
    <div className="tiss-form-acoes">
      <button type="button" className="tiss-acao" disabled={ocupado || !Object.keys(efetivos).length}
        onClick={() => { setCampos({}); setMensagem(''); }}>Limpar valores</button>
      <div className="tiss-acao-final">
        {mensagem && <Aviso tom="sucesso">{mensagem}</Aviso>}
        <ErroAcao mensagem={erro} />
        <button className="tiss-acao tiss-primaria" disabled={ocupado}>{ocupado ? 'Salvando…' : 'Salvar modelo'}</button>
      </div>
    </div>
  </form>;
}

export function ModelosFaturamentoTiss({ aoAlterar }) {
  const global = useConsultaTiss(consultarModeloGlobal);
  const vinculos = useConsultaTiss(consultarVinculos);
  const [convenioId, setConvenioId] = useState('');
  const [salvos, setSalvos] = useState({});
  const ativos = vinculos.dados?.filter(item => item.convenioAtivo && item.operadoraAtiva) ?? [];
  const valores = convenioId ? ativos.find(item => item.convenioId === convenioId)?.modeloFaturamento : global.dados;

  return <section aria-label="Modelos de faturamento">
    <h3>Modelos de faturamento</h3>
    <p>Defina valores para guias SP/SADT da clínica ou de um convênio. Cada contrato pode ter uma configuração própria em sua revisão.</p>
    <p className="small tiss-muted">A tarifa define quando incluir equipeSadt. Configure o grau por profissional e procedimento no contrato.
      Para emitir por CPF, registre-o no credenciamento do convênio e selecione essa forma de identificação no modelo.</p>
    <label className="tiss-campo">Modelo para
      <select value={convenioId} onChange={evento => setConvenioId(evento.target.value)}>
        <option value="">Padrão da clínica</option>
        {ativos.map(item => <option key={item.convenioId} value={item.convenioId}>{item.convenioNome ?? item.operadoraNome}</option>)}
      </select>
    </label>
    {vinculos.erro && <Aviso tom="erro">Não foi possível consultar convênios vinculados.
      <button type="button" className="tiss-link ms-2" onClick={vinculos.recarregar}>Tentar novamente</button>
    </Aviso>}
    {!convenioId && global.carregando && <Estado titulo="Consultando modelo da clínica" carregando />}
    {!convenioId && global.erro && <Estado titulo="Modelo da clínica indisponível" acao={<button type="button"
      className="tiss-acao" onClick={global.recarregar}>Tentar novamente</button>} />}
    {valores && <FormularioModelo key={'modelo:' + convenioId} convenioId={convenioId} valores={salvos[convenioId] ?? valores}
      aoSalvar={modelo => { setSalvos(atual => ({ ...atual, [convenioId]: modelo })); aoAlterar?.(); }} />}
    {convenioId && <CredenciamentosConvenioTiss key={'credenciamentos:' + convenioId} convenioId={convenioId} aoAlterar={aoAlterar} />}
  </section>;
}
