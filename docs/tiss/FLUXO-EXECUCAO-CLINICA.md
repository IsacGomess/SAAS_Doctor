# Execução clínica a partir da agenda e do prontuário

## Histórico do fluxo anterior

- A criação do agendamento já validava e persistia cobertura, procedimento e autorização em `Appointment.convenio`. A listagem não apresentava seus nomes. O atalho antigo mostrava o código interno da cobertura e só aparecia em atendimentos de convênio.
- A alteração de status na agenda só gravava o estado administrativo. A evolução gravada pela interface guardava paciente e autor. O contexto do agendamento existia apenas na URL do atalho e no formulário separado de confirmação.
- O E2E anterior extraía a URL do atalho, abria a página pela automação, salvava e assinava a evolução, expandia o registro e acionava **Confirmar procedimentos**. Os cliques gravavam evoluções e execuções pela interface. As consultas diretas usadas para verificar persistência e os cenários negativos eram complementares.
- A fila de faturamento consulta eventos de realização ainda sem emissão. Marcar presença, mudar para Atendido ou salvar uma evolução sem confirmação deixava a fila vazia. Além disso, os filtros eram preenchidos com os próprios resultados da fila, então faltavam opções justamente quando nenhuma sessão tinha sido transferida. A investigação usou código e fixtures sintéticas.

## Regra vigente

**Confirmar presença** só altera o estado administrativo. **Marcar como atendido** atesta a realização de uma sessão do procedimento previsto no agendamento por convênio. A administração da clínica e o profissional responsável com cadastro clínico podem confirmar. A recepção mantém a confirmação de presença. A data civil segue `America/Recife`. O botão informa o intervalo que será registrado. Quem confirma pode informar horários diferentes, desde que já realizados no dia do atendimento. Uma confirmação válida registra o procedimento, o intervalo, o executante, quem confirmou e o instante da confirmação. O prontuário fica disponível para evolução e assinatura separadamente.

O PATCH de status reaproveita a coleção de execuções e o histórico de eventos da autorização. Um vínculo de agenda e uma chave de origem gerada no servidor protegem contra duplicidade. A transação grava o status, a execução e o débito quando há uma autorização elegível. A dispensa contratual reaproveita a realização sem autorização. Se faltar saldo ou se houver impedimento de vínculo, a execução fica pendente para a equipe financeira com o motivo retornado ao operador. O MongoDB precisa oferecer transações para confirmar ou desfazer a execução de convênio. O atendimento particular segue a atualização habitual de status.

Comprovação e assinatura digital, quando exigidas pelo contrato, aparecem como pendências. A primeira depende do registro da referência de um comprovante. A segunda continua bloqueando o fechamento se exigida. O motor mantém as demais regras vigentes de autorização, tarifação, formato, hash e XSD. Uma evolução ou assinatura registrada depois da confirmação conserva o documento clínico e o saldo da autorização.

**Desfazer confirmação** usa a mesma rota com o identificador da execução exibida. O servidor estorna o evento, devolve uma sessão, registra o responsável pela correção e restaura o estado anterior da agenda dentro da transação. Faturamento e estorno escrevem na mesma guarda por clínica. Uma sessão presente em lote fechado ou marcada como faturada rejeita estorno. A correção preserva o registro original e o histórico da autorização. Uma nova confirmação após um estorno recebe um novo identificador.

| Número exibido | Origem |
| --- | --- |
| Autorizadas | Quantidade cadastrada para o procedimento na autorização. |
| Agendadas | Agendamentos não cancelados da autorização e do procedimento ainda sem confirmação clínica. |
| Realizadas na autorização | Eventos de realização vinculados à autorização. Uma execução clínica com vínculo financeiro pendente aparece separadamente. |
| Restantes | Autorizadas menos realizações vinculadas. A reserva de horário não consome saldo. |
| A faturar | Realizações vinculadas ainda sem registro de faturamento ou emissão. Podem existir pendências impeditivas. |
| Faturadas | Realizações já contabilizadas no faturamento. |

Para registros antigos, o prontuário e o faturamento conservam evoluções, origens e snapshots existentes. O backend não preenche retroativamente os agendamentos marcados como atendidos. Uma confirmação explícita posterior continua sujeita aos controles de data, vínculo, permissão e saldo. Se o nome histórico estiver indisponível, a agenda mostra o código TUSS.

## Verificação

- As regressões locais cobrem escopo, bloqueio para recepção, saldo de 10 para 9, repetição, horários, evolução posterior sem novo débito, comprovação na fila e estorno antes e depois da emissão. O teste opt-in de MongoDB acrescenta concorrência entre duas confirmações e entre o estorno e o fechamento.
- Passaram **145 testes do backend** e **9 do frontend**. A validação isolada do XML usou o XSD oficial. O build e o lint direcionado passaram.
- O E2E registra presença, confirma pela agenda, desfaz e confirma novamente. Verifica a fila com comprovação pendente, registra a referência e valida o XML emitido. Depois testa o bloqueio do estorno, assina a evolução, confere o saldo e verifica o isolamento entre clínicas.
- A execução externa de 07/12/2026 aprovou **os 7 testes de MongoDB real em replica set descartável**, incluindo a disputa pela última sessão, unicidade das execuções, confirmações concorrentes pela agenda, corrida entre estorno e fechamento, integridade transacional e arquivamento XML.
- O Chromium aprovou as etapas 1 a 5 e falhou na verificação da etapa 6. No trace `falha-oess2O`, as duas coberturas foram gravadas com HTTP 201. O planejamento de **06/12/2026** devolveu HTTP 200 com `coberturas` e `autorizacoes`. A cobertura AMIL, sem contrato, começava em **07/12/2026**. A API excluiu corretamente essa cobertura fora de vigência e omitiu `pendencias`. O E2E agora declara o início da cobertura na data do atendimento e exige a pendência de contrato. A regressão de rota distingue a resposta anterior à vigência da resposta no primeiro dia de cobertura.

### Aceite integral em 07/12/2026

O mantenedor executou no Mac a jornada completa com Playwright, Chromium e MongoDB em replica set descartável. Foram aprovadas **12 de 12 etapas operacionais**, com **1 teste aprovado, 0 falhas e 0 ignorados**, em **32,174 segundos**.

- A agenda confirmou, estornou e reconfirmou a realização sem criar evolução clínica. O atendimento foi encaminhado automaticamente ao faturamento. O atendimento particular ficou fora do TISS.
- O estorno foi bloqueado após a emissão, e a assinatura posterior preservou o saldo da autorização. O isolamento entre clínicas e o HTTP 409 esperado para a proteção da vigência faturada foram confirmados.
- O download do XML, o hash e a validação pelo XSD oficial passaram.
- O limitador registrou **387 de 500 requisições utilizadas** e **113 disponíveis**. A variação foi de **zero requisições** em relação à jornada anterior e o piso de 50 disponíveis foi superado.

Com o E2E e os sete testes de MongoDB real aprovados, o aceite automatizado desta implementação está encerrado. A próxima etapa é a validação manual pelo mantenedor no VS Code.
