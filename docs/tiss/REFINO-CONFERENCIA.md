# Revisão de autorizações e conferência do faturamento

## Diagnóstico e uso

O preparo priorizava um CBO informado na conferência em relação ao cadastro atual do solicitante interno quando o snapshot da autorização não continha o CBO. A regressão reproduziu esse conflito com dados sintéticos. Campos vazios do snapshot também podiam substituir dados disponíveis no cadastro. A resolução usa o cadastro da clínica para preencher lacunas, mantém os valores conhecidos na autorização e aplica correções explícitas da própria autorização. Dados do atendimento da validação manual não foram consultados.

Em **A faturar**, abra a conferência e selecione **Ver autorização e solicitante**. A página **Convênios e autorizações** do paciente usa o mesmo formulário. A busca da TUSS 24 aceita nome ou código. A revisão pode corrigir credenciais do solicitante, quantidades dos procedimentos já autorizados e vigência. A conferência revalida a autorização revisada e conserva os itens selecionados. O código 999999 permanece fora da busca e é reservado à exceção documentada do solicitante externo quando seu CBO não pôde ser obtido. A revisão registra a justificativa, a autoria e os valores anteriores. [Regras e fontes da ANS](SOLICITANTES.md)

A data original da autorização, o beneficiário, a cobertura, a guia da operadora e os procedimentos autorizados mantêm sua identidade. O servidor rejeita quantidade inferior às sessões realizadas e vigência que exclua qualquer realização registrada. A revisão usa controle de versão, a guarda compartilhada com a emissão, as permissões de autorização e a proteção de origem e CSRF. Os eventos realizados e arquivos consolidados são preservados.

O tipo de atendimento começa em **Selecionar**. **Remoção** é o rótulo do código 01 e pode aparecer se ele já tiver sido preenchido na guia ou nos dados em comum. O código não é inferido a partir do procedimento. A conferência exige a escolha conforme o serviço realizado. O relatório manual não permite distinguir qual formulário forneceu aquele valor.

A fila e o histórico apresentam o nome do contrato quando disponível ou identificam a operadora pelo registro ANS. A página de pacientes exibe as coberturas atualmente vigentes, com os nomes de convênio e plano disponíveis. O plano legado continua sendo mostrado quando cadastrado. A modalidade é definida em cada atendimento.

## Autorização compartilhada

O saldo é contabilizado por autorização e procedimento. A confirmação pela agenda guarda o profissional da sessão e as credenciais disponíveis naquele momento. O cadastro da clínica pode completar lacunas de registros anteriores ou incompletos. O motor conserva o agrupamento contratual por competência, quando aplicável. Quando as sessões selecionadas incluem executantes diferentes, a conferência exige a identificação do executante real na equipe de cada linha e seu grau de participação. Use **Identificar executante da sessão**, informe o credenciamento aplicável e selecione o grau correspondente ao serviço. A identificação por linha segue o grupo da equipe executante do SP/SADT. [Componente Organizacional da ANS](https://www.gov.br/ans/pt-br/assuntos/prestadores/padrao-para-troca-de-informacao-de-saude-suplementar-2013-tiss/padrao-tiss_componente-organizacional_202611.pdf#page=23)

O teste sintético preparou dez sessões em uma guia, com cinco linhas por fisioterapeuta, e validou o XML no XSD oficial. O E2E inclui a correção do CBO dentro da conferência e verifica o CBO revisado no XML.

## Aceite automatizado em 08/12/2026

O mantenedor confirmou no Mac **8 testes aprovados, 0 falhas e 0 ignorados**, com **12 de 12 etapas operacionais** e duração total de **33,590 segundos**. Passaram a concorrência, o estorno, o fechamento transacional, o isolamento entre clínicas, o HTTP 409 esperado para proteção da vigência faturada, o download, o hash e o XSD oficial.

O limitador registrou **381 de 500 requisições utilizadas** e **119 disponíveis**. Foram seis requisições a menos que na execução anterior de 387, acima da margem mínima de 50 disponíveis. O aceite automatizado desta entrega está encerrado. A próxima etapa é a validação manual dos refinamentos. [Histórico do consumo](CONSUMO-E2E.md)
