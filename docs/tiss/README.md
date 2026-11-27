# MED1 · Fundação do faturamento TISS

Em 27/11/2026, a fundação local foi implementada em `feature/tiss-fundacao` a partir de `0cf461e`, no worktree `SAAS_Doctor-tiss`. O checkout original `faturamento` preserva suas alterações locais.

## Ponto de retomada

- [Contratos implementados e fronteiras futuras](CONTRATOS.md)
- [Pesquisa pública e decisões de homologação](PESQUISA.md)

O acervo original está em `Documents/ChatGPT/Med1pe DEV/plans/med1-tiss/`. Ele contém `plano.md` e `plano.html`, `matriz.md` e `matriz.html`, `prototipo.html` e seus arquivos locais, `fluxo.html`, `CONTEXTO-DA-SESSAO.md` e `evidencias/`. O acervo preserva a matriz ANS e as referências de interface, incluindo as verificações anteriores do protótipo em desktop e celular. A sessão interativa do Plan Canvas depende de loopback, que o sandbox retornou como `EPERM`. O plano renderizado localmente está disponível no acervo.

## Entrega desta etapa

| Área | Arquivos e comportamento |
| --- | --- |
| Montagem | `backend/src/server.js` registra `/api/tiss` no Express existente, desativado por padrão. |
| Dados | `backend/src/modules/tiss/tiss.models.js` define catálogo ANS, concessões, vínculos, entidades faturadoras, unidades executantes, revisões de contrato e coberturas. |
| Serviço e API | `tiss.service.js` e `tiss.routes.js` expõem contexto, catálogo e consulta/criação de vínculo fiscal. Escopo clínico da sessão, assinatura, capacidades, Origin/CSRF, índices e autoria fazem parte do fluxo. |
| Testes | `backend/tests/tissModels.test.js` e `backend/tests/tissRoutes.test.js` cobrem validações de schema e o router com HTTP em memória e persistência simulada. |
| Continuidade | `docs/tiss/` registra a entrega, a pesquisa e os contratos. |

O catálogo está preparado para registros de qualquer operadora identificada pelo registro ANS. As cargas oficiais e as operações de contratos, tarifas, coberturas e autorizações são próximas etapas. A fundação mantém a emissão bloqueada até a implementação do fluxo fiscal, do motor versionado, das regras de negócio e da homologação.

## Verificação local

- TDD iniciou no commit `412a864`. Os dois arquivos de testes falharam na fase inicial porque modelos e router ainda não existiam. Após a implementação e a revisão, os 22 testes da fundação e os 56 testes preexistentes do backend passaram.
- A suíte rodou com Node.js `24.15.0`, ambiente limpo, credenciais sintéticas de SDK usadas pelos testes e sem URI de banco. Os testes do router exercitam Express, JWT, Origin e CSRF em processo, com modelos simulados. A corrida testa duas leituras iniciais simultâneas e uma falha de unicidade, seguida de recuperação do resultado idempotente.
- Cobertura de linhas dos arquivos TISS de `97,72%`, ramos de `91,30%` e funções de `100%`. A validação de persistência dos índices em um MongoDB isolado fica para a etapa seguinte.
- O build Vite passou. O lint do frontend apresentou 32 erros e 3 avisos da linha de base. O diff de frontend nesta etapa é vazio. O projeto não tem script de typecheck.
- A revisão independente verificou escopo e capacidades, revogação ambígua, unicidade, paginação e concorrência. O estado dos convênios precisa ser revalidado na preparação da cobrança.

Com dependências locais já disponíveis, a verificação pode ser repetida a partir de `backend/` com ambiente limpo e a suíte configurada para dados sintéticos.

```sh
env -i PATH="$PATH" NODE_ENV=test RESEND_API_KEY=med1-fixture-only \
  node --test --experimental-test-coverage --test-coverage-include='src/modules/tiss/*.js'
```

O piloto com XML oficial, MongoDB isolado e medições na interface do MED1 ainda está pendente. A meta continua sendo conferir e exportar 50 guias regulares em até 180 segundos, com dados completos.

## Próximas etapas e riscos

1. Validar índices num MongoDB isolado, com duas clínicas sintéticas. Definir o carregamento do catálogo público de operadoras e a origem versionada do TUSS. Conferir permissões, revogação e procedimento de provisionamento antes de habilitar o módulo.
2. Implementar configuração de entidade, unidade, contrato e cobertura. Tratar vigência sem sobreposição e verificar todas as relações de clínica. Configurar tarifas por vigência, janela, autorização, limite de guias, bytes e agrupamento por perfil.
3. Firmar com o faturista os contratos de emissão, ZIP, espelhos PDF, rejeição parcial, reapresentação, baixa e estorno. Os perfis de portal variam e requerem homologação.
4. Antes da integração assistencial, revisar as fronteiras de clínica de agenda e fila e confirmar o contrato de execução real. Alterações de alto impacto e integração definitiva com os fluxos assistenciais exigem aprovação explícita.

## Backlog da agenda

Disponibilidade individual por profissional, unidade e especialidade, com faixas de trabalho no fuso da clínica, duração por procedimento, bloqueios, exceções e agendamentos recorrentes. A prevenção de conflitos pertence ao domínio Agenda e precisa cobrir gravações concorrentes e mudanças em séries. O adaptador futuro deve preservar uma referência estável de agendamento para rastreabilidade. Elegibilidade e cobrança continuam a usar a execução clínica confirmada e a autorização individual quando exigida. A disponibilidade e a agenda atuais estão fora desta entrega.
