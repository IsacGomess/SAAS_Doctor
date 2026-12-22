import { useState } from 'react';
import { identificacoesBeneficiario } from './selecaoTiss';

export function DadosSolicitacaoTiss({ contratado, solicitacao, externo }) {
  const [proprio, setProprio] = useState(contratado?.proprio === true);
  const [semCodigo, setSemCodigo] = useState(contratado?.codigoNaoInformado === true);

  return <>
    <fieldset className="tiss-regras tiss-campo-largo">
      <legend>Prestador da solicitação</legend>
      <label className="tiss-check-linha"><input type="checkbox" name="contratadoProprio" checked={proprio}
        onChange={evento => setProprio(evento.target.checked)} /> Contratado solicitante é o mesmo prestador do contrato</label>
      {!proprio && <div className="tiss-grade-form mt-2">
        <label className="tiss-campo">Nome do contratado solicitante
          <input name="nomeContratado" maxLength={70} defaultValue={contratado?.nome} />
        </label>
        {!semCodigo && <label className="tiss-campo">Código do contratado solicitante na operadora
          <input name="codigoContratado" maxLength={14} defaultValue={contratado?.codigo} />
        </label>}
        <label className="tiss-check-linha"><input type="checkbox" name="codigoNaoInformado" checked={semCodigo}
          onChange={evento => setSemCodigo(evento.target.checked)} /> Código do contratado não informado pelo solicitante</label>
      </div>}
      {externo && <small className="d-block mt-2">Confira a identificação no documento do solicitante externo.</small>}
    </fieldset>
    <details className="tiss-regras tiss-campo-largo">
      <summary>Informações do documento de solicitação</summary>
      <p className="small tiss-muted mt-2">Transcreva apenas informações documentadas. A indicação clínica é exigida nas terapias, pequenas cirurgias e quando a regra do procedimento se aplicar.</p>
      <div className="tiss-grade-form">
        <label className="tiss-campo">Número da guia principal
          <input name="guiaPrincipal" maxLength={20} defaultValue={solicitacao?.guiaPrincipal} />
        </label>
        <label className="tiss-campo">Validade da senha
          <input name="validadeSenha" type="date" defaultValue={solicitacao?.validadeSenha} />
        </label>
        <label className="tiss-campo">Identificação do beneficiário registrada
          <select name="tipoIdent" defaultValue={solicitacao?.tipoIdent ?? ''}>
            <option value="">Não informada</option>
            {identificacoesBeneficiario.map(([codigo, nome]) => <option key={codigo} value={codigo}>{nome}</option>)}
          </select>
        </label>
        <label className="tiss-campo">Data da solicitação<input name="dataSolicitacao" type="date"
          defaultValue={solicitacao?.dataSolicitacao} /></label>
        <label className="tiss-campo">Atendimento a recém-nascido<select name="atendimentoRN" defaultValue={solicitacao?.atendimentoRN ?? ''}>
          <option value="">Não informado</option><option value="N">Não</option><option value="S">Sim</option>
        </select></label>
        <label className="tiss-campo">Indicador de acidente<select name="indicacaoAcidente" defaultValue={solicitacao?.indicacaoAcidente ?? ''}>
          <option value="">Não informado</option><option value="9">Sem acidente</option><option value="0">Trabalho</option>
          <option value="1">Trânsito</option><option value="2">Outros</option>
        </select></label>
        <label className="tiss-campo tiss-campo-largo">Indicação clínica conforme a solicitação
          <textarea rows={2} name="indicacaoClinica" maxLength={500} defaultValue={solicitacao?.indicacaoClinica} />
        </label>
      </div>
    </details>
  </>;
}
