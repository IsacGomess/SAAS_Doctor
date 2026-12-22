import { useCallback, useState } from 'react';
import { Aviso, Estado } from './PainelTiss';
import { Campo } from './ConferenciaTiss';
import { erroTiss, grausParticipacao } from './selecaoTiss';
import { consultarCredenciamentosConvenio, consultarProfissionaisCredenciamento, salvarCredenciamentosConvenio } from './tissApi';
import { useConsultaTiss } from './useConsultaTiss';
import { ErroAcao, ErroCampo } from './ErrosFormulario';
import { useErrosFormulario } from './useErrosFormulario';

function CamposCredenciamentos({ itens, mudar, tarifas, validacao, ocupado, aberto }) {
  const profissionais = useConsultaTiss(consultarProfissionaisCredenciamento, aberto);
  const alterar = (indice, campo, valor) => {
    validacao.limparCampo('credenciamentos');
    mudar(itens.map((item, i) => {
      if (i !== indice) return item;
      if (campo === 'profissionalId' && item.profissionalId && item.profissionalId !== valor) {
        return { profissionalId: valor, codigoTuss: item.codigoTuss };
      }
      return { ...item, [campo]: valor, ...(campo === 'codigoTuss' && !valor && { grauPart: '' }) };
    }));
  };
  return <>
    {profissionais.dados && <p className="small tiss-muted">
      Profissionais ativos da clínica que podem atender pela agenda, inclusive administradores. Se faltar alguém, confira o vínculo e o perfil em Profissionais.{' '}
      <button type="button" className="tiss-link" disabled={ocupado} onClick={profissionais.recarregar}>Atualizar lista</button>
    </p>}
    {profissionais.carregando && <Estado titulo="Consultando profissionais da clínica" carregando />}
    {profissionais.erro && <Aviso tom="erro">Não foi possível consultar os profissionais.
      <button type="button" className="tiss-link ms-2" onClick={profissionais.recarregar}>Tentar novamente</button>
    </Aviso>}
    <fieldset className="border-0 p-0" disabled={ocupado || !profissionais.dados}>
      {itens.map((item, indice) => <fieldset className="tiss-equipe" key={indice}>
        <legend>Credenciamento {indice + 1}</legend>
        <div className="tiss-grade-form">
          <Campo definicao={['profissionalId', 'Profissional executante', { opcoes: (profissionais.dados ?? []).map(doc => [doc.id, doc.nome]) }]}
            valor={item.profissionalId} mudar={(campo, valor) => alterar(indice, campo, valor)} vazio="Selecione o profissional" />
          <Campo definicao={['codigoPrestador', 'Código do profissional na operadora', { maxLength: 14 }]}
            valor={item.codigoPrestador} mudar={(campo, valor) => alterar(indice, campo, valor)} />
          {!tarifas && <Campo definicao={['cpf', 'CPF do executante (se exigido pelo modelo)', { maxLength: 11, inputMode: 'numeric', pattern: '[0-9]{11}' }]}
            valor={item.cpf} mudar={(campo, valor) => alterar(indice, campo, valor)} />}
          {tarifas && <Campo definicao={['codigoTuss', 'Abrangência do credenciamento',
            { opcoes: tarifas.map(tarifa => [tarifa.codigoTuss, [tarifa.codigoTuss, tarifa.termo].filter(Boolean).join(' · ')]) }]}
            valor={item.codigoTuss} mudar={(campo, valor) => alterar(indice, campo, valor)} vazio="Todos os procedimentos do contrato" />}
          {item.codigoTuss && <Campo definicao={['grauPart', 'Grau de participação documentado', { opcoes: grausParticipacao }]}
            valor={item.grauPart} mudar={(campo, valor) => alterar(indice, campo, valor)} vazio="Sem grau padrão" />}
        </div>
        <button type="button" className="tiss-link" onClick={() => mudar(itens.filter((_, i) => i !== indice))}>Remover credenciamento</button>
      </fieldset>)}
      <ErroCampo validacao={validacao} campo="credenciamentos" />
      <button type="button" className="tiss-acao mt-2" disabled={itens.length >= 200 || !profissionais.dados?.length}
        onClick={() => mudar([...itens, {}])}>Adicionar credenciamento</button>
    </fieldset>
  </>;
}

export function CredenciamentosContratoTiss(props) {
  const [aberto, setAberto] = useState(false);
  return <details className="tiss-regras" onToggle={evento => setAberto(evento.currentTarget.open)}>
    <summary>Credenciamentos e participação dos executantes</summary>
    <p className="small tiss-muted mt-2">Informe aqui apenas exceções por profissional. No modelo por CPF, registre o CPF no convênio. O código individual é dispensado nesse modo.</p>
    <CamposCredenciamentos {...props} aberto={aberto} />
  </details>;
}

function FormularioCredenciamentos({ convenioId, iniciais, aoAlterar }) {
  const [itens, setItens] = useState(iniciais);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');
  const [mensagem, setMensagem] = useState('');
  const validacao = useErrosFormulario();
  async function salvar(evento) {
    evento.preventDefault();
    const registros = itens.map(({ profissionalId, codigoPrestador, cpf }) => ({
      profissionalId, codigoPrestador: codigoPrestador?.trim() || undefined, cpf: cpf?.trim() || undefined
    }));
    if (registros.some(item => !item.profissionalId || (!item.codigoPrestador && !item.cpf)) ||
        new Set(registros.map(item => item.profissionalId)).size !== registros.length) {
      validacao.definirCampos({ credenciamentos: 'Informe o código ou CPF e selecione cada profissional apenas uma vez.' });
      return;
    }
    setOcupado(true);
    setErro('');
    setMensagem('');
    try {
      setItens(await salvarCredenciamentosConvenio(convenioId, registros));
      setMensagem('Credenciamentos salvos.');
      aoAlterar?.();
    } catch (falha) {
      setErro(erroTiss(falha, 'Não foi possível salvar os credenciamentos.'));
    } finally {
      setOcupado(false);
    }
  }
  return <form onSubmit={salvar} aria-busy={ocupado}>
    <CamposCredenciamentos itens={itens} mudar={setItens} validacao={validacao} ocupado={ocupado} aberto />
    <div className="tiss-acao-final mt-2">
      <ErroAcao mensagem={erro || validacao.resumo} />
      {mensagem && <Aviso tom="sucesso">{mensagem}</Aviso>}
      <button type="submit" className="tiss-acao tiss-primaria" disabled={ocupado}>{ocupado ? 'Salvando…' : 'Salvar credenciamentos'}</button>
    </div>
  </form>;
}

export function CredenciamentosConvenioTiss({ convenioId, aoAlterar }) {
  const [aberto, setAberto] = useState(false);
  const carregar = useCallback(signal => consultarCredenciamentosConvenio(convenioId, signal), [convenioId]);
  const consulta = useConsultaTiss(carregar, aberto);
  return <details className="tiss-regras" onToggle={evento => setAberto(evento.currentTarget.open)}>
    <summary>Credenciamentos dos executantes no convênio</summary>
    <p className="small tiss-muted mt-2">No modelo por CPF, basta informar o CPF do profissional uma vez neste convênio. Para identificação por código, use o código individual na operadora. Não use o código da clínica.</p>
    {consulta.carregando && <Estado titulo="Consultando credenciamentos" carregando />}
    {consulta.erro && <Aviso tom="erro">Não foi possível consultar os credenciamentos.
      <button type="button" className="tiss-link ms-2" onClick={consulta.recarregar}>Tentar novamente</button>
    </Aviso>}
    {consulta.dados && <FormularioCredenciamentos convenioId={convenioId} iniciais={consulta.dados} aoAlterar={aoAlterar} />}
  </details>;
}
