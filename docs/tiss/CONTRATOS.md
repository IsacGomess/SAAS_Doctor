# Contratos de integração TISS

A fundação usa o Express e o MongoDB do MED1. O namespace `/api/tiss` fica atrás do parser JSON e do limite de requisições já usados pelo aplicativo. A sessão autenticada determina a clínica. O convênio legado é consultado pelo identificador e pela clínica, e o vínculo fiscal é gravado em uma coleção TISS.

## API implementada

O namespace responde `404 TISS_DESABILITADO` por padrão. Quando `TISS_ENABLED=true`, todas as rotas exigem sessão válida, vínculo com clínica, assinatura ativa segundo a política atual do MED1 e uma concessão ativa `tiss.read` na clínica. Concessão ambígua é recusada. As respostas usam `Cache-Control: private, no-store`. As capacidades anunciadas cobrem a fundação.

| Operação | Contrato | Resultado |
| --- | --- | --- |
| `GET /api/tiss/contexto` | Sessão e capacidade de leitura. | `200` com `{ clinicaId, etapa: "fundacao", capacidades }` em `data`. |
| `GET /api/tiss/operadoras` | `limite` de 1 a 50, padrão 25, e `cursor` opcional com o registro ANS de seis dígitos da página anterior. | `200` com `{ itens, proximoCursor }` em `data`. Itens ordenados pelo registro ANS, preservando zeros à esquerda. |
| `GET /api/tiss/convenios/:convenioId/vinculo` | ID do convênio local. | `200` com `{ id, convenioId, operadoraId, criadoEm }` em `data`. `404` para vínculo ausente na clínica da sessão. |
| `POST /api/tiss/convenios/vinculos` | JSON com `convenioId`, `operadoraId` e `requestId` UUID. Exige `tiss.config.manage`, Origin e duplo token CSRF além da leitura. | `201` com o vínculo e `Location`. `200` com o mesmo vínculo na repetição do comando. `409` para mesma solicitação com dados diferentes ou um convênio já vinculado por outro comando. |

O corpo de resposta segue `{ success, data }` ou `{ success: false, code, message }` para erros próprios do módulo. `400` indica entrada inválida. `401` e os erros de assinatura e Origin conservam o comportamento dos middlewares do MED1. A mensagem de CSRF permanece compatível com o cliente existente. `503 TISS_INDICES_INDISPONIVEIS` indica ausência de índice único requerido para catálogo ou vínculo.

O identificador da solicitação pertence à clínica e ao ator que emitiu o comando. A relação `(clinicaId, convenioId)` e a chave `(clinicaId, criadoPor, requestId)` têm índices únicos verificados antes da escrita. O vínculo e a autoria são gravados em uma inserção. Uma repetição após conflito no Mongo resolve o vínculo pelo comando original. O catálogo exige unicidade do registro ANS antes de listar ou vincular.

Convênio e operadora precisam estar ativos quando consultados para o primeiro vínculo. A desativação posterior pode ocorrer durante a operação. A relação preserva a referência para conferência. A preparação de cobrança deve revalidar atividade, elegibilidade e vigência na data pertinente. O módulo registra autoria, instante e solicitação no próprio vínculo. A trilha de consultas, recusas, baixas e exportações entra nas etapas que introduzirem essas operações.

## Dados da fundação

| Modelo | Identidade e regra |
| --- | --- |
| `OperadoraTiss` | Cadastro global por registro ANS de seis dígitos, nome e situação. O catálogo será alimentado por fonte aprovada. |
| `ConcessaoTiss` | Uma concessão por usuário e clínica, capacidades explícitas e revogação. A fundação consulta o primário e recusa duplicatas. |
| `ConvenioOperadora` | Relação persistida entre o convênio da clínica e a operadora global. Criação e autoria são a mesma gravação. |
| `EntidadeFaturadoraTiss` e `UnidadeExecutanteTiss` | Identidades distintas por clínica. Documento com formato de CPF ou CNPJ, inclusive CNPJ alfanumérico. CNES de sete dígitos quando informado. Homologar identificações antes de habilitar cobrança. |
| `ContratoTissVersao` | Código e versão por clínica, referências de operadora, faturadora e unidade, código do prestador, vigência, versão de comunicação, formato de remessa e limite por lote. O limite armazena 1 a 100. A divisão futura aplica também o teto operacional de 50. |
| `CoberturaPacienteTiss` | Várias coberturas por paciente, cada uma com contrato identificável, vigência e carteira. A projeção padrão exclui a carteira e o documento fiscal da entidade. |

Datas de vigência são datas-calendário em intervalo [início, fim exclusivo). A validade da carteirinha é um campo independente. Os schemas de contrato e cobertura são bases para a próxima etapa. Os serviços futuros validarão referências na clínica, sobreposição de vigência e seleção explícita de cobertura na ocorrência. A aplicação mantém criação automática de coleções e índices desabilitada para os modelos TISS. O provisionamento posterior deve criar e conferir os índices em ambiente isolado, inclusive catálogo, concessões e vínculo. A conta do aplicativo precisa poder consultar os índices exigidos.

## Fronteiras futuras

**Agenda e disponibilidade.** O domínio de agenda possui a intenção, os horários planejados e os vínculos com profissional e clínica. A disponibilidade individual deve ser consultável pela agenda para propor horários. O faturamento recebe somente um identificador opcional de agendamento como rastreabilidade. O contrato financeiro usa a execução confirmada e a data do procedimento.

**Atendimento e evolução.** O domínio assistencial confirma o episódio e seus itens estruturados. Contrato proposto da projeção de saída `{ clinicaId, episodioId, revisao, pacienteId, solicitanteId, executanteId, realizadoEm, fuso, agendamentoId?, itens: [{ itemId, tabela, codigo, quantidade, realizadoEm }] }`. A leitura é paginada e retorna revisões confirmadas da clínica. A preparação TISS é idempotente por episódio e revisão. Uma revisão clínica revalida guias abertas e preserva os snapshots emitidos. O fluxo clínico confirma e grava o realizado com o faturamento indisponível. O TISS recebe o mínimo fiscal e não deriva execução de texto de evolução ou de estado da agenda.

**Autorizações.** Um registro manual documenta origem, escopo, validade, cobertura e quantidade autorizada. Cada sessão confirmada tem sua própria linha rastreável. A reserva por autorização e item será feita junto da reserva de cobrança para impedir consumo duplicado e preservar desistências e estornos. A clínica confirma exigência e janela por contrato. O TISS não completa senhas, datas ou apontamentos assistenciais ausentes.

**Emissão e conciliação.** Planejar operações de previsão e emissão por perfil compatível com revisão e idempotência. A divisão organiza guias em lotes XML pequenos e mantém a remessa ZIP como agrupamento configurável. Lote, arquivos e protocolo têm identidades separadas. XML/TUSS e regras de negócio terão validação versionada, histórico imutável e controle de download. O espelho PDF individual e consolidado usa a revisão faturada. Eventos manuais de envio, protocolo, aceitação ou rejeição e pagamentos operam sobre IDs de lote e guia ou item e preservam bruto, glosa e retenções efetivas separados do líquido. Estorno é evento compensatório auditável referenciado à baixa original.

O protótipo de referência mantém quatro abas, navegação de teclado, retorno de foco no drawer e tratamento de carregamento, vazio, erro, parcial, sucesso e permissão. A futura UI usa os componentes React e o cliente HTTP do MED1. Validar desktop, tablet e celular com um fluxo E2E que selecione 50 guias, mostre exclusão de pendências, confira o resumo e baixe o artefato validado. Medir 180 segundos no piloto com dados completos.
