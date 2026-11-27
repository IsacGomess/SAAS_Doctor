# MED1 · Faturamento TISS

O checkout original do MED1 na branch `faturamento` contém a fundação (`f22f4f1`), a configuração contratual (`9933d97`) e a etapa de autorizações e sessões. O módulo permanece desativado por padrão.

## Ponto de retomada

- [Contratos implementados e fronteiras futuras](CONTRATOS.md)
- [Pesquisa pública e decisões de homologação](PESQUISA.md)

O acervo original está em `Documents/ChatGPT/Med1pe DEV/plans/med1-tiss/`. Ele contém `plano.md` e `plano.html`, `matriz.md` e `matriz.html`, `prototipo.html` e seus arquivos locais, `fluxo.html`, `CONTEXTO-DA-SESSAO.md` e `evidencias/`. O acervo preserva a matriz ANS e as referências de interface, incluindo as verificações anteriores do protótipo em desktop e celular. A sessão interativa do Plan Canvas depende de loopback, que o sandbox retornou como `EPERM`. O plano renderizado localmente está disponível no acervo.

## Entrega desta etapa

| Área | Arquivos e comportamento |
| --- | --- |
| Montagem | `backend/src/server.js` registra `/api/tiss` no Express existente, desativado por padrão. |
| Dados | `tiss.models.js` mantém catálogo ANS, concessões e vínculos. Entidades, unidades, contratos e coberturas registram autoria na criação. Contratos e coberturas mantêm revisões por clínica. |
| Serviço e API | `tiss.config.routes.js` e `tiss.config.service.js` expõem cadastros, histórico, consulta por data, regras, valores em centavos e termos TUSS. As rotas usam a sessão, assinatura, RBAC e proteção Origin/CSRF da fundação. |
| Autorizações e sessões | `tiss.autorizacao.*.js` implementa autorizações manuais com múltiplos procedimentos, registro individual da execução, comprovação de presença, cobrança já efetuada, vigência, saldo e alertas. As ações registram autoria, referência e revisão. |
| Catálogo TUSS | `backend/scripts/preparar-tuss22.py` verifica o SHA-256 do ZIP oficial da edição `202609` e normaliza a tabela 22 para os schemas de catálogos e termos. |
| Testes | `tissModels.test.js` e `tissRoutes.test.js` exercitam schemas e Express em processo. `tissMongo.test.js` prepara a verificação em uma instância MongoDB descartável. |
| Continuidade | `docs/tiss/` registra a entrega, a pesquisa e os contratos. |

O catálogo ANS aceita qualquer operadora identificada pelo registro. A preparação TUSS cobre a tabela 22. A publicação controlada dos catálogos, a validação com o faturista e a emissão seguem pendentes.

## Verificação local

- Passaram 97 testes do backend, incluindo o teste com o ZIP local, e 4 testes do frontend. A suíte Express em processo verificou JWT, Origin, CSRF e capacidade específica. O primeiro cenário de autorizações falhou antes da implementação porque a rota ainda estava ausente. Os testes seguintes cobriram data de execução, esgotamento por procedimento, repetição idempotente e disputa pela última sessão.
- A verificação de Mongoose exercitou casting, validação do evento e projeção de campos. Com transporte simulado, os 5.969 termos do ZIP oficial `202609` passaram pela inserção com validação dos schemas, publicação do manifesto e consulta de um termo pelo serviço na data de fim inclusiva.
- A revisão independente motivou a cifra da senha com chave externa, a validação da edição TUSS vigente na data da sessão, a referência única por linha de execução e cobrança e a projeção reduzida nas listagens.
- A conexão em `127.0.0.1` retornou `EPERM` antes da criação da instância. A política desta sessão rejeitou automaticamente o pedido de permissão para executar somente esse teste. A validação real dos índices, da atomicidade e da importação e consulta TUSS ficou pendente.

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

O piloto com XML oficial e medições na interface continua pendente. A meta é conferir e exportar 50 guias regulares em até 180 segundos, com dados completos.

## Próximas etapas e riscos

1. Executar o teste opt-in em um ambiente com `mongod` e permissão para loopback. Confirmar índices, concorrência, importação e consulta. Conferir o provisionamento, a publicação controlada e a configuração da chave de senha antes de habilitar o módulo.
2. Homologar com o faturista a seleção de cobertura, a política de vigência, a janela de envio, os limites de remessa e o agrupamento por contrato. Os parâmetros já são armazenados na revisão, e a aplicação na emissão será validada quando existir o motor de lotes.
3. Homologar a identidade da guia e a evidência de sessão e cobrança por operadora. Firmar os contratos de emissão, ZIP, espelhos PDF, rejeição parcial, reapresentação, baixa e estorno. Os perfis de portal variam e requerem homologação.
4. Antes da integração assistencial, revisar as fronteiras de clínica de agenda e fila e confirmar o contrato de execução real. Alterações de alto impacto e integração definitiva com os fluxos assistenciais exigem aprovação explícita.

## Backlog da agenda

Disponibilidade individual por profissional, unidade e especialidade, com faixas de trabalho no fuso da clínica, duração por procedimento, bloqueios, exceções e agendamentos recorrentes. A prevenção de conflitos pertence ao domínio Agenda e precisa cobrir gravações concorrentes e mudanças em séries. O adaptador futuro deve preservar uma referência estável de agendamento para rastreabilidade. Elegibilidade e cobrança continuam a usar a execução clínica confirmada e a autorização individual quando exigida. A disponibilidade e a agenda atuais estão fora desta entrega.
