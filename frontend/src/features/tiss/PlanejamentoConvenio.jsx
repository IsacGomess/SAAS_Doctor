import { useCallback } from 'react';
import { Link } from 'react-router-dom';
import { consultarPlanejamento, profissionaisDaAgenda } from './tissApi';
import { useConsultaTiss } from './useConsultaTiss';
import { erroTiss } from './selecaoTiss';
import { ErroCampo } from './ErrosFormulario';

export function PlanejamentoConvenio({ pacienteId, data, plano, mudar, validacao }) {
  const carregar = useCallback(signal => consultarPlanejamento(pacienteId, data, signal), [pacienteId, data]);
  const consulta = useConsultaTiss(carregar, Boolean(pacienteId && data));
  const cobertura = consulta.dados?.coberturas.find(item => item.codigo === plano.codigoCobertura);
  const procedimento = cobertura?.procedimentos.find(item => item.codigoTuss === plano.codigoTuss);
  const exigeSolicitante = Boolean(procedimento && !procedimento.exigeAutorizacao && !plano.autorizacaoId);
  const profissionais = useConsultaTiss(profissionaisDaAgenda, exigeSolicitante);
  const autorizacoes = consulta.dados?.autorizacoes.filter(item => item.codigoCobertura === cobertura?.codigo
    && item.procedimentos.some(termo => termo.codigoTuss === procedimento?.codigoTuss)) ?? [];
  const pendencias = consulta.dados?.pendencias ?? [];

  return <fieldset className="rounded border p-3 mb-3" aria-busy={consulta.carregando}>
    <legend className="float-none w-auto px-2 fs-6">Atendimento por convênio</legend>
    {!pacienteId && <p className="small mb-2">Escolha o paciente para consultar suas coberturas.</p>}
    {consulta.carregando && <p role="status" className="small">Consultando coberturas…</p>}
    {consulta.erro && <div role="alert" className="alert alert-danger py-2">
      {erroTiss(consulta.erro, 'Não foi possível consultar o convênio.')}
      <button type="button" className="btn btn-sm btn-link" onClick={consulta.recarregar}>Tentar novamente</button>
    </div>}
    {pendencias.length > 0 && <ul className="small text-danger ps-3 mb-2">
      {pendencias.map(mensagem => <li key={mensagem}>{mensagem}</li>)}
    </ul>}
    {consulta.dados?.coberturas.length === 0 && !pendencias.length && <p className="small"><Link to="/dashboard/patients">Cadastre uma cobertura vigente</Link> para a data escolhida.</p>}
    <label className="form-label w-100 small fw-semibold">Convênio e cobertura
      <select className="form-select schedule-input" aria-label="Convênio e cobertura" value={plano.codigoCobertura}
        {...validacao?.campo('codigoCobertura')}
        onChange={e => mudar({ codigoCobertura: e.target.value, codigoTuss: '', autorizacaoId: '', solicitanteId: '' })} required>
        <option value="">Selecione a cobertura</option>
        {consulta.dados?.coberturas.map(item => <option key={item.codigo} value={item.codigo}>
          {item.operadora}{item.nomeContrato ? ` — ${item.nomeContrato}` : ''}
        </option>)}
      </select>
      <ErroCampo validacao={validacao} campo="codigoCobertura" />
    </label>
    {cobertura && !cobertura.procedimentos.length && <p className="small">Nenhum procedimento vigente neste contrato para a data escolhida.</p>}
    <label className="form-label w-100 small fw-semibold">Procedimento
      <select className="form-select schedule-input" aria-label="Procedimento" value={plano.codigoTuss}
        {...validacao?.campo('codigoTuss')}
        onChange={e => mudar({ ...plano, codigoTuss: e.target.value, autorizacaoId: '', solicitanteId: '' })} required>
        <option value="">Selecione o procedimento</option>
        {cobertura?.procedimentos.map(item => <option key={item.codigoTuss} value={item.codigoTuss}>
          {item.codigoTuss}{item.termo ? ` · ${item.termo}` : ''}
        </option>)}
      </select>
      <ErroCampo validacao={validacao} campo="codigoTuss" />
    </label>
    {(procedimento?.exigeAutorizacao || autorizacoes.length > 0) && <label className="form-label w-100 small fw-semibold">Autorização
      <select className="form-select schedule-input" aria-label="Autorização" value={plano.autorizacaoId} required={procedimento?.exigeAutorizacao}
        {...validacao?.campo('autorizacaoId')}
        onChange={e => mudar({ ...plano, autorizacaoId: e.target.value, solicitanteId: '' })}>
        <option value="">{procedimento?.exigeAutorizacao ? 'Selecione a guia' : 'Sem autorização'}</option>
        {autorizacoes.map(item => <option key={item.id} value={item.id}>
          {item.numeroGuia} · saldo {item.procedimentos.find(termo => termo.codigoTuss === procedimento.codigoTuss)?.disponiveis}
        </option>)}
      </select>
      <ErroCampo validacao={validacao} campo="autorizacaoId" />
    </label>}
    {exigeSolicitante && <label className="form-label w-100 small fw-semibold">Profissional solicitante
      <select className="form-select schedule-input" aria-label="Profissional solicitante" value={plano.solicitanteId} required
        {...validacao?.campo('solicitanteId')}
        onChange={e => mudar({ ...plano, solicitanteId: e.target.value })}>
        <option value="">{profissionais.carregando ? 'Consultando equipe…' : 'Selecione'}</option>
        {profissionais.dados?.filter(item => item.role !== 'administrador').map(item =>
          <option key={item._id} value={item._id}>{item.name}</option>)}
      </select>
      <ErroCampo validacao={validacao} campo="solicitanteId" />
    </label>}
    {profissionais.erro && <p role="alert" className="small">Equipe indisponível. <button type="button" className="btn btn-sm btn-link"
      onClick={profissionais.recarregar}>Tentar novamente</button></p>}
    {procedimento?.exigeAutorizacao && !autorizacoes.length && <p className="small mb-0"><Link to="/dashboard/patients">Registre uma autorização</Link> válida com saldo.</p>}
  </fieldset>;
}
