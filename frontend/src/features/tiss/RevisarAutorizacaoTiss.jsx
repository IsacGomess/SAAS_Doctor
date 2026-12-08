import { useCallback, useState } from 'react';
import { Aviso, Estado } from './PainelTiss';
import { consultarAutorizacao, revisarAutorizacao } from './tissApi';
import { useConsultaTiss } from './useConsultaTiss';
import { useGravacaoTiss } from './operacaoTiss';
import { ErroAcao } from './ErrosFormulario';
import { BuscaCboTiss } from './BuscaCboTiss';
import { dataBR, erroTiss } from './selecaoTiss';

const campos = [['nome', 'Nome do solicitante', 70], ['conselho', 'Conselho', 7], ['registro', 'Registro profissional', 15],
  ['uf', 'UF', 2], ['nomeConselhoOutro', 'Nome do outro conselho', 70]];

function FormularioRevisao({ autorizacao, concluir, cancelar }) {
  const { gravar, ocupado, erro } = useGravacaoTiss();
  const [cbo, setCbo] = useState(autorizacao.solicitante.cbo ?? '');
  const [motivo, setMotivo] = useState(autorizacao.motivoCboDesconhecido ?? '');
  async function enviar(evento) {
    evento.preventDefault();
    const form = new FormData(evento.currentTarget);
    const ajuste = Object.fromEntries(campos.flatMap(([campo]) => {
      const valor = form.get(campo)?.trim();
      return valor && valor !== autorizacao.solicitante[campo] ? [[campo, valor]] : [];
    }));
    if (cbo && cbo !== autorizacao.solicitante.cbo) ajuste.cbo = cbo;
    const entrada = {
      expectedRevision: autorizacao.revisao, vigencia: { inicio: form.get('inicio'), fim: form.get('fim') || null },
      procedimentos: autorizacao.procedimentos.map((item, i) => ({
        codigoTuss: item.codigoTuss, quantidadeAutorizada: Number(form.get('qtd-' + i))
      })),
      ajusteSolicitante: ajuste, motivoCboDesconhecido: cbo ? null : motivo.trim() || null
    };
    const resultado = await gravar(entrada, dados => revisarAutorizacao(autorizacao.id, dados));
    if (resultado) concluir(resultado);
  }
  return <form className="tiss-editar-contrato" onSubmit={enviar}>
    <fieldset className="tiss-grade-form border-0 p-0" disabled={ocupado}>
      <legend>Corrigir autorização e solicitante</legend>
      <label className="tiss-campo">Início da vigência<input type="date" name="inicio" required defaultValue={autorizacao.vigencia.inicio} /></label>
      <label className="tiss-campo">Fim da vigência<input type="date" name="fim" defaultValue={autorizacao.vigencia.fim ?? ''} /></label>
      {autorizacao.procedimentos.map((item, i) => <label className="tiss-campo" key={item.codigoTuss}>
        Sessões autorizadas · TUSS {item.codigoTuss}
        <input type="number" aria-label={'Sessões autorizadas · TUSS ' + item.codigoTuss} name={'qtd-' + i}
          min={Math.max(1, item.realizadas)} max={1000} required defaultValue={item.autorizadas} />
        <small>{item.realizadas} realizadas · {item.faturadas} faturadas</small>
      </label>)}
      {campos.map(([campo, rotulo, tamanho]) => <label className="tiss-campo" key={campo}>{rotulo}
        <input name={campo} maxLength={tamanho} defaultValue={autorizacao.solicitante[campo] ?? ''} /></label>)}
      <BuscaCboTiss data={autorizacao.dataAutorizacao} valor={cbo} selecionar={setCbo} ocupado={ocupado} />
      {cbo && <small>CBO informado · {cbo}</small>}
      {autorizacao.solicitanteExternoId && !cbo && <label className="tiss-campo tiss-campo-largo">
        Justificativa de CBO indisponível após tentativa de obtenção
        <textarea rows={2} maxLength={240} value={motivo} onChange={evento => setMotivo(evento.target.value)} />
        <small>O código 999999 é reservado à exceção do solicitante quando o CBO não pôde ser obtido.</small>
      </label>}
    </fieldset>
    <div className="tiss-form-acoes">
      <ErroAcao mensagem={erro} />
      <button type="button" className="tiss-acao" disabled={ocupado} onClick={cancelar}>Voltar aos detalhes</button>
      <button className="tiss-acao tiss-primaria" disabled={ocupado}>{ocupado ? 'Salvando…' : 'Salvar revisão da autorização'}</button>
    </div>
  </form>;
}

export function RevisarAutorizacaoTiss({ id, concluir }) {
  const carregar = useCallback(signal => consultarAutorizacao(id, signal), [id]);
  const consulta = useConsultaTiss(carregar);
  const [edicao, setEdicao] = useState(false);
  const [revisada, setRevisada] = useState(null);
  const autorizacao = revisada ?? consulta.dados;
  if (consulta.carregando) return <Estado titulo="Consultando autorização" carregando />;
  if (consulta.erro) return <Aviso tom="erro">{erroTiss(consulta.erro, 'Não foi possível consultar a autorização.')}
    <button type="button" className="tiss-link" onClick={consulta.recarregar}>Tentar novamente</button></Aviso>;
  if (!autorizacao) return null;
  if (edicao) return <FormularioRevisao autorizacao={autorizacao} cancelar={() => setEdicao(false)}
    concluir={resultado => { setRevisada(resultado); setEdicao(false); concluir(resultado); }} />;
  const { solicitante, contagem, vigencia } = autorizacao;
  return <section aria-label="Detalhes da autorização e do solicitante">
    <dl className="tiss-fatos">
      <div><dt>Guia</dt><dd>{autorizacao.numeroGuia}</dd></div>
      <div><dt>Vigência</dt><dd>{dataBR(vigencia.inicio)} a {dataBR(vigencia.fim)}</dd></div>
      <div><dt>Sessões restantes</dt><dd>{contagem.disponiveis}</dd></div>
      <div><dt>Solicitante</dt><dd>{solicitante.nome || 'Não informado'}</dd></div>
      <div><dt>Conselho e registro</dt><dd>{[solicitante.conselho, solicitante.registro, solicitante.uf].filter(Boolean).join(' · ') || 'Não informado'}</dd></div>
      <div><dt>CBO</dt><dd>{solicitante.cbo || (autorizacao.motivoCboDesconhecido ? 'Exceção justificada' : 'Não informado')}</dd></div>
    </dl>
    {!solicitante.cbo && autorizacao.motivoCboDesconhecido && <p className="small">{autorizacao.motivoCboDesconhecido}</p>}
    <button type="button" className="tiss-acao" onClick={() => setEdicao(true)}>Editar autorização</button>
  </section>;
}
