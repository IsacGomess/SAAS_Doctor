import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { Aviso, Drawer, Estado } from './PainelTiss';
import { consultarExecucoesPendentes, consultarPlanejamento, registrarDispensa, vincularSessao } from './tissApi';
import { codigoErro, dataBR, erroTiss, filtrarFila } from './selecaoTiss';
import { useConsultaTiss } from './useConsultaTiss';
import { useGravacaoTiss } from './operacaoTiss';

const consultarPrimeira = signal => consultarExecucoesPendentes(undefined, signal);
const chave = item => `${item.execucaoId ?? item.evolucaoId}:${item.itemId}`;
const origem = item => item.execucaoId ? { execucaoId: item.execucaoId } : { evolucaoId: item.evolucaoId };
const temPlano = item => item.autorizacaoId || item.dispensaPlanejada;

function VincularExecucao({ item, fechar, aoVincular }) {
  const carregar = useCallback(signal => consultarPlanejamento(item.pacienteId, item.dataRealizacao, signal), [item]);
  const consulta = useConsultaTiss(carregar);
  const { gravar, ocupado, erro } = useGravacaoTiss();
  const autorizacoes = consulta.dados?.autorizacoes.filter(autorizacao =>
    autorizacao.procedimentos.some(procedimento => procedimento.codigoTuss === item.codigoTuss)) ?? [];

  async function enviar(evento) {
    evento.preventDefault();
    const autorizacao = new FormData(evento.currentTarget).get('autorizacao');
    const entrada = { autorizacaoId: autorizacao, ...origem(item), itemId: item.itemId };
    const resultado = await gravar(entrada, ({ autorizacaoId, ...dados }) => vincularSessao(autorizacaoId, dados));
    if (resultado) aoVincular();
  }

  return <Drawer titulo="Vincular sessão à autorização" contexto={item.pacienteNome} fechar={fechar} ocupado={ocupado}>
    <p>{dataBR(item.dataRealizacao)} · TUSS {item.codigoTuss}</p>
    {consulta.carregando && <Estado titulo="Consultando autorizações" carregando />}
    {consulta.erro && <Estado titulo="Autorizações indisponíveis" acao={<button className="tiss-acao" onClick={consulta.recarregar}>Tentar novamente</button>}>
      {erroTiss(consulta.erro, 'Não foi possível consultar as autorizações.')}
    </Estado>}
    {consulta.dados && !autorizacoes.length && <Aviso>
      Nenhuma autorização vigente com saldo para este procedimento. <Link to="/dashboard/patients">Abrir cadastro de pacientes</Link>
    </Aviso>}
    {erro && <Aviso tom="erro">{erro}</Aviso>}
    {autorizacoes.length > 0 && <form onSubmit={enviar}>
      <label className="tiss-campo">Guia da operadora<select name="autorizacao" defaultValue="" required disabled={ocupado}>
        <option value="">Selecione a autorização</option>
        {autorizacoes.map(autorizacao => <option key={autorizacao.id} value={autorizacao.id}>
          {autorizacao.numeroGuia} · {autorizacao.codigoCobertura} · saldo {
            autorizacao.procedimentos.find(procedimento => procedimento.codigoTuss === item.codigoTuss)?.disponiveis}
        </option>)}
      </select></label>
      <div className="tiss-form-acoes"><button className="tiss-acao tiss-primaria" disabled={ocupado}>
        {ocupado ? 'Vinculando…' : 'Vincular sessão'}
      </button></div>
    </form>}
  </Drawer>;
}

export function ExecucoesPendentesTiss({ aoVincular, filtros }) {
  const consulta = useConsultaTiss(consultarPrimeira);
  const [pagina, setPagina] = useState(null);
  const [transferencia, setTransferencia] = useState(null);
  const [alvo, setAlvo] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [erroMais, setErroMais] = useState('');
  const extra = pagina?.versao === consulta.versao ? pagina : null;
  const base = extra?.dados ?? consulta.dados;
  const { recarregar } = consulta;

  async function transferir(item) {
    if (transferencia?.ocupada) return;
    const id = chave(item);
    setTransferencia({ id, ocupada: true });
    try {
      const dados = { itemId: item.itemId, requestId: crypto.randomUUID() };
      if (item.dispensaPlanejada) {
        await registrarDispensa(item.execucaoId ?? item.evolucaoId, { ...dados, ...(item.execucaoId && { origemAgenda: true }) });
      } else await vincularSessao(item.autorizacaoId, { ...dados, ...origem(item) });
    } catch (erro) {
      if (codigoErro(erro) !== 'TISS_REFERENCIA_DUPLICADA') {
        setTransferencia({ id, erro: erroTiss(erro, 'Não foi possível transferir a sessão.') });
        return;
      }
    }
    setTransferencia({ sucesso: true });
    recarregar();
    aoVincular();
  }

  async function carregarMais() {
    if (ocupado || !base?.proximoCursor) return;
    setOcupado(true);
    setErroMais('');
    try {
      const dados = await consultarExecucoesPendentes(base.proximoCursor);
      setPagina({ versao: consulta.versao, dados });
    } catch (erro) {
      setErroMais(erroTiss(erro, 'Não foi possível carregar outras execuções.'));
    } finally {
      setOcupado(false);
    }
  }

  const itens = filtrarFila((base?.itens ?? []).map(item => ({
    ...item, sessoes: [{ ...item, pendencias: ['VINCULO_PENDENTE'] }]
  })), filtros, new Map());
  if (!consulta.carregando && !consulta.erro && !base?.proximoCursor && !itens.length && !transferencia?.sucesso) return null;

  return <section className="border-bottom pb-3 mb-3" aria-label="Execuções confirmadas">
    {consulta.carregando && <p role="status" className="small">Buscando execuções confirmadas…</p>}
    {consulta.erro && <Aviso tom="erro">{erroTiss(consulta.erro, 'Não foi possível consultar as execuções.')}
      <button className="tiss-link ms-2" onClick={recarregar}>Tentar novamente</button>
    </Aviso>}
    {transferencia?.sucesso && <Aviso tom="sucesso">Sessão transferida para a fila.</Aviso>}
    {itens.length > 0 && <details>
      <summary className="fw-bold">Execuções aguardando vínculo ({itens.length})</summary>
      <ul className="tiss-lista-registros mt-2">{itens.map(item => <li key={chave(item)}>
        <div><strong>{item.pacienteNome ?? 'Paciente'}</strong><small>{dataBR(item.dataRealizacao)} · TUSS {item.codigoTuss}</small>
          <small>{temPlano(item) ? 'O plano da agenda precisa ser revalidado antes de faturar.' :
            'Vincule uma autorização válida para o procedimento realizado.'}</small>
          {transferencia?.id === chave(item) && transferencia.erro && <small role="alert">{transferencia.erro}</small>}</div>
        <div className="tiss-registro-acoes">
          <Link className="tiss-link" to={`/dashboard/patients/${item.pacienteId}/history`}>Prontuário</Link>
          {temPlano(item) && <button className="tiss-acao" disabled={transferencia?.ocupada}
            onClick={() => transferir(item)}>
            {transferencia?.id === chave(item) && transferencia.ocupada ? 'Transferindo…' : 'Transferir com plano da agenda'}
          </button>}
          <button className="tiss-acao" disabled={transferencia?.ocupada} onClick={() => setAlvo(item)}>Escolher autorização</button>
        </div>
      </li>)}</ul>
    </details>}
    {erroMais && <Aviso tom="erro">{erroMais}</Aviso>}
    {base?.proximoCursor && <button className="tiss-link" onClick={carregarMais} disabled={ocupado || transferencia?.ocupada}>
      {ocupado ? 'Carregando…' : 'Carregar mais execuções'}
    </button>}
    {alvo && <VincularExecucao item={alvo} fechar={() => setAlvo(null)} aoVincular={() => {
      setAlvo(null);
      recarregar();
      aoVincular();
    }} />}
  </section>;
}
