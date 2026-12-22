# Auditoria operacional TISS

## Causas verificadas

| Ponto | Evidência na implementação | Efeito na jornada |
| --- | --- | --- |
| Catálogo ANS | O inicializador prepara coleções, índices e concessões. A listagem lê `OperadoraTiss`, sem um publicador no fluxo normal. | Uma base vazia retorna um seletor sem operadoras e impede a criação do contrato. |
| Vínculo e contratos | `ConvenioOperadora` tem gravação com auditoria e idempotência. Faltavam listagem operacional e formulário. O contrato recebia a operadora diretamente do catálogo global. | A clínica não via a relação entre o convênio que administra e a operadora oficial. |
| Cobertura | O schema já guarda carteira, validade, cobertura e versão. As projeções excluem toda a identificação da carteira. | A equipe consegue gravar, mas não consegue conferir a identificação em uso pelo paciente. |
| Equipe e agenda | As telas editam o registro legado e o número estruturado por caminhos diferentes. A agenda compara inícios exatos no escopo da clínica e ainda não consulta uma semana de trabalho. | O profissional não tem horários próprios e a checagem bloqueia simultaneidade legítima e deixa passar sobreposições. |
| Execução elegível | A evolução confirma itens em operação clínica independente. A transferência dependia do primeiro recorte carregado no navegador do faturista. | A clínica salva a realização e precisa localizar a pendência antes que a fila a receba. |
| Primeira configuração | A lista de cadastros não indica o próximo requisito. O TUSS e o XSD dependem de preparação do ambiente. | A falha de uma etapa só aparece ao começar a seguinte. |

## Etapas, dependências e verificação

1. **Catálogos e vínculo.** Preparar ANS, TUSS e XSD verificados no perfil local. Preservar IDs oficiais. Manter a publicação global fora das rotas das clínicas. Demonstrar busca por registro, vínculo ativo, erro de catálogo vazio e idempotência.
2. **Equipe e agenda.** Usar o cadastro profissional disponível, com semana opcional e projeção de vagas. Preservar pacientes particulares, horários legados e recorrência. Demonstrar isolamento, sobreposição, cancelamento, autorização vencida e concorrência.
3. **Jornada de configuração e paciente.** Reusar os formulários de clínica, o cadastro de convênios e os modelos de contrato e cobertura. Mostrar requisitos em sequência e restringir a consulta de carteira à cobertura autorizada. Exercitar formulário vazio, revisão e recuperação de falha.
4. **Transferência e lotes.** Encaminhar a execução assinada no servidor quando a agenda tiver planejamento autorizado. Preservar o registro clínico e a recuperação pela fila. Usar as chaves de origem e as transações de emissão existentes para impedir duplicidade.
5. **Aceitação.** Executar o fluxo inteiro pelo navegador real sobre Express e MongoDB descartável em réplica, com falhas e concorrência. Registrar resultado, capturas e comandos de repetição. O roteiro não exige alterações no banco durante a operação da clínica.

```mermaid
flowchart LR
  A[Catálogo oficial e vínculo] --> C[Configuração e pacientes]
  B[Equipe e disponibilidade] --> C
  C --> D[Evolução assinada e fila]
  D --> E[Fechamento e XML no navegador]
```

As etapas 1 e 2 podem avançar em paralelo. A etapa 3 compartilha os cadastros existentes. As verificações da etapa 5 isolam banco, sessões de navegador e chaves. A reversão do código preserva registros históricos. A ativação mantém o controle do perfil TISS e os campos de disponibilidade são opcionais para profissionais legados.

## Contrato visual

Administradores configuram uma clínica, recepção agenda e profissionais confirmam o que realizaram. Em **Minha Clínica**, destacar a primeira dependência em falta e manter o seletor de cadastro do MED1. Usar rótulos explícitos para catálogo ANS, convênio vinculado e identificação da carteira. Na agenda o campo de horário mostra as vagas do profissional selecionado. Os compromissos particulares continuam no formulário existente.

| Estado | Feedback e ação |
| --- | --- |
| Carregando | Conservar a estrutura e sinalizar consulta de referências ou vagas. |
| Vazio | Mostrar o requisito ausente e oferecer o acesso direto ao cadastro. |
| Erro | Preservar o que foi preenchido e mostrar a próxima correção útil. |
| Parcial | Manter os dados já disponíveis quando um catálogo ou o faturamento falhar. |
| Sucesso | Confirmar vínculo, saldo e emissão com os dados persistidos. |
| Permissão | Manter o formulário clínico acessível e restringir ações fiscais às capacidades do servidor. |

Referência visual e funcional em `OPERACAO.md` e `PESQUISA.md`. Conferir `1440x900`, `768x1024` e `390x844` com rótulos longos, foco, teclado, botões e estados reais.

## Alterações desta revisão

| Área | Implementação e decisão |
| --- | --- |
| Publicação ANS e configuração | `tiss.catalogo-ans.js`, `tiss.dev-recursos.js`, `tiss.service.js` e `VinculosOperadorasTiss.jsx` importam o relatório oficial no perfil de testes, buscam por nome ou registro e vinculam convênios locais. Novos contratos exigem o vínculo ativo. As revisões existentes mantêm a compatibilidade. |
| Prestador, tarifas e paciente | `ConfiguracoesTiss.jsx`, `FormulariosConfigTiss.jsx`, `Patients.jsx`, `CadastrosPacienteTiss.jsx` e `tiss.config.*` orientam a ordem dos cadastros, reaproveitam nome e CNPJ e preservam o contrato e a cobertura versionados. A API mostra quatro caracteres da carteira quando o comprimento permite. A leitura completa exige a mesma clínica e permissão de configuração. |
| Credenciais e agenda | `user.credenciais.js`, `user.horarios.js`, `CredenciaisTiss.jsx` e `appointment.*` consolidam a edição e conservam o campo legado para os leitores existentes. A agenda usa disponibilidade semanal e intervalo de atendimento por profissional. A guarda serializa as gravações em replica set. No MongoDB standalone, a exclusão mútua vale dentro do processo. |
| Evolução e faturamento | `execucao.routes.js`, `tiss.encaminhamento.js`, `tiss.assistencial.service.js`, `ExecucoesPendentesTiss.jsx` e `FilaTiss.jsx` encaminham a sessão após a resposta clínica. Em caso de indisponibilidade fiscal, a origem assinada fica disponível na seção de pendências. O vínculo pode ser retentado por uma conta autorizada. |
| Conferência XML | `tiss.preparo.js` reusa conselho, registro e UF do perfil. A leitura de CBO usa o tipo oficial do XSD verificado. A prévia identifica a sessão com CBO incompatível e o fechamento mantém o XSD e as reservas transacionais. |

A auditoria foi dividida entre catálogo, agenda e E2E. A revisão independente final identificou a seleção do campo de senha no Safari, a reconciliação de registros profissionais divergentes e a ordem de encerramento do WebDriver. Os três ajustes foram aplicados.

## Evidências e pendências

Em 30 de novembro de 2026, a suíte padrão registrou 154 testes de backend aprovados, três cenários opt-in e sete testes de frontend aprovados. A verificação incluiu o pacote TUSS 202609, o XSD oficial 04.03.00, regressão legada, RBAC, escopo por clínica e idempotência. O build Vite foi executado com ambiente isolado.

O Plan Canvas ficou indisponível na porta 4517 e as suítes com MongoDB real ficaram bloqueadas em `127.0.0.1` no sandbox. Em execução posterior fora do sandbox, o mantenedor reportou 17 testes, 16 aprovados, uma falha e zero ignorados. Foram aprovados os cenários de agenda, concorrência, isolamento, autorizações e fechamento transacional. O Safari completou os passos 1 e 2. A jornada completa, a revisão renderizada, a atualização direta do CADOP pela rede e a medição de 50 guias em três minutos seguem pendentes. [Comando e fluxo de aceitação](OPERACAO.md#e2e-com-mongodb-real)

## Diagnóstico do clique no Safari

A linha 333 da execução relatada acionava **Adicionar tarifa** no formulário de contrato. É um botão de tipo `button`. Ele fica habilitado quando as edições TUSS foram carregadas e o formulário está livre de uma gravação. O clique adiciona uma linha local. A validação do formulário e a gravação ocorrem ao salvar o contrato.

O auxiliar antigo considerava a existência de um retângulo no layout como condição para clicar. O Bootstrap permite rolagem suave na página e o Dashboard tem cabeçalho fixo. O clique podia ser enviado durante a rolagem ou com o ponto central encoberto. Além disso, uma mensagem vazia no JSON do WebDriver ocultava o código de erro. O registro original permite localizar o comando, mas o motivo específico da resposta do Safari permanece sem confirmação. [Especificação do clique WebDriver](https://www.w3.org/TR/webdriver2/#element-click)

O teste agora confirma o elemento dentro da área visível, o ponto central livre e a estabilidade da posição em duas leituras antes de usar o clique nativo. A falha gera um diagnóstico com o estado do controle, o eventual bloqueador e os campos inválidos, com capturas enquanto a sessão estiver disponível. Passaram três regressões do auxiliar para código W3C com mensagem vazia, rolagem e controles encobertos ou desabilitados. A nova tentativa opt-in no sandbox registrou `listen EPERM` no `contexto.json` antes de abrir o Safari. A correção precisa de uma nova execução real.

## Diagnóstico do preenchimento da autorização

A nova execução real completou seis etapas. Em `backend/.cache/tiss-e2e/falha-8svOjO`, o `dom.txt` mostra **Procedimento 1** e a opção TUSS no formulário de autorização. O `contexto.json` registra o campo habilitado, a seleção vazia e o rótulo lido pelo primeiro nó de texto como **Procedimento**. A busca exata da automação perdia o número renderizado no segundo nó. A interrupção aconteceu antes de **Salvar autorização**.

O `TimeoutError` veio do transporte para `execute/sync` do Safari WebDriver. A captura de tela também expirou e o DOM foi obtido depois. A evidência confirma o defeito da busca no teste e deixa em aberto a causa específica da demora do Safari.

O auxiliar de preenchimento e o diagnóstico agora leem todos os nós de texto diretos do rótulo. A regressão reproduziu a falha com dois nós e passou após a mudança. Ela também verifica que o teste só seleciona uma opção oferecida. Os limites de tempo e as validações da tela foram preservados. [Comando exclusivo do E2E](OPERACAO.md#e2e-com-mongodb-real)

## Diagnóstico da confirmação de procedimentos

A execução real completou as etapas 1 a 8 e os cenários de vencimento da autorização, disputa pelo horário, cancelamento e reutilização. Em `backend/.cache/tiss-e2e/falha-G51w27`, a captura e o DOM mostram a evolução aberta e as assinaturas registradas. O botão **Confirmar procedimentos** está ausente e o formulário de confirmação ainda não foi aberto.

A tela exigia `item.clinicaId` para exibir o botão. A consulta do histórico aplica a projeção padrão do schema de evolução, que omite esse campo com `select: false`. A regressão reproduziu a ausência da informação de elegibilidade na resposta da API. A negativa de acesso do profissional ao painel TISS era esperada e pertence a uma permissão distinta da confirmação clínica.

O histórico consulta o campo internamente quando o perfil autenticado pode confirmar no contexto da clínica e devolve `podeConfirmarExecucao`. O indicador considera clínica do paciente e da evolução, autoria, registro profissional, assinatura válida e cancelamento. O frontend usa esse indicador. O servidor continua validando a origem, os vínculos com a agenda e as regras do encaminhamento. A confirmação clínica conserva sua independência do faturamento.

O E2E agora abre a linha de evolução com clique nativo e verifica o registro da assinatura antes de buscar o botão. Passaram 19 regressões focadas em histórico, execução clínica, encaminhamento, assinatura e automação Safari. O build Vite isolado passou. A nova tentativa de E2E no sandbox parou em `listen EPERM` antes de iniciar o navegador. [Comando exclusivo do E2E](OPERACAO.md#e2e-com-mongodb-real)

## Diagnóstico da contagem após o fechamento

O mantenedor confirmou as dez primeiras etapas no Safari, incluindo as duas execuções clínicas e a transferência automática da sessão autorizada. O DOM, a captura e o contexto de `backend/.cache/tiss-e2e/falha-Tcs869` registram **Lotes arquivados** e uma guia de R$ 125,50. Antes da linha 610, o teste confirmou um único lote no histórico e a rejeição de uma segunda cobrança com HTTP 409.

A linha 610 consulta o detalhe da autorização e exige `contagem.faturadas === 1`. A consulta lê o primário e já carrega as marcações em `emissoes`. O cálculo usava somente eventos de faturamento manual. O fechamento transacional grava a referência da sessão em `emissoes` e arquiva o lote na mesma transação. A fila e a preparação já consideram essa referência para excluir sessões emitidas.

O resumo da autorização agora conta uma vez cada sessão com evento manual ou marcação de emissão. A listagem lê apenas o identificador da sessão nas marcações. A correção se aplica aos fechamentos existentes e preserva a mesma asserção E2E e as garantias da transação.

A regressão de consulta e listagem reproduziu a contagem incompleta e passou após a correção. Passaram sete testes focados em contagem, projeção, fila, preparação, fechamento atômico e proteção contra duplicidade. O sandbox retornou `listen EPERM` antes de iniciar o E2E. O aceite no Safari permanece pendente. [Comando exclusivo do E2E](OPERACAO.md#e2e-com-mongodb-real)
