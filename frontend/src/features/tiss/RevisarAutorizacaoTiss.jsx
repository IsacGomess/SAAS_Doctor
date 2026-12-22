import { useCallback, useState } from 'react';
import { Aviso, Estado } from './PainelTiss';
import { consultarAutorizacao, revisarAutorizacao } from './tissApi';
import { useConsultaTiss } from './useConsultaTiss';
import { useGravacaoTiss } from './operacaoTiss';
import { ErroAcao } from './ErrosFormulario';
import { CboDoSolicitante, OrigemCbo } from './BuscaCboTiss';
import { useErrosFormulario } from './useErrosFormulario';
import { codigoErro, dataBR, erroTiss, lerDadosDaSolicitacao } from './selecaoTiss';
import { DadosSolicitacaoTiss } from './DadosSolicitacaoTiss';

const campos = [['nome', 'Nome do solicitante', 70], ['conselho', 'Conselho', 7], ['registro', 'Registro profissional', 15],
  ['uf', 'UF', 2], ['nomeConselhoOutro', 'Nome do outro conselho', 70]];

function FormularioRevisao({ autorizacao, concluir, cancelar }) {
  const { gravar, ocupado, erro } = useGravacaoTiss();
  const validacao = useErrosFormulario();
  async function enviar(evento) {
    evento.preventDefault();
    const form = new FormData(evento.currentTarget);
    const cbo = form.get('cboSolicitante');
    const motivo = form.get('motivoCbo');
    if (motivo !== null && !motivo.trim()) {
      validacao.definirCampos({ motivoCbo: 'Descreva a tentativa de obter o CBO.' });
      return;
    }
    validacao.limpar();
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
      ajusteSolicitante: ajuste, motivoCboDesconhecido: motivo?.trim() || null,
      ...lerDadosDaSolicitacao(form, autorizacao.contratadoSolicitante),
      ...(motivo && { tentativaObterCboConfirmada: form.has('tentativaObterCboConfirmada') })
    };
    const resultado = await gravar(entrada, async dados => {
      try { return await revisarAutorizacao(autorizacao.id, dados); }
      catch (falha) {
        const campo = { TISS_CBO_INCOMPATIVEL: 'cbo', TISS_CBO_EXCECAO_INCOMPATIVEL: 'motivoCbo' }[codigoErro(falha)];
        if (campo) validacao.definirCampos({ [campo]: erroTiss(falha, 'Confira este campo.') });
        throw falha;
      }
    });
    if (resultado) concluir(resultado);
  }
  const { solicitante } = autorizacao;
  return <form className="tiss-editar-contrato" onSubmit={enviar} {...validacao.formProps}>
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
      <CboDoSolicitante data={autorizacao.dataAutorizacao} cbo={solicitante.cbo} descricao={solicitante.cboDescricao}
        origem={solicitante.origemCbo} motivoSalvo={autorizacao.motivoCboDesconhecido}
        externo={Boolean(autorizacao.solicitanteExternoId)} ocupado={ocupado} validacao={validacao} revisar />
      <DadosSolicitacaoTiss contratado={autorizacao.contratadoSolicitante} solicitacao={autorizacao.solicitacaoOriginal}
        externo={Boolean(autorizacao.solicitanteExternoId)} />
    </fieldset>
    <div className="tiss-form-acoes">
      <ErroAcao mensagem={erro || validacao.resumo} />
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
      <div><dt>CBO</dt><dd>{solicitante.cbo
        ? [solicitante.cbo, solicitante.cboDescricao].filter(Boolean).join(' · ')
        : autorizacao.motivoCboDesconhecido ? '999999 · Exceção justificada' : 'Não informado · Pendente para emissão'}
        <OrigemCbo origem={solicitante.origemCbo} />
      </dd></div>
    </dl>
    {!solicitante.cbo && autorizacao.motivoCboDesconhecido && <p className="small">{autorizacao.motivoCboDesconhecido}</p>}
    <button type="button" className="tiss-acao" onClick={() => setEdicao(true)}>Editar autorização</button>
  </section>;
}
