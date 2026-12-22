# Operação do TISS no MED1

| Etapa | Base existente | Adequação operacional |
| --- | --- | --- |
| Pacientes | `Patient` conserva identificação e plano padrão. `CoberturaPacienteTiss` versiona carteira, contrato e vigência. | Abrir coberturas e autorizações pelo cadastro do paciente. Exibir o número mediante ação explícita e conservar o plano padrão para os fluxos legados. |
| Minha Clínica | `Clinica` guarda o cadastro geral. Faturadora, CNES e credenciamento são cadastros TISS com identidades próprias. | Preencher o prestador com os dados da clínica como ponto de partida e manter o credenciamento no contrato. |
| Profissionais | `User` guarda conselho, UF, registro, CBO e jornada semanal opcional. | Editar credenciais e horários pelo perfil ou pela equipe. O prontuário identifica o executante autenticado. |
| Agenda | `Appointment` vincula paciente, clínica e profissional. | Consultar vagas e selecionar cobertura, procedimento e autorização por data. O agendamento conserva o saldo. |
| Evolução | `ExecucaoAssistencial` registra itens após a assinatura clínica. | Permitir confirmação explícita com data e horários. A agenda sugere os dados e o profissional confirma o que ocorreu. |
| A faturar | Sessões vinculadas à execução alimentam o motor SP/SADT. | Transferir sessões elegíveis, mostrar execuções com pendência e manter prévia, fechamento e download. |

## Contrato visual

Recepção e profissionais operam nas telas atuais. A ação particular permanece no mesmo lugar. Campos de cobertura aparecem ao escolher convênio e são recolhidos no retorno ao modo particular. A lista de pacientes usa a ação Convênios e autorizações. A conferência TISS reutiliza drawer, tabelas, tipografia e semântica de cor do MED1. O fluxo GEAP exige data e horários por sessão e distingue solicitante, executante, credenciamento e CNES. O controle de saldo segue a referência operacional de fisioterapia registrada na pesquisa. [Referências](PESQUISA.md)

| Estado | Comportamento verificável |
| --- | --- |
| Carregando | A página conserva as ações existentes e sinaliza a consulta ou gravação. |
| Vazio | A cobertura ausente leva ao cadastro na origem. A fila vazia mantém a distinção entre ausência de lançamento e pendência. |
| Erro | O erro fica junto ao formulário, preserva os campos e permite repetir a tentativa. |
| Parcial | Informações clínicas permanecem disponíveis quando a consulta ou transferência ao TISS falha. |
| Sucesso | Exibir a cobertura ou sessão registrada, o saldo obtido do servidor e o resumo do lote. |
| Permissão | Recursos fiscais respeitam as capacidades recebidas da API e o backend valida cada comando. |

Verificar desktop `1440x900`, tablet `768x1024` e celular `390x844`, incluindo rótulos longos, toque, teclado, foco e largura dos formulários.

## Fluxo pelo Dashboard

1. Em **Minha Clínica**, abrir **Dados do prestador para o TISS**. Preencher os três grupos **Dados da clínica**, **Convênios** e **Contratos e tarifas**. Cadastrar faturadora e unidade com CNES, vincular a operadora oficial pelo nome ou registro ANS e consultar seus contratos. Buscar os procedimentos TUSS pelo nome ou código, informar os valores e publicar. Uma configuração parcial pode permanecer como rascunho.
2. Informar conselho, UF, número e CBO em **Credenciais e horários** da equipe. Configurar as faixas semanais para oferecer horários disponíveis na agenda. O motor usa o CBO do solicitante quando a conferência deixa o campo em branco. A prévia confere o código com o XSD da versão contratual.
3. Em **Pacientes**, usar **Salvar e configurar convênios** ou abrir **Convênios e autorizações** de um cadastro existente. Selecionar o convênio e preencher a carteira e a cobertura. A tela seleciona o contrato quando houver uma única opção elegível. Uma carteira pode ser salva com pendência comercial. Registrar a autorização recebida da operadora com o procedimento e o saldo quando a regra exigir.
4. Na **Agenda**, escolher paciente, profissional, modalidade e horário. Para convênio, selecionar cobertura e procedimento vigente. Informar a autorização quando exigida ou identificar o solicitante na dispensa. A lista mostra modalidade, convênio e procedimento. **Confirmar presença** mantém o saldo e a fila inalterados.
5. Depois da realização, o profissional responsável ou a administração da clínica usa **Marcar como atendido**. Confira o horário exibido ou informe outro intervalo realizado no mesmo dia, quando necessário. A agenda mostra a execução confirmada e o saldo retornado pelo servidor. **Abrir prontuário** continua disponível para registrar e assinar a evolução conforme o fluxo clínico. Antes de faturar, **Desfazer confirmação** corrige um lançamento equivocado e restitui o saldo.
6. Em **A faturar**, confira a sessão encaminhada pela agenda. A execução particular fica fora do TISS. Comprovação e demais exigências do contrato são tratadas como pendências de emissão. Se a transferência esbarrar no vínculo financeiro, consulte **Execuções aguardando vínculo** com a permissão de autorizações. A equipe pode corrigir os dados na origem, retentar o plano ou selecionar uma autorização válida da cobertura. Confira as pendências da guia, revise, feche e baixe o XML ou ZIP conforme o contrato publicado.

[Diagnóstico, regras de saldo e regressões do fluxo agenda–prontuário](FLUXO-EXECUCAO-CLINICA.md)

As rotas fiscais usam capacidades explícitas, escopo da clínica e duplo token CSRF. A confirmação pela agenda valida o papel do usuário e guarda sua identidade separada da do executante. As origens históricas por evolução mantêm a verificação da assinatura. A chave única da origem protege a transferência autorizada e a dispensa. O motor revalida a regra de dispensa na data da sessão antes de emitir.

A agenda usa horários de 30 minutos no fuso de Recife e bloqueia sobreposições do profissional e do paciente. Em replica set, a criação, a remarcação e a reativação de cancelados são serializadas por clínica ou profissional particular. A recorrência semanal verifica as ocorrências antes de gravá-las. A publicação global de catálogos ANS e TUSS e a configuração do XSD e das chaves são pré-requisitos do ambiente. [Preparação local](DESENVOLVIMENTO.md)

## E2E com MongoDB real

O executor principal é Playwright com Chromium. No Terminal do Mac, com Node.js, `mongod`, Python 3 e `xmllint` no `PATH`, instale as dependências e o navegador.

```sh
cd "/Users/isacgomesdasilvajunior/Documents/project/SAAS_Doctor/backend" &&
npm ci &&
npx --no-install playwright install chromium
```

O comando a seguir executa somente a jornada de navegador. O teste inicia Vite, Express e um replica set próprio em loopback, com URI descartável e chaves sintéticas em ambiente limpo.

```sh
cd "/Users/isacgomesdasilvajunior/Documents/project/SAAS_Doctor/backend" &&
env -i PATH="$PATH" NODE_ENV=test TISS_UI_E2E=1 \
  TISS_TEST_ANS_CSV="$HOME/Downloads/Relatorio_cadop.csv" \
  TISS_TEST_TUSS_ZIP="$HOME/Downloads/Padrao_TISS_Representacao_de_Conceitos_em_Saude_202609.zip" \
  TISS_TEST_XSD_ZIP="$HOME/Downloads/PadroTISSComunicao_202511.zip" \
  node --test --test-reporter=spec tests/tissOperacaoE2e.test.js
```

O E2E usa os catálogos públicos CADOP e TUSS oficiais e mantém contas, dados de carteirinha e registros clínicos sintéticos. O Chromium verifica o arquivo entregue pelo evento de download do navegador, o hash e o XSD oficial. As capturas do Chromium ficam em `backend/.cache/tiss-e2e/chromium/`.

Em caso de falha, o terminal informa um diretório exclusivo em `backend/.cache/tiss-e2e/falha-*`. Com a sessão disponível, o teste grava `screenshot.png`, `dom.txt` e o contexto da última ação. Chromium também grava `trace.zip`, que pode ser aberto com `npx --no-install playwright show-trace .cache/tiss-e2e/falha-XXXXXX/trace.zip` a partir de `backend`. O contexto e o DOM textual omitem valores de campos de credenciais. O trace inclui tráfego e dados sintéticos da sessão e deve ser lido localmente.

Para a verificação complementar no Safari, ative **Permitir Automação Remota** no menu **Desenvolvedor** e acrescente `TISS_UI_E2E_BROWSER=safari` ao comando, após `TISS_UI_E2E=1`. O Safari percorre os mesmos cenários e escreve as capturas em `backend/.cache/tiss-e2e/safari/`.

### Execução real relatada pelo mantenedor

Após a simplificação da confirmação pela agenda, o E2E completo no Chromium passou no Mac em **07/12/2026**, com 12 de 12 etapas operacionais e duração de **32,174 s**. Os sete testes de MongoDB real em replica set descartável também passaram. O aceite automatizado do novo fluxo está encerrado. [Resultados e regras de confirmação e estorno](FLUXO-EXECUCAO-CLINICA.md#aceite-integral-em-07122026)

### Histórico das execuções anteriores

O Safari e o MongoDB replica set foram executados fora do sandbox. Dos 17 testes, 16 passaram, um falhou e nenhum foi ignorado. Passaram os cenários de agenda, concorrência, isolamento, autorizações e fechamento transacional. O E2E concluiu o cadastro da unidade e da faturadora e o vínculo da operadora. A falha ocorreu no clique em **Adicionar tarifa**, antes da gravação do contrato. A aceitação ponta a ponta continua pendente. [Análise do clique](AUDITORIA-OPERACIONAL.md#diagnóstico-do-clique-no-safari)

Na repetição exclusiva do E2E no Safari, o mantenedor confirmou as etapas 1 a 6. Foram cadastrados faturadora e unidade executante, vínculo da operadora, contrato, tarifas TUSS, profissional com horários e paciente com duas coberturas e carteiras. A etapa 7 parou ao preencher **Procedimento 1** no cadastro de autorização. A próxima execução real deve confirmar a correção do preenchimento e o restante da jornada. [Diagnóstico do preenchimento](AUDITORIA-OPERACIONAL.md#diagnóstico-do-preenchimento-da-autorização)

Na execução seguinte, o mantenedor confirmou as etapas 1 a 8, incluindo autorização e agendamento. Também passaram vencimento, conflito concorrente na agenda, cancelamento e reutilização do horário. A etapa 9 chegou à evolução assinada, com o botão **Confirmar procedimentos** ausente. O aceite ponta a ponta permanece pendente. [Diagnóstico da confirmação](AUDITORIA-OPERACIONAL.md#diagnóstico-da-confirmação-de-procedimentos)

Na repetição de 1º de dezembro de 2026, passaram as etapas 1 a 10. O profissional sem permissões do painel TISS confirmou as evoluções assinadas com e sem convênio. A sessão autorizada apareceu automaticamente na fila, que excluiu o atendimento particular. Na etapa 11, foi arquivado um lote de uma guia de R$ 125,50 e a tentativa de duplicidade retornou 409. A execução parou ao consultar o contador da autorização. A conferência final e o download do XML permanecem pendentes. [Diagnóstico da contagem](AUDITORIA-OPERACIONAL.md#diagnóstico-da-contagem-após-o-fechamento)

Na rodada posterior, o mantenedor confirmou **12 de 12 etapas** no Safari com MongoDB replica set descartável. O resultado foi um teste aprovado, zero falhas e zero ignorados, em **38,469 s**. O XML passou pelo XSD oficial, com prevenção de cobrança duplicada e isolamento entre clínicas. [Registro do refinamento](REFINAMENTO.md#evidência-da-jornada-anterior)

## Verificação anterior ao refinamento

- Backend com 154 testes aprovados, 0 falhas e três cenários opt-in. A suíte cobre publicação simulada dos catálogos, vínculo por clínica, carteira com acesso explícito, jornada e sobreposição, autorização vigente, revalidação do planejador e transferência idempotente.
- Frontend com sete testes aprovados, build Vite isolado e lint aprovado nas superfícies novas e na agenda. O lint de `Patients.jsx` e `ClinicaOnboarding.jsx` ainda aponta problemas preexistentes.
- O XSD oficial aceitou o XML sintético com e sem autorização e forneceu os códigos de CBO aceitos pela versão. O mantenedor confirmou o fechamento transacional no MongoDB real e, na rodada de 12 etapas acima, o download no Safari. A medição com 50 guias permanece pendente.

Os resultados desta etapa de refinamento estão no [relatório de verificação](REFINAMENTO.md#verificação-deste-refinamento).
