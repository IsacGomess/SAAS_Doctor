# MED1 · Faturamento TISS

O checkout original do MED1 na branch `faturamento` contém a fundação (`f22f4f1`) e a etapa de configuração contratual. O módulo permanece desativado por padrão.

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
| Catálogo TUSS | `backend/scripts/preparar-tuss22.py` verifica o SHA-256 do ZIP oficial da edição `202609` e normaliza a tabela 22 para os schemas de catálogos e termos. |
| Testes | `tissModels.test.js` e `tissRoutes.test.js` exercitam schemas e Express em processo. `tissMongo.test.js` prepara a verificação em uma instância MongoDB descartável. |
| Continuidade | `docs/tiss/` registra a entrega, a pesquisa e os contratos. |

O catálogo ANS aceita qualquer operadora identificada pelo registro. A preparação TUSS desta etapa cobre a tabela 22. A publicação controlada dos catálogos e a homologação das regras, autorizações e emissão seguem pendentes.

## Verificação local

- Passaram 87 testes do backend e 4 testes do frontend. A suíte do router usa Express, JWT, Origin e CSRF em processo, com persistência simulada e dados sintéticos. Inclui tentativas concorrentes, repetição idempotente, consultas temporais e referências de outra clínica.
- Os 5.969 termos da tabela 22 do pacote `202609` passaram pela normalização e pela validação dos schemas Mongoose sem acesso a banco. Um arquivo com SHA-256 divergente foi recusado.
- A revisão independente apontou a distinção entre vigência declarada e efetiva, a correção de uma revisão para o mesmo início, a estabilização da consulta concorrente por data, a validação das referências de catálogo, a herança da carteira e a restrição de códigos usados em URLs. Os ajustes estão cobertos pelos testes de configuração.
- O ambiente recusou a abertura de socket em `127.0.0.1` com `EPERM` e não dispõe de `mongod`. A execução real dos índices continua pendente em um ambiente que permita processo descartável em loopback.

Com dependências locais já disponíveis, a verificação pode ser repetida a partir de `backend/` com ambiente limpo e a suíte configurada para dados sintéticos.

```sh
env -i PATH="$PATH" NODE_ENV=test RESEND_API_KEY=med1-fixture-only node --test
```

Para validar unicidade e concorrência no MongoDB, disponibilize `mongod` no `PATH` de um ambiente de desenvolvimento com loopback. O teste inicia seu próprio processo e confirma diretório temporário, endereço, porta e banco de teste antes das gravações. As operações usam fixtures sintéticas. O teste encerra o processo iniciado e remove seu diretório ao finalizar.

```sh
env -i PATH="$PATH" NODE_ENV=test TISS_TEST_MONGOD=1 node --test tests/tissMongo.test.js
```

O piloto com XML oficial e medições na interface continua pendente. A meta é conferir e exportar 50 guias regulares em até 180 segundos, com dados completos.

## Próximas etapas e riscos

1. Executar o teste opt-in num MongoDB isolado. Conferir permissões de leitura de índices, procedimento de provisionamento e publicação controlada dos catálogos antes de habilitar o módulo.
2. Homologar com o faturista a seleção de cobertura, a política de vigência, a janela de envio, os limites de remessa e o agrupamento por contrato. Os parâmetros já são armazenados na revisão, e a aplicação na emissão será validada quando existir o motor de lotes.
3. Firmar com o faturista os contratos de emissão, ZIP, espelhos PDF, rejeição parcial, reapresentação, baixa e estorno. Os perfis de portal variam e requerem homologação.
4. Antes da integração assistencial, revisar as fronteiras de clínica de agenda e fila e confirmar o contrato de execução real. Alterações de alto impacto e integração definitiva com os fluxos assistenciais exigem aprovação explícita.

## Backlog da agenda

Disponibilidade individual por profissional, unidade e especialidade, com faixas de trabalho no fuso da clínica, duração por procedimento, bloqueios, exceções e agendamentos recorrentes. A prevenção de conflitos pertence ao domínio Agenda e precisa cobrir gravações concorrentes e mudanças em séries. O adaptador futuro deve preservar uma referência estável de agendamento para rastreabilidade. Elegibilidade e cobrança continuam a usar a execução clínica confirmada e a autorização individual quando exigida. A disponibilidade e a agenda atuais estão fora desta entrega.
