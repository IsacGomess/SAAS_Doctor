# Refinamento operacional do MED1 TISS

## Evidência da jornada anterior

O mantenedor executou a jornada real no Safari com o frontend e o backend do MED1 e MongoDB descartável em replica set. As 12 etapas foram concluídas em 38,469 segundos, com um teste aprovado, zero falhas e zero ignorados. A jornada verificou a exportação XML contra o XSD oficial, a rejeição de cobrança duplicada e o isolamento entre clínicas com as mesmas permissões. Essa evidência corresponde à versão anterior a este refinamento.

## Fluxo em revisão

```mermaid
flowchart LR
  A[Dados da clínica] --> B[Convênios da clínica]
  B --> C[Contratos e tarifas]
  B --> D[Cobertura e carteirinha]
  C --> E{Elegível na data do atendimento}
  D --> E
  E -->|Sim| F[Autorização e agendamento]
  E -->|Pendência| G[Orientar correção na origem]
  F --> H[Procedimento confirmado]
  H --> I[Conferência e fechamento]
```

O faturista precisa distinguir a operadora ANS do convênio da clínica, ver os contratos pelo nome e concluir a configuração em três grupos. A recepção precisa salvar a carteirinha mesmo quando o contrato ainda está em preparação. O prontuário continua exigindo a assinatura clínica. O visual usa as tabelas, campos compactos, avisos e painéis do MED1. A seção **Contratos e tarifas** mostra o estado da vigência e os procedimentos disponíveis por nome e código.

| Estado | Evidência esperada |
| --- | --- |
| Carregando | Consulta e gravação sinalizadas com ações estáveis. |
| Vazio | Cada grupo indica o primeiro cadastro necessário. |
| Erro | Aviso imediatamente acima da ação, campo apontado e valores preservados. |
| Parcial | Cobertura salva e dependência financeira visível no planejamento. |
| Sucesso | Convênio vinculado, contrato publicado ou rascunho salvo com continuidade. |
| Permissão | Ações disponíveis conforme capacidades e escopo efetivo no servidor. |

Conferir as larguras de desktop `1440x900`, tablet `768x1024` e celular `390x844`. Verificar nomes longos, teclado, foco, toque e formulários com erro. A evidência visual anterior está no [roteiro operacional](OPERACAO.md#e2e-com-mongodb-real).

## Causas e decisões

- `ClinicService.create` incluía Unimed, Bradesco Saúde, Amil, SulAmérica, Cassi e Golden Cross para cada clínica. A listagem já consultava os convênios legados pelo `clinicaId`. O seed deixou de popular clínicas novas. Os cadastros anteriores continuam utilizáveis. A alteração de estado de um convênio passou a usar o escopo da clínica tanto na leitura quanto na gravação.
- A seção **Convênios** pesquisa o CADOP e reutiliza o vínculo ou convênio compatível da clínica. O registro ANS distingue operadoras homônimas. Os contratos continuam vinculados ao contexto comercial da própria clínica.
- `202609` identifica uma edição TUSS, enquanto um código de procedimento tem oito dígitos. A busca considera a data, o código ou o nome e distingue catálogo ausente, código ausente e código fora de vigência. `50000144` corresponde a Consulta ambulatorial em fisioterapia no pacote oficial usado no teste. A API escolhe uma edição publicada pela competência quando a revisão ainda não fixa uma edição e valida a vigência de cada termo.
- A trava de 02/12/2026 vinha do atributo HTML `min` e da regra de iniciar revisões a partir da data da anterior. As datas são civis e o padrão de preenchimento usa `America/Recife`. Um rascunho é uma revisão preservada no histórico e fica fora do cálculo financeiro. A publicação pode corrigir o início antes de haver movimento no recorte. O fechamento e as revisões usam a mesma guarda MongoDB por clínica. O motor preserva lotes arquivados e considera a competência mensal dos mesmos na proteção retroativa. A anotação manual de cobrança já efetuada disputa a guarda e sua realização é identificada pelo ID da sessão.
- O cadastro da cobertura exigia uma revisão vigente do contrato no dia em que começava a cobertura. A carteira agora pode ser cadastrada com um convênio da própria clínica e um contrato pendente. A identificação interna é gerada quando omitida. Planejamento e emissão conferem o vínculo, a data e a configuração; a guia continua dependendo de tarifa válida e do procedimento TUSS vigente. Autorizações já emitidas preservam sua referência contratual.
- Validações nativas e rejeições do servidor exibem aviso junto à ação e associam os campos conhecidos a mensagens em português. Formulários preservam os valores digitados. A configuração usa a identidade, os componentes e os padrões responsivos do MED1.

O CADOP validado tem 1.101 registros únicos. O ZIP oficial TUSS 22 da edição 202609 tem 5.969 termos. Os importadores e a publicação idempotente no perfil local verificado continuam compartilhados entre clínicas. [Perfil de desenvolvimento](DESENVOLVIMENTO.md)

## Verificação deste refinamento

Passaram 174 testes de backend e 9 de frontend, lint dos arquivos React envolvidos, build isolado do frontend e a validação XSD da suíte. Três testes de backend são opt-in. O novo E2E usa o CSV oficial CADOP, o ZIP oficial TUSS e registros clínicos sintéticos. Ele cobre vínculo sem duplicidade, rascunho, busca TUSS por nome e código, correção retroativa, carteirinha pendente, bloqueio após fechamento e a grade nos três tamanhos, além da jornada existente.

O sandbox retornou `listen EPERM` em `127.0.0.1` antes de iniciar a jornada e na porta 4517 do Plan Canvas. A nova aceitação real, a inspeção integral de acessibilidade e a verificação visual nas três larguras aguardam execução externa. Um ensaio de interface com transporte simulado verificou no Safari o alerta acima do botão de repetição do fechamento e o reaproveitamento da chave idempotente. Essa verificação complementa a regressão. [Comando da jornada real](OPERACAO.md#e2e-com-mongodb-real)

Foram usadas as skills instaladas `ecc:frontend-design-direction`, `ecc:plan-canvas`, `ecc:agent-introspection-debugging`, `ecc:security-review` e `ecc:e2e-testing`. Os agentes `convenios_refinamento`, `busca_tuss` e `feedback_operacional` cuidaram dos fluxos independentes. A revisão de segurança de contratos e cobertura identificou pontos de vigência e concorrência corrigidos na integração.

## Validação manual no VS Code

1. Inicie `npm run dev` nos diretórios `backend` e `frontend` com o perfil de testes já configurado. [Perfil local](DESENVOLVIMENTO.md)
2. Em **Minha Clínica → Dados do prestador para o TISS**, confira os três grupos. Em **Convênios**, pesquise **323080**, selecione GEAP e vincule. Repita a busca para conferir o vínculo já existente e abra **Ver contratos**.
3. Em **Contratos e tarifas**, salve um rascunho. Busque **Consulta ambulatorial em fisioterapia** ou **50000144**, escolha o procedimento, informe o valor e publique. Em um contrato de teste sem faturamentos, abra a revisão e antecipe a data inicial. Confira as duas versões no histórico.
4. Em **Pacientes → Convênios e autorizações**, salve a carteirinha de um convênio sem contrato e deixe o fim da cobertura em branco. Confira a pendência na agenda por convênio e repita com o contrato elegível. Em uma tela estreita, tente confirmar com um campo obrigatório em branco e confira a mensagem acima da ação e junto ao campo.

A jornada automatizada do Mac usa um MongoDB descartável e não herda o ambiente do VS Code. [Comando do Safari e MongoDB](OPERACAO.md#e2e-com-mongodb-real)

## Repetição real após o commit 57a8c65

A execução relatada terminou com um teste reprovado, zero aprovados e zero ignorados. Na primeira etapa, a linha 348 esperava **Cadastro registrado.** após **Salvar faturadora**. O texto continua igual ao da jornada de 12 etapas. O contexto, o DOM e a captura em `backend/.cache/tiss-e2e/falha-dLz1wT` mostram o formulário aberto, os campos válidos, nenhum alerta e a listagem vazia. O WebDriver aceitou o clique, mas a captura não inclui um evento de submissão ou uma resposta HTTP que confirme a causa.

A regressão da rota Express enviou os mesmos dados sintéticos da captura, sem código interno. O cadastro retornou 201 e apareceu na consulta da clínica com o código gerado. A jornada agora aciona os dois botões da primeira etapa por Enter via WebDriver. A validação nativa, o aviso de sucesso e a consulta dos cadastros continuam obrigatórios. A confirmação da hipótese de falha na ativação por clique depende de nova execução real.

## Estabilidade da navegação no Safari

Na repetição registrada em `backend/.cache/tiss-e2e/falha-gKzVHk`, a primeira sondagem do formulário em `entrar` recebeu `404 no such frame` logo após navegar para `/login`. A captura inicial ficou branca. Na coleta seguinte, a mesma sessão já mostrava o formulário com o documento completo. As evidências são compatíveis com perda transitória do contexto durante a troca de documento.

Após navegar, o E2E aguarda um documento carregado na origem descartável. O login também confirma a rota e o formulário antes de preparar a página. Somente as leituras nessas esperas admitem até duas repetições para o erro específico do Safari. A fixture agora entrega o nome do procedimento oficial à pesquisa TUSS. [Comando do E2E](OPERACAO.md#e2e-com-mongodb-real)

## Publicação da revisão no E2E real

A repetição registrada em `backend/.cache/tiss-e2e/falha-BI1Ig8` concluiu o cadastro da unidade e da faturadora e a vinculação da operadora sem duplicidade. O formulário da revisão mostrava a vigência iniciada em 02/12/2026 e uma tarifa de R$ 125,50 para o procedimento oficial 50000144 da edição 202609. Após a publicação, o aviso ao lado do botão foi **Erro interno do servidor.** O aviso de tarifa duplicada vinha do exercício anterior e a lista manteve uma única tarifa.

Na consulta de sessões faturadas manualmente, o Mongoose enviava `'-_id': 0` ao driver após receber a projeção em texto combinada com `schemaLevelProjections(false)`. O MongoDB interpreta essa chave como exclusão de um campo chamado `-_id`, incompatível com a inclusão dos campos dos eventos. A projeção agora usa o objeto explícito com `_id: 0`. A consulta permanece na transação e no escopo da clínica. A regressão executa a construção da consulta Mongoose até a fronteira com o driver e verifica a publicação, a correção retroativa e o bloqueio de uma competência já faturada.

O E2E agora verifica a revisão persistida e o valor da tarifa, informa imediatamente o alerta junto ao botão de publicação e registra o status HTTP dessa operação no contexto de falha. Somente as sondagens do documento podem repetir o erro transitório de frame. Os cliques e as submissões continuam únicos. As quatro regressões de contrato e as oito do WebDriver passaram. A execução real ficou pendente após o sandbox bloquear a porta em loopback antes de iniciar o Safari. [Comando do E2E](OPERACAO.md#e2e-com-mongodb-real)

## Transição do contrato para a equipe no Safari

A execução em `backend/.cache/tiss-e2e/falha-vapHH8` concluiu as etapas 1 a 4. Cadastrou faturadora e unidade executante, vinculou operadoras sem duplicidade, salvou o contrato em rascunho, encontrou o procedimento TUSS por nome e código e publicou duas revisões com HTTP 201, incluindo a correção de vigência. A captura mostra a revisão 3 publicada e vigente.

O painel do contrato continuou modal após o WebDriver retornar do clique em **Fechar conferência**. O screenshot e o DOM mostram o campo **Nome Completo** da equipe atrás do painel, com o foco ainda no diálogo. Como o preenchimento da automação fica restrito ao diálogo ativo, o teste expirou ao buscar o campo. A evidência confirma o fechamento não efetivado, mas não identifica por que o clique deixou de produzir o fechamento. A automação agora aciona o mesmo botão por Enter e aguarda o fim do estado modal antes de avançar. A saída do painel de coberturas usa a mesma transição.

A revisão estática comparou os controles e transições das etapas restantes com os componentes de equipe, pacientes, agenda, prontuário e faturamento. A segunda saída do painel foi a única repetição evidente do padrão observado. Passaram os oito testes do WebDriver e a checagem de sintaxe do E2E. A execução real da correção segue pendente porque o sandbox bloqueou a abertura de uma porta em loopback. [Comando do E2E](OPERACAO.md#e2e-com-mongodb-real)

## Abertura das credenciais do profissional no Safari

A execução em `backend/.cache/tiss-e2e/falha-nOmCd0` confirmou as etapas 1 a 4 e ambas as respostas HTTP 201 da publicação contratual. A captura mostra o cadastro do fisioterapeuta confirmado, a lista da equipe atualizada e o botão **Credenciais e horários** disponível para o administrador. O DOM registra o painel do membro ausente. O contexto mostra conselho, UF e CBO preenchidos no formulário **Minhas credenciais e horários de trabalho**, recolhido, sem submissão. O início do preenchimento dependia do retorno do clique e aceitava campos homônimos fora do painel. As evidências não identificam por que o clique deixou de abrir o painel.

O E2E passou a acionar o botão por Enter e a aguardar o painel modal com o nome do membro. O preenchimento, o controle de horários e a gravação ficam restritos ao painel, e a confirmação exige o fechamento e o aviso de sucesso da equipe. As nove regressões do auxiliar Safari e a verificação de sintaxe passaram. A confirmação no Safari real segue pendente por `listen EPERM` em loopback no sandbox. [Comando do E2E](OPERACAO.md#e2e-com-mongodb-real)

## Chromium como executor principal do E2E

Playwright executa a jornada existente sob `node:test`. A preparação de Vite, Express, replica set, CADOP, TUSS, XSD e contas sintéticas é compartilhada com o Safari. O teste mantém as 12 etapas e as verificações de persistência, isolamento de clínica, concorrência, rejeição de duplicidade, hash e schema. As operações da jornada continuam na interface. As consultas e os testes explícitos de contrato da API existentes continuam separados das interações da interface.

O Chromium usa locators por papel e rótulo, escopo de painéis, ações reais de mouse na assinatura, espera por resposta HTTP na publicação e no fechamento, evento de download e dimensões nativas de viewport. O navegador de teste só encaminha solicitações HTTP à origem local descartável. Os traces de falha ficam no cache local junto com a captura, o DOM e o contexto. O Safari continua disponível pela variável `TISS_UI_E2E_BROWSER=safari`.

Passaram nove regressões do auxiliar Safari, quatro de contratos, as checagens de sintaxe e a leitura do lockfile em modo de simulação do npm. A execução real do Chromium foi interrompida na abertura da porta inicial do replica set por `listen EPERM`. A validação ponta a ponta do novo executor permanece pendente no Mac fora do sandbox. [Instalação e execução](OPERACAO.md#e2e-com-mongodb-real)

A primeira execução real do Chromium concluiu a etapa 1. No trace de `backend/.cache/tiss-e2e/falha-uSPgYj`, a busca pelo registro ANS 323080 retornou HTTP 200. O DOM registrou o select **Operadora ANS** habilitado, com a opção GEAP. O seletor exato do Playwright incluía os textos das opções ao ler o rótulo que envolve o select. O executor agora também localiza o campo pelo texto direto e exato desse rótulo, no mesmo escopo do formulário. A verificação após o ajuste ainda depende da execução fora do sandbox.

A repetição real em `backend/.cache/tiss-e2e/falha-EHjjyv` concluiu as 12 etapas operacionais, incluindo download do XML, hash e XSD oficial. A tentativa posterior de publicar uma revisão com vigência faturada retornou HTTP 409, código `TISS_VIGENCIA_FATURADA`. As verificações da revisão persistida e do hash do lote passaram antes da troca de clínica.

O POST de login da segunda clínica saiu sem cookies e recebeu HTTP 429 do limite geral de 500 requisições por IP em 15 minutos. O Chromium excedeu o limite durante as verificações de layout que recarregavam a aplicação a cada largura. O executor agora mede as duas abas em três larguras no documento aberto e verifica o HTTP do login antes de aguardar o Dashboard. As três regressões direcionadas do executor passaram. A confirmação do isolamento na segunda clínica e a aceitação integral continuam pendentes, pois o sandbox bloqueou a porta do MongoDB descartável na repetição local. [Comando de repetição](OPERACAO.md#e2e-com-mongodb-real)

## Aceitação E2E do refinamento aprovada em 06/12/2026

O mantenedor executou a jornada completa fora do sandbox, com Playwright, Chromium e MongoDB em replica set descartável. Resultado reportado em 06/12/2026: 12 de 12 etapas operacionais concluídas, um teste aprovado, zero falhas, zero ignorados e duração total de 30,138 segundos.

A execução confirmou o isolamento entre clínicas, o bloqueio da revisão sobre vigência faturada pelo HTTP 409 esperado, o download do XML, o hash e a validação pelo XSD oficial. A pendência de aceitação E2E do refinamento está encerrada. A validação manual no VS Code é a próxima etapa.
