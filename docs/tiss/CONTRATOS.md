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

## Configuração contratual

Os caminhos a seguir são relativos a `/api/tiss`. Cadastros, contratos, tarifas e coberturas exigem `tiss.config.manage` além de `tiss.read`. O termo TUSS exige `tiss.read`. As gravações validam Origin e CSRF e recebem `requestId` UUID. O primeiro comando retorna `201`. Sua repetição com os mesmos dados retorna `200` e o registro original. O mesmo identificador com outros dados para a mesma clínica, ator e operação retorna `409`. O hash do comando e os identificadores fiscais e da carteira ficam fora das respostas.

| Operação | Entrada e resultado |
| --- | --- |
| `GET /entidades-faturadoras`, `GET /unidades-executantes` | Lista cadastros da clínica. As listagens desta seção usam `limite` de 1 a 50, padrão 25, e `cursor` com o último ID retornado. A resposta tem `itens` e `proximoCursor`. |
| `POST /entidades-faturadoras` | Grava `codigo`, `nome` e `documento` com `tipo` e `numero`. O documento é excluído da resposta. |
| `POST /unidades-executantes` | Grava `codigo`, `nome` e `cnes` opcional. |
| `GET /contratos` | Lista revisões da clínica com identidade, situação, referências e vigência declarada. |
| `POST /contratos` | Cria a revisão 1 do `codigo`, com os campos contratuais descritos abaixo. |
| `GET /contratos/:codigo` | Retorna a última revisão gravada. `?versao=N` consulta uma revisão histórica e `?data=AAAA-MM-DD` seleciona a vigente na data. O detalhe inclui a vigência efetiva. |
| `POST /contratos/:codigo/revisoes` | Cria uma revisão com os campos contratuais completos e `expectedRevision` igual à última versão gravada. |
| `GET /contratos/:codigo/tarifas/:codigoTuss?data=AAAA-MM-DD` | Retorna valor em centavos, exigência de autorização e versões do contrato e do TUSS. Verifica a vigência de ambos na data. |
| `GET /pacientes/:pacienteId/coberturas` | Lista coberturas e revisões do paciente na clínica. A carteira é excluída das respostas. |
| `POST /pacientes/:pacienteId/coberturas` | Grava `codigo`, `codigoContrato`, `carteira`, `validadeCarteira` opcional, `ativo` e `vigencia`. |
| `GET /pacientes/:pacienteId/coberturas/:codigo` | Retorna a última revisão ou aceita `?versao` ou `?data`. A consulta por data exige cobertura e contrato vigentes e carteira dentro da validade declarada. |
| `POST /pacientes/:pacienteId/coberturas/:codigo/revisoes` | Grava `codigoContrato`, `ativo`, `vigencia` e `expectedRevision`. Herda a carteira e sua validade quando omitidas. `validadeCarteira: null` remove a data de expiração declarada na nova revisão. |
| `GET /tuss/22/:codigo?versao=AAAAMM&data=AAAA-MM-DD` | Consulta termo da edição publicada na data, com fonte, SHA-256 e datas ANS. |

Os campos contratuais são `operadoraId`, `entidadeFaturadoraId`, `unidadeExecutanteId`, `codigoPrestador`, `vigencia`, `comunicacao`, `formatoRemessa` (`xml` ou `zip`), `limiteGuias`, `ativo`, `regras`, `catalogoTussVersao` e `tarifas`. Faturadora, unidade, contrato e paciente são resolvidos na clínica da sessão. A operadora é global no catálogo ANS. Cadastros de faturadoras e unidades têm identidade estável e podem ser substituídos em novas revisões contratuais. Mudar a operadora de um contrato ou o contrato de uma cobertura exige outro código.

`regras` registra `autorizacao` (`sempre`, `nunca` ou `por_procedimento`), `agruparPorCompetencia`, `separarSeriados`, `prazoEnvioDias` e `limiteArquivoBytes`. Os dois últimos parâmetros são opcionais. O limite de guias informado deve ficar entre 1 e 100. O detalhe também informa o menor valor entre o limite contratual e 50 para uso futuro no lote. As tarifas são o conjunto daquela revisão. Cada código aparece uma vez, com `valorCentavos` inteiro e `exigeAutorizacao` obrigatório apenas para a regra `por_procedimento`. Uma edição TUSS publicada é obrigatória quando há tarifas. Os códigos devem estar vigentes no início da revisão.

`vigencia` recebe `inicio` e `fim` opcional, com fim exclusivo. A nova revisão pode começar na mesma data ou depois da revisão anterior. Na consulta por data, a revisão mais recente que já começou prevalece. Seu encerramento ou inativação deixa uma lacuna até uma próxima revisão. O histórico usa `vigenciaDeclarada`. O detalhe acrescenta `vigenciaEfetiva`, que termina no início da revisão seguinte quando este for anterior ao fim declarado, ou fica `null` para revisão inativa ou substituída desde o mesmo dia. A validade da carteira limita a consulta por data separadamente e inclui o último dia informado. Coberturas legadas sem código ou versão continuam na listagem. Sua associação a uma nova identidade exige conferência antes de uma eventual migração.

Escritas de revisão acrescentam documentos com autoria e instante. A unicidade por clínica e versão resolve disputas por `expectedRevision`. Um conflito informa a necessidade de recarregar a revisão. As chaves opcionais novas usam índices únicos parciais para coexistir com registros legados. O provisionamento verifica as chaves e seus filtros antes das gravações. [Índices únicos e parciais do MongoDB](https://www.mongodb.com/docs/manual/core/index-partial/)

## Preparação do catálogo TUSS

O normalizador recebe o ZIP oficial de representação em saúde da edição `202609`, confere seu SHA-256 e retorna um JSON com `{ catalogo, termos }`. Ele preserva os códigos de oito dígitos e as datas de início, fim e implantação. A consulta trata o fim de vigência TUSS como inclusivo. A data de fim de implantação permanece disponível para conferência. [Pacote oficial ANS 202609](https://www.ans.gov.br/arquivos/extras/tiss/Padrao_TISS_Representacao_de_Conceitos_em_Saude_202609.zip) · [Componente Organizacional, itens 109.4.1 e 109.6](https://www.gov.br/ans/pt-br/assuntos/prestadores/padrao-para-troca-de-informacao-de-saude-suplementar-2013-tiss/PadroTISS_ComponenteOrganizacional_202609.pdf)

```sh
python3 backend/scripts/preparar-tuss22.py /caminho/Padrao_TISS_Representacao_de_Conceitos_em_Saude_202609.zip > /tmp/tuss22-202609.json
```

O comando trabalha localmente com arquivos. Para publicar uma edição em futura rotina controlada, valide todos os termos e seus totais após o provisionamento dos índices. Disponibilize primeiro os termos e registre o manifesto da edição por último. A consulta exige esse manifesto. A parcela pública de TUSS fica separada das tarifas de cada clínica.

## Dados e provisionamento

| Modelo | Identidade e regra |
| --- | --- |
| `OperadoraTiss` | Cadastro global por registro ANS de seis dígitos, nome e situação. O catálogo será alimentado por fonte aprovada. |
| `ConcessaoTiss` | Uma concessão por usuário e clínica, capacidades explícitas e revogação. A fundação consulta o primário e recusa duplicatas. |
| `ConvenioOperadora` | Relação persistida entre o convênio da clínica e a operadora global. Criação e autoria são a mesma gravação. |
| `EntidadeFaturadoraTiss` e `UnidadeExecutanteTiss` | Identidades distintas por clínica. Documento com formato de CPF ou CNPJ, inclusive CNPJ alfanumérico. CNES de sete dígitos quando informado. Homologar identificações antes de habilitar cobrança. |
| `ContratoTissVersao` | Código e versão por clínica, com referências, regras e tarifas vigentes daquela revisão. |
| `CoberturaPacienteTiss` | Código e versão por clínica e paciente, com contrato, vigência e carteira. O mesmo paciente pode ter mais de uma cobertura. |
| `CatalogoTussTiss` e `TermoTussTiss` | Manifesto por edição e tabela, e termos por edição, tabela e código. Armazenam o catálogo público independente das tarifas contratuais. |

A criação automática de coleções e índices permanece desabilitada nos modelos TISS. O provisionamento deve criar e conferir os índices em ambiente isolado, inclusive catálogo, concessões e vínculo. A conta do aplicativo precisa consultar os índices exigidos. O procedimento de teste isolado está no [registro de progresso](README.md). A preparação futura das guias precisa selecionar uma cobertura explícita na ocorrência e fixar as revisões utilizadas no registro de cobrança.

## Fronteiras futuras

**Agenda e disponibilidade.** O domínio de agenda possui a intenção, os horários planejados e os vínculos com profissional e clínica. A disponibilidade individual deve ser consultável pela agenda para propor horários. O faturamento recebe somente um identificador opcional de agendamento como rastreabilidade. O contrato financeiro usa a execução confirmada e a data do procedimento.

**Atendimento e evolução.** O domínio assistencial confirma o episódio e seus itens estruturados. Contrato proposto da projeção de saída `{ clinicaId, episodioId, revisao, pacienteId, solicitanteId, executanteId, realizadoEm, fuso, agendamentoId?, itens: [{ itemId, tabela, codigo, quantidade, realizadoEm }] }`. A leitura é paginada e retorna revisões confirmadas da clínica. A preparação TISS é idempotente por episódio e revisão. Uma revisão clínica revalida guias abertas e preserva os snapshots emitidos. O fluxo clínico confirma e grava o realizado com o faturamento indisponível. O TISS recebe o mínimo fiscal e não deriva execução de texto de evolução ou de estado da agenda.

**Autorizações.** Um registro manual documenta origem, escopo, validade, cobertura e quantidade autorizada. Cada sessão confirmada tem sua própria linha rastreável. A reserva por autorização e item será feita junto da reserva de cobrança para impedir consumo duplicado e preservar desistências e estornos. A clínica confirma exigência e janela por contrato. O TISS não completa senhas, datas ou apontamentos assistenciais ausentes.

**Emissão e conciliação.** Planejar operações de previsão e emissão por perfil compatível com revisão e idempotência. A divisão organiza guias em lotes XML pequenos e mantém a remessa ZIP como agrupamento configurável. Lote, arquivos e protocolo têm identidades separadas. XML/TUSS e regras de negócio terão validação versionada, histórico imutável e controle de download. O espelho PDF individual e consolidado usa a revisão faturada. Eventos manuais de envio, protocolo, aceitação ou rejeição e pagamentos operam sobre IDs de lote e guia ou item e preservam bruto, glosa e retenções efetivas separados do líquido. Estorno é evento compensatório auditável referenciado à baixa original.

O protótipo de referência mantém quatro abas, navegação de teclado, retorno de foco no drawer e tratamento de carregamento, vazio, erro, parcial, sucesso e permissão. A futura UI usa os componentes React e o cliente HTTP do MED1. Validar desktop, tablet e celular com um fluxo E2E que selecione 50 guias, mostre exclusão de pendências, confira o resumo e baixe o artefato validado. Medir 180 segundos no piloto com dados completos.
