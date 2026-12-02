# Contratos de integração TISS

A fundação usa o Express e o MongoDB do MED1. O namespace `/api/tiss` fica atrás do parser JSON e do limite de requisições já usados pelo aplicativo. A sessão autenticada determina a clínica. O convênio legado é consultado pelo identificador e pela clínica, e o vínculo fiscal é gravado em uma coleção TISS.

## API implementada

O namespace responde `404 TISS_DESABILITADO` por padrão. Quando `TISS_ENABLED=true`, todas as rotas exigem sessão válida, vínculo com clínica, assinatura ativa segundo a política atual do MED1 e uma concessão ativa `tiss.read` na clínica. Concessão ambígua é recusada. As respostas usam `Cache-Control: private, no-store`.

| Operação | Contrato | Resultado |
| --- | --- | --- |
| `GET /api/tiss/contexto` | Sessão e capacidade de leitura. | `200` com `{ clinicaId, etapa: "fundacao", capacidades }` em `data`. |
| `GET /api/tiss/operadoras` | `limite` de 1 a 50, padrão 25, e `cursor` opcional com o registro ANS de seis dígitos da página anterior. | `200` com `{ itens, proximoCursor }` em `data`. Itens ordenados pelo registro ANS, preservando zeros à esquerda. |
| `GET /api/tiss/convenios/:convenioId/vinculo` | ID do convênio local. | `200` com `{ id, convenioId, operadoraId, criadoEm }` em `data`. `404` para vínculo ausente na clínica da sessão. |
| `POST /api/tiss/convenios/vinculos` | JSON com `operadoraId`, `requestId` UUID e `convenioId` opcional para reaproveitar um convênio específico. Exige `tiss.config.manage`, Origin e duplo token CSRF além da leitura. | `201` com vínculo novo e `Location`. `200` em reexecução ou reaproveitamento do vínculo da mesma clínica. `409` para solicitações divergentes ou vínculos incompatíveis. |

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
| `GET /contratos` | Lista revisões da clínica com identidade, situação, referências e vigência declarada. Aceita `operadoraId` como filtro. |
| `POST /contratos` | Cria a primeira revisão. Aceita `nome` e `rascunho`. O código pode ser gerado pelo servidor. |
| `GET /contratos/:codigo` | Retorna a última revisão gravada. `?versao=N` consulta uma revisão histórica e `?data=AAAA-MM-DD` seleciona a vigente na data. O detalhe inclui a vigência efetiva. |
| `POST /contratos/:codigo/revisoes` | Cria uma revisão com `expectedRevision` igual à última versão gravada. Para rascunho, faturadora, unidade, credenciamento e tarifas podem ficar pendentes. |
| `GET /convenios/:convenioId/contratos?data=AAAA-MM-DD` | Lista os contratos elegíveis vinculados ao convênio da clínica, com código e nome, conforme vigência e disponibilidade de tarifa TUSS. |
| `GET /contratos/:codigo/tarifas/:codigoTuss?data=AAAA-MM-DD` | Retorna valor em centavos, exigência de autorização e versões do contrato e do TUSS. Verifica a vigência de ambos na data. |
| `GET /pacientes/:pacienteId/coberturas` | Lista coberturas e revisões do paciente na clínica. A carteira é excluída das respostas. |
| `POST /pacientes/:pacienteId/coberturas` | Grava a carteira, validade opcional, estado e vigência. Aceita `convenioId` com `codigoContrato` opcional e preserva o formato legado com `codigoContrato` explícito. Gera o código quando omitido. |
| `GET /pacientes/:pacienteId/coberturas/:codigo` | Retorna a última revisão ou aceita `?versao` ou `?data`. A consulta por data exige cobertura e carteira vigentes. A elegibilidade contratual é verificada nas transições assistenciais e financeiras. |
| `POST /pacientes/:pacienteId/coberturas/:codigo/revisoes` | Grava `codigoContrato`, `ativo`, `vigencia` e `expectedRevision`. Herda a carteira e sua validade quando omitidas. `validadeCarteira: null` remove a data de expiração declarada na nova revisão. |
| `GET /tuss/22/:codigo?versao=AAAAMM&data=AAAA-MM-DD` | Consulta termo da edição publicada na data, com fonte, SHA-256 e datas ANS. |
| `GET /tuss/22/pesquisa?q=texto&data=AAAA-MM-DD` | Pesquisa por nome ou código. Aceita `versao` para consultar uma edição específica. Retorna a edição selecionada, termos vigentes e motivo distinto para código exato ausente ou fora da vigência. |

Os campos contratuais são `operadoraId`, `entidadeFaturadoraId`, `unidadeExecutanteId`, `codigoPrestador`, `vigencia`, `comunicacao`, `formatoRemessa` (`xml` ou `zip`), `limiteGuias`, `ativo`, `regras`, `catalogoTussVersao` e `tarifas`. Faturadora, unidade, contrato e paciente são resolvidos na clínica da sessão. A operadora é global no catálogo ANS. Cadastros de faturadoras e unidades têm identidade estável e podem ser substituídos em novas revisões contratuais. Mudar a operadora de um contrato ou o contrato de uma cobertura exige outro código.

`regras` registra `autorizacao` (`sempre`, `nunca` ou `por_procedimento`), `agruparPorCompetencia`, `separarSeriados` e os parâmetros opcionais `prazoEnvioDias` e `limiteArquivoBytes`. A revisão aceita os booleanos opcionais `exigirSeriadoCompleto`, `guiaUnicaPorAutorizacao`, `exigirComprovacao`, `permitirValorZero` e `exigirAssinaturaDigital`. O limite de guias informado deve ficar entre 1 e 100. O motor aplica o menor valor entre o limite contratual e 50. As tarifas são o conjunto daquela revisão. Cada código aparece uma vez, com `valorCentavos` inteiro e `exigeAutorizacao` obrigatório apenas para a regra `por_procedimento`. Uma edição TUSS publicada é obrigatória quando há tarifas. Os códigos devem estar vigentes no início da revisão. [Motor SP/SADT](MOTOR.md)

`vigencia` recebe `inicio` e `fim` opcional, com fim exclusivo. O contrato usa a última revisão publicada já iniciada. Rascunhos ficam no histórico e fora das consultas de elegibilidade. Uma publicação retroativa é aceita quando o recorte preserva os faturamentos existentes. A guarda da clínica serializa publicação, fechamento e registro manual de cobrança. A competência mensal limita a correção quando já há um lote consolidado. A cobrança manual é correlacionada à data da realização da mesma sessão.

O histórico conserva `vigenciaDeclarada`. O detalhe acrescenta `vigenciaEfetiva`, que encerra a revisão na primeira data em que uma publicação posterior prevalece. A validade da carteirinha inclui o último dia informado. Uma cobertura pode existir sem contrato definido. O planejamento exige um único contrato elegível ou uma seleção explícita da clínica. Depois de registrada a autorização, sua associação é validada novamente na realização e no fechamento. Coberturas legadas sem código ou versão continuam visíveis.

Escritas de revisão acrescentam documentos com autoria e instante. A unicidade por clínica e versão resolve disputas por `expectedRevision`. Um conflito informa a necessidade de recarregar a revisão. As chaves opcionais novas usam índices únicos parciais para coexistir com registros legados. O provisionamento verifica as chaves e seus filtros antes das gravações. [Índices únicos e parciais do MongoDB](https://www.mongodb.com/docs/manual/core/index-partial/)

## Preparação do catálogo TUSS

O normalizador recebe o ZIP oficial de representação em saúde da edição `202609`, confere seu SHA-256 e retorna um JSON com `{ catalogo, termos }`. Ele preserva os códigos de oito dígitos e as datas de início, fim e implantação. A consulta trata o fim de vigência TUSS como inclusivo. A data de fim de implantação permanece disponível para conferência. [Pacote oficial ANS 202609](https://www.ans.gov.br/arquivos/extras/tiss/Padrao_TISS_Representacao_de_Conceitos_em_Saude_202609.zip) · [Componente Organizacional, itens 109.4.1 e 109.6](https://www.gov.br/ans/pt-br/assuntos/prestadores/padrao-para-troca-de-informacao-de-saude-suplementar-2013-tiss/PadroTISS_ComponenteOrganizacional_202609.pdf)

```sh
python3 backend/scripts/preparar-tuss22.py /caminho/Padrao_TISS_Representacao_de_Conceitos_em_Saude_202609.zip > /tmp/tuss22-202609.json
```

O comando trabalha localmente com arquivos. Para publicar uma edição em futura rotina controlada, valide todos os termos e seus totais após o provisionamento dos índices. Disponibilize primeiro os termos e registre o manifesto da edição por último. A consulta exige esse manifesto. A parcela pública de TUSS fica separada das tarifas de cada clínica.

## Autorizações e sessões

Os caminhos são relativos a `/api/tiss`. Todas as rotas de autorizações exigem `tiss.read` e `tiss.auth.manage`. Cada gravação passa por Origin e CSRF e recebe `requestId` UUID. A clínica é determinada pela sessão. A gravação retorna `201` e uma repetição idêntica retorna o mesmo registro em `200`. Reutilizar o UUID para outros dados ou outra autorização na mesma operação retorna `409`.

| Operação | Entrada e resultado |
| --- | --- |
| `POST /autorizacoes` | `pacienteId`, `solicitanteId`, `codigoCobertura`, `codigoContrato`, `numeroGuia`, `senha` se emitida, `dataAutorizacao`, `vigencia` com `inicio` e `fim` e `procedimentos` com `{ codigoTuss, quantidadeAutorizada }`. Retorna identidade, versões, quantidades concedidas e autoria. |
| `GET /autorizacoes` | Filtro opcional `pacienteId`, `cursor`, `limite` de 1 a 50 e `data` para os alertas. Retorna `{ itens, proximoCursor }`. |
| `GET /autorizacoes/:id` | Retorna quantidades totais e por procedimento, alertas e histórico das sessões com autoria e referências. `data` é opcional. |
| `POST /autorizacoes/:id/sessoes` | `codigoTuss`, `dataRealizacao` e `referencia` da execução confirmada. Retorna o ID individual da sessão e as revisões aplicadas. |
| `POST /autorizacoes/:id/sessoes/:sessaoId/comprovacao` | `referencia` do comprovante. Registra evidência de uma sessão realizada. Um comprovante pode referir-se a mais de uma sessão. |
| `POST /autorizacoes/:id/sessoes/:sessaoId/faturamento` | `referencia` da linha de cobrança já efetuada. Registra o fato para uma sessão comprovada. Um documento de cobrança com várias sessões usa uma referência por linha. |

Em `GET /autorizacoes?visao=faturamento`, a projeção de fila usa `tiss.billing.manage` com `tiss.read`. Aceita `pacienteId`, `cursor` e `limite` até 50. Retorna nomes e referências fiscais de autorização e sessão no escopo da clínica, excluindo sessões já faturadas ou emitidas. O cursor é decrescente e pode haver páginas de autorizações com todas as sessões concluídas. As demais operações com autorizações exigem `tiss.auth.manage`.

A criação resolve paciente, cobertura e profissional solicitante ativo na clínica e usa o contrato vigente no início do período. Os procedimentos precisam constar na edição publicada da tabela 22 configurada no contrato. Cada código aparece uma vez e a autorização comporta até 1.000 sessões somadas. A identificação da guia é única por clínica, operadora e código do prestador. A autorização mantém as versões de contrato, cobertura e TUSS usadas no cadastro. A senha fica cifrada com AES-256-GCM fora das projeções e respostas. Quando informada, exige `TISS_AUTORIZACAO_KEY` com 32 bytes aleatórios em Base64, fornecidos por um gerenciador de segredos. A cifra e o verificador HMAC de idempotência têm chaves derivadas distintas. A rotação da chave requer um procedimento que preserve os registros e replays da versão anterior.

A realização consome uma unidade do procedimento e exige uma data já ocorrida dentro da vigência da autorização. O último dia da autorização é inclusivo. `fim: null` representa autorização sem prazo declarado. A operação confere cobertura, credenciamento e TUSS do contrato vigente no dia e registra suas versões no evento. As referências de execução são únicas por item ou sessão na clínica. Se o mesmo encontro tiver vários procedimentos, cada item tem uma referência própria. Comprovação e registro de cobrança seguem em sequência e podem ser registrados depois do vencimento. A cobrança local registra a referência de uma operação já efetuada. Emissão e reapresentação pertencem às próximas etapas.

`disponiveis` é a quantidade concedida ainda sem realização, inclusive para lançamentos retroativos válidos. `vigenteNaData` e `alertas` indicam separadamente vencimento, proximidade de até sete dias e esgotamento total ou por procedimento. `data` altera o recorte da vigência e dos alertas. No detalhe e na listagem, `faturadas` conta uma vez cada sessão com evento de faturamento manual ou marcação de emissão confirmada. O fuso de referência para o dia atual é `America/Recife`.

A autorização e seus eventos são persistidos em um documento. A atualização condicionada à revisão acrescenta o evento e as chaves na mesma operação. A chave única multikey por clínica veda duplicidade de execução, linha de cobrança e solicitação entre documentos. O filtro veda repetições no mesmo documento. As quantidades são calculadas da sequência registrada. A autorização atual tem histórico de acréscimos e não oferece estorno ou alteração retroativa de sessões pela API. O piloto deve definir tratamento de correções e cancelamentos antes de habilitar a operação.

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
| `AutorizacaoTiss` | Guia por clínica e credenciamento, pacientes e revisões vinculados, procedimentos concedidos, histórico de eventos com autoria e chaves de unicidade por clínica. |
| `ExecucaoAssistencial` | Uma confirmação de procedimentos por evolução, com identidade dos itens, autoria clínica, data e vínculo opcional com agenda. O índice único parcial por clínica e agendamento evita duas confirmações do mesmo agendamento. |

A criação automática de coleções e índices permanece desabilitada nos modelos TISS. O provisionamento deve criar e conferir os índices em ambiente isolado, inclusive catálogo, concessões e vínculo. A conta do aplicativo precisa consultar os índices exigidos. O procedimento de teste isolado está no [registro de progresso](README.md). A preparação futura das guias precisa selecionar uma cobertura explícita na ocorrência e fixar as revisões utilizadas no registro de cobrança.

## Integração assistencial

| Operação | Contrato |
| --- | --- |
| `POST /api/patients/:patientId/evolutions/:evolucaoId/execucao` | O profissional ativo com registro e autor da evolução confirma `{ modalidade, dataRealizacao, agendamentoId?, itens: [{ codigoTuss, horaInicial?, horaFinal? }] }`. A clínica vem da sessão e do registro de origem. Retorna `201` com os IDs das linhas e `200` em repetição idêntica. Uma nova confirmação divergente da mesma evolução retorna `409`. |
| `GET /api/tiss/execucoes` | Lista confirmações de convênio da clínica, com `cursor`, `limite`, `pacienteId` e `data` opcionais. Uma origem inativa retorna apenas `evolucaoId` e `origemAtiva: false`. A paginação conserva o cursor em registros inativos. |
| `GET /api/tiss/execucoes/:evolucaoId` | Retorna o mínimo assistencial da execução validada, o nome do beneficiário, a identificação da clínica e as credenciais estruturadas do executante. O prontuário, CPF, carteira e anotações de agenda ficam fora da projeção. |
| `POST /api/tiss/autorizacoes/:id/sessoes/assistencial` | Recebe `{ evolucaoId, itemId, requestId }`. Resolve código, data, horário, autor e vínculo de agenda no registro da clínica. Confere paciente, cobertura, contrato, TUSS e saldo da autorização escolhida, e registra a sessão com referência à origem. |

A clínica validada do paciente é gravada nas novas evoluções da clínica. O registro de evolução, a assinatura e o fluxo particular continuam no módulo `patients`. A confirmação estruturada é uma operação própria que funciona com `TISS_ENABLED=false`. Ela exige uma evolução da clínica com registro de assinaturas concluído e intacto. O profissional confirma cada item em nome próprio, em data de realização até o dia do registro de assinaturas. `agendamentoId` é opcional e precisa corresponder à clínica, ao paciente, ao autor e ao dia quando informado. O índice único parcial de `execucoes_assistenciais` deve estar provisionado para confirmações vinculadas à agenda. Evoluções legadas sem clínica continuam no prontuário e ficam fora desta integração.

Cada confirmação representa uma data no fuso `America/Recife`. Cada linha representa uma sessão realizada de um procedimento TUSS 22. Quando informadas, as duas horas correspondem ao intervalo real daquela linha. A classificação `particular` ou `convenio` é explícita no atendimento. A projeção do TISS usa apenas o recorte de convênio e exige `tiss.read` e `tiss.auth.manage`. O TISS aplica Origin e CSRF na vinculação. A gravação na autorização usa as chaves de execução por evolução e item, inclusive para barrar referências manuais idênticas. Referências manuais históricas sem essa identidade exigem conciliação antes de vincular o mesmo atendimento.

Cancelamento ou perda do vínculo da origem aparece como pendência na autorização. Novas sessões, comprovações e registros de cobrança revalidam a origem. A conferência junto à gravação reduz a janela de concorrência. O cancelamento clínico e o saldo TISS são gravações independentes. O histórico e o saldo já consumido são preservados e ficam sujeitos à conciliação. A emissão futura precisa revalidar a origem antes de selar a guia.

## Fronteiras futuras

**Agenda e disponibilidade.** O domínio de agenda possui a intenção, os horários planejados e os vínculos com profissional e clínica. A disponibilidade individual deve ser consultável pela agenda para propor horários. O faturamento recebe somente um identificador opcional de agendamento como rastreabilidade. O contrato financeiro usa a execução confirmada e a data do procedimento.

**Atendimento e evolução.** O registro de origem já fornece evolução, marco da assinatura, paciente, executante, data, agenda opcional e itens individuais. O passo seguinte é projetar solicitações, participantes adicionais e contextos que exigem campos condicionais. A correção clínica revalida guias abertas e deve preservar os snapshots emitidos.

**Autorizações.** A vinculação atual seleciona explicitamente uma autorização da clínica e conserva a diferença entre solicitante e executante. A reserva e o estorno da cobrança serão tratados pelo fluxo de lotes com referência à sessão já registrada.

**Emissão e conciliação.** O motor de preparação e fechamento está descrito em [Motor SP/SADT](MOTOR.md). Eventos manuais de envio, protocolo, aceitação, rejeição e pagamentos usarão os IDs persistentes de lote, guia e item. O espelho PDF terá como origem o snapshot selado. Valores brutos, glosas e retenções permanecem dados distintos do líquido. O estorno será um evento compensatório referenciado à baixa original.

A interface usa os componentes React e o cliente HTTP do MED1. O contrato de experiência, as limitações das seções e os resultados do ensaio de 50 guias estão no registro da interface. [Interface do faturista](INTERFACE.md)
