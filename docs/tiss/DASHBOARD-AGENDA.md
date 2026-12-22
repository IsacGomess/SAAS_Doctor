# Agenda de hoje no Dashboard

O resumo usa o mesmo dia civil da página **Agenda**, em America/Recife. A data fica no cabeçalho e os horários da tabela usam esse fuso. O Dashboard oferece **Confirmar** e **Cancelar agendamento**. **Marcar como atendido** continua disponível na página **Agenda**, com a confirmação e a contabilização já validadas.

## Fila de espera e setores

O botão do Dashboard esperava `appointment.patientId`. O resumo enviava o nome do paciente e o identificador do agendamento, então a ação podia parar antes de chamar a API por falta do identificador do paciente.

Em **Status**, o setor escolhido é gravado no navegador e os demais nomes são inferidos das entradas existentes na fila. **Geral** continua como padrão. Um setor recém-digitado sem entradas não faz parte de um catálogo persistido da clínica. As entradas da fila guardam o nome do setor, e os agendamentos não guardam um vínculo com essas entradas. A verificação de duplicidade usada pelo botão era uma consulta do navegador seguida de uma inclusão, com espaço para concorrência.

Foi aplicada a alternativa prevista para este refinamento. O Dashboard retirou **Adicionar à fila de espera** e o seletor fixo. Um filtro fiel exige setores persistidos por clínica, vínculo com o agendamento e proteção de duplicidade no servidor. A página Status e os serviços atuais da fila conservam seu comportamento. Confirmar ou cancelar na Agenda de hoje continua usando o serviço existente, sem ações de faturamento.

Os testes direcionados verificaram a data e o horário de Recife, o escopo da clínica e as ações disponíveis no Dashboard. O mantenedor confirmou o aceite da jornada integrada no Mac em 08/12/2026. [Resultados da execução](REFINO-CONFERENCIA.md#aceite-automatizado-em-08122026)
