# MED1 · Faturamento TISS

O checkout original do MED1 na branch `faturamento` contém a fundação (`f22f4f1`), a configuração contratual (`9933d97`), as autorizações e sessões (`65f7ec5`), a integração assistencial (`c05fae3`) e o motor SP/SADT. O módulo permanece desativado por padrão.

## Ponto de retomada

- [Contratos implementados e fronteiras futuras](CONTRATOS.md)
- [Pesquisa pública e decisões de homologação](PESQUISA.md)
- [Motor SP/SADT, contratos e verificação isolada](MOTOR.md)
- [Auditoria operacional, correções e aceite da jornada](AUDITORIA-OPERACIONAL.md)
- [Confirmação pela agenda, estorno e aceite de 07/12/2026](FLUXO-EXECUCAO-CLINICA.md)
- [Revisão de autorizações e conferência do faturamento](REFINO-CONFERENCIA.md)
- [Agenda de hoje no Dashboard e decisão sobre setores](DASHBOARD-AGENDA.md)

O acervo original está em `Documents/ChatGPT/Med1pe DEV/plans/med1-tiss/`. Ele contém `plano.md` e `plano.html`, `matriz.md` e `matriz.html`, `prototipo.html` e seus arquivos locais, `fluxo.html`, `CONTEXTO-DA-SESSAO.md` e `evidencias/`. O acervo preserva a matriz ANS e as referências de interface, incluindo as verificações anteriores do protótipo em desktop e celular. A sessão interativa do Plan Canvas depende de loopback, que o sandbox retornou como `EPERM`. O plano renderizado localmente está disponível no acervo.

## Entrega desta etapa

| Área | Arquivos e comportamento |
| --- | --- |
| Montagem | `backend/src/server.js` registra `/api/tiss` no Express existente, desativado por padrão. |
| Dados | `tiss.models.js` mantém catálogo ANS, concessões e vínculos. Entidades, unidades, contratos e coberturas registram autoria na criação. Contratos e coberturas mantêm revisões por clínica. |
| Serviço e API | `tiss.config.routes.js` e `tiss.config.service.js` expõem cadastros, histórico, consulta por data, regras, valores em centavos e termos TUSS. As rotas usam a sessão, assinatura, RBAC e proteção Origin/CSRF da fundação. |
| Autorizações e sessões | `tiss.autorizacao.*.js` implementa autorizações manuais com múltiplos procedimentos, registro individual da execução, comprovação de presença, cobrança já efetuada, vigência, saldo e alertas. As ações registram autoria, referência e revisão. |
| Integração assistencial | `patients/execucao.*.js` confirma procedimentos fora da gravação da evolução. `tiss.assistencial.*.js` projeta clínica, paciente, profissional e agenda, e o TISS vincula itens de convênio a uma autorização pela API. |
| Catálogo TUSS | `backend/scripts/preparar-tuss22.py` verifica o SHA-256 do ZIP oficial da edição `202609` e normaliza a tabela 22 para os schemas de catálogos e termos. |
| Motor SP/SADT | `tiss.preparo.js`, `tiss.lote.js` e `tiss.emissao.*.js` preparam guias, conferem regras, dividem e fecham lotes, e recuperam XML ou ZIP selados. `tiss.xml.js` e `tiss.xsd.js` geram e validam 4.03.00. |
| Interface do faturista | `frontend/src/features/tiss/` integra a fila, a correção fiscal, a previsão, o fechamento e o download ao Dashboard. [Interface e verificação](INTERFACE.md) |
| Testes | `tissModels.test.js` e `tissRoutes.test.js` exercitam schemas e Express em processo. `tissMongo.test.js` prepara a verificação em uma instância MongoDB descartável. |
| Continuidade | `docs/tiss/` registra a entrega, a pesquisa e os contratos. |

O perfil de testes pode publicar o relatório oficial de operadoras ANS e a tabela TUSS 22. As clínicas vinculam convênios a operadoras do catálogo. A homologação com o faturista e com as operadoras segue pendente.

O backend pode habilitar o TISS no `npm run dev` e provisionar a concessão da conta administrativa indicada em um perfil de teste local. [Configuração de desenvolvimento](DESENVOLVIMENTO.md)

Os cadastros do prestador, as coberturas, as autorizações, o planejamento e a confirmação clínica compõem o fluxo operacional no Dashboard. [Auditoria, fluxo e roteiro E2E](OPERACAO.md)

## Verificação local

- Passaram 97 testes do backend, incluindo o teste com o ZIP local, e 4 testes do frontend. A suíte Express em processo verificou JWT, Origin, CSRF e capacidade específica. O primeiro cenário de autorizações falhou antes da implementação porque a rota ainda estava ausente. Os testes seguintes cobriram data de execução, esgotamento por procedimento, repetição idempotente e disputa pela última sessão.
- A verificação de Mongoose exercitou casting, validação do evento e projeção de campos. Com transporte simulado, os 5.969 termos do ZIP oficial `202609` passaram pela inserção com validação dos schemas, publicação do manifesto e consulta de um termo pelo serviço na data de fim inclusiva.
- A revisão independente motivou a cifra da senha com chave externa, a validação da edição TUSS vigente na data da sessão, a referência única por linha de execução e cobrança e a projeção reduzida nas listagens.

### Evidência de MongoDB local

O mantenedor executou manualmente `backend/tests/tissMongo.test.js` no Mac, fora do sandbox, com MongoDB `8.0.38` local e descartável. Reportou **4 testes aprovados, 0 falhas e 0 ignorados**. A validação local está encerrada para os índices e a unicidade por clínica, a preservação de cadastros legados, a importação e consulta da edição oficial TUSS `202609` e a concorrência pela última sessão autorizada.

Após o commit `c05fae3`, o mantenedor repetiu a suíte no MongoDB local descartável `8.0.38` e reportou **5 testes aprovados, 0 falhas e 0 ignorados**. A repetição cobre também a unicidade da confirmação vinculada ao agendamento e o bloqueio de novas transições com preservação da sessão após cancelamento da evolução. A validação local desse cenário assistencial está encerrada.

### Regressão da integração assistencial

Base `65f7ec5`. Passaram 102 testes do backend, incluindo o ZIP oficial com transporte simulado, e 4 testes do frontend.

| Fronteira | Verificação executada |
| --- | --- |
| Pacientes, evolução e cobrança particular | `patientUpdate.test.js`, `signItem.test.js`, `billingMode.test.js` e os cenários de `tissRoutes.test.js` confirmaram a compatibilidade e a gravação clínica com TISS desativado ou indisponível. |
| Agenda, pacientes, profissionais e clínica → execução | `tissRoutes.test.js` cobriu autoria, vínculo de agenda, data, isolamento e perda de vínculo da origem. A validação da agenda é somente leitura. |
| Execução → autorização TISS | `tissRoutes.test.js` cobriu campo clínico excluído da projeção, origem particular excluída, saldo, repetição, duplicidade e cancelamento. |

A revisão independente motivou o limite temporal de realização, a unicidade do agendamento, a revalidação antes de novas transições e a sinalização de origem inativa. O cenário de persistência correspondente consta da execução manual documentada acima.

### Regressão do motor SP/SADT

Base `c05fae3`. Passaram 115 testes do backend e 4 do frontend, sem falhas. A suíte verificou XML positivo e negativo no XSD ANS, MD5 sobre valores literais com ISO-8859-1, ordenação de elementos, ZIP, competências, limites, pendências, cancelamento e configuração concorrente, idempotência e a recuperação byte a byte do arquivo arquivado com persistência simulada. A revisão independente verificou o cálculo normativo e identificou ajustes no cache de consultas, na recuperação do comando e na guarda de fechamento. Os ensaios usaram dados sintéticos e catálogos públicos.

O novo cenário de MongoDB com replica set descartável foi interrompido ao abrir loopback no sandbox (`EPERM`). A execução real dos cinco cenários anteriores está registrada acima. O comando específico para validar o fechamento transacional está em [Motor SP/SADT](MOTOR.md).

### Correção de rollback em replica set

Na execução manual de `f9944a0` em MongoDB local 8.0.38, o mantenedor reportou dois testes aprovados e uma falha antes dos três cenários restantes. Na disputa de revisão contratual, um comando gravou e o outro foi rejeitado sem o status `409`.

Com a sessão real do driver e a escrita simulada, o teste de regressão reproduziu a perda do `E11000`. Durante o rollback, o Mongoose tentou restaurar `__v` em um subdocumento estrito e substituiu a exceção original por `StrictModeError`. A correção usa a sessão do driver diretamente nas revisões e no fechamento, com as mesmas opções transacionais e encerramento no `finally`. A regra de unicidade por clínica e a recuperação idempotente do comando continuam no serviço. O teste real ainda exige `409` e confere que apenas revisões confirmadas incrementaram a guarda.

A regressão passou com a correção e confirmou a repetição automática de um conflito de escrita rotulado. A suíte local do backend registrou 116 aprovações, 0 falhas e 1 teste opt-in ignorado.

No commit `f5ce5e9`, o mantenedor repetiu a suíte em MongoDB real 8.0.38, com replica set local descartável, e reportou **6 testes aprovados, 0 falhas e 0 ignorados**. A disputa por revisão manteve o conflito esperado. O fechamento concorrente publicou somente uma emissão e arquivou o XML validado na mesma transação das reservas. A pendência transacional está encerrada para esses cenários. As duas atualizações da sequência TISS passaram a pedir o documento atualizado com `returnDocument: 'after'`. [Comando de validação](MOTOR.md#provisionamento-local-e-teste)

Com dependências locais já disponíveis, a verificação pode ser repetida a partir de `backend/` com ambiente limpo e a suíte configurada para dados sintéticos.

```sh
env -i PATH="$PATH" NODE_ENV=test RESEND_API_KEY=med1-fixture-only node --test
```

O teste opt-in inicia um `mongod` do `PATH` e confirma diretório temporário, endereço, porta e banco de teste antes das gravações. Ele usa dados sintéticos para unicidade, escopo por clínica e disputa de saldo. Quando o ZIP local é informado, também importa a tabela 22, confere a contagem, publica o manifesto após os termos e consulta a edição pelo serviço. O teste encerra o processo criado e remove seu diretório ao finalizar.

```sh
env -i PATH="$PATH" NODE_ENV=test TISS_TEST_MONGOD=1 \
  TISS_TEST_TUSS_ZIP=/caminho/Padrao_TISS_Representacao_de_Conceitos_em_Saude_202609.zip \
  node --test tests/tissMongo.test.js
```

O piloto de portal e as medições na interface continuam pendentes. A meta é conferir e exportar 50 guias regulares em até 180 segundos, com dados completos.

## Próximas etapas e riscos

1. Conferir o provisionamento, a publicação controlada dos catálogos e a configuração da chave de senha antes de habilitar o módulo. Novas alterações no modelo de persistência exigem regressão nos cenários afetados.
2. Homologar com o faturista a seleção de cobertura, a política de vigência, a janela de envio, os limites de remessa, a numeração e o agrupamento por contrato. O motor já aplica as regras parametrizadas na revisão.
3. Homologar a identidade da guia e a evidência de sessão e cobrança por operadora. Firmar os contratos de emissão, ZIP, espelhos PDF, rejeição parcial, reapresentação, baixa e estorno. Os perfis de portal variam e requerem homologação.
4. Homologar cenários de assinatura, correções de sessões já vinculadas e espelho. O perfil GEAP está nas [referências e requisitos](PESQUISA.md).

## Backlog da agenda

A revisão operacional oferece jornada semanal por profissional, intervalos de 30 minutos em Recife e checagem de conflitos na recorrência existente. Permanecem no backlog disponibilidade por unidade e especialidade, duração por procedimento, fuso configurável, bloqueios, exceções e edição de séries. Elegibilidade e cobrança continuam a usar a execução clínica confirmada e a autorização quando exigida.
