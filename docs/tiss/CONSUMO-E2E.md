# Consumo de requisições na jornada TISS

## Causa e linha de base

A execução real Chromium `falha-gRIFha` concluiu as 12 etapas operacionais e parou na consulta de lotes da segunda clínica após 29,270 s. A aba correta estava aberta. O POST de login da segunda clínica retornou 200, e a consulta de pacientes retornou 200 com apenas dois pedidos restantes no limite geral. A fila consumiu os dois restantes. O GET de lotes recebeu 429 com `RateLimit-Policy: 500;w=900`, `RateLimit-Remaining: 0`, `Retry-After: 877` e a mensagem do limitador geral.

O servidor monta `generalLimiter` em `/api` antes das rotas autenticadas. Ele usa a configuração do Express `trust proxy: 1` e a chave padrão do express-rate-limit 8.5.2, derivada de `req.ip`. Usa o armazenamento em memória do processo, janela de 900 s, limite de 500 e agrupamento IPv6 /56. A fixture envia todo o tráfego pelo proxy local do Vite ao Express em loopback. Há um único contador IPv4, `127.0.0.1`, para as duas clínicas e os diferentes logins. A troca de conta e de cookies não reinicia a janela. O middleware incrementa antes de saber se a resposta terminou e não exclui pedidos por status. O limitador adicional de login é de 20 por hora e pode substituir os cabeçalhos da resposta do login, embora a requisição também conte no limitador geral.

| Métrica do trace anterior à correção | Valor |
| --- | ---: |
| Respostas de API presentes no trace | 455 |
| GET /api/users/csrf-token | 56 |
| GET /api/billing/subscription | 46 |
| GET /api/clinics/me | 40 |
| GET /api/users/me | 36 |
| GET /api/tiss/convenios/vinculos | 21 |
| GET /api/tiss/contratos e GET /api/tiss/entidades-faturadoras | 17 cada |
| GET /api/tiss/unidades-executantes | 16 |
| Margem antes do login da segunda clínica | 46 |
| Respostas da segunda clínica no trace, a partir do login | 41 |
| Contador geral ao atingir a última resposta aceita antes da consulta de lotes | 500 |
| Contador geral no 429 de lotes | pelo menos 501 |

A diferença é de pelo menos 46 entre o contador geral no 429 e os 455 registros do trace. O cabeçalho de margem satura em zero, então aquela captura não informa o contador exato depois da saturação. Também não permite atribuir cada registro ausente a cancelamento, remontagem ou outra causa. No teste controlado com o middleware real, a requisição de número 501 foi a primeira bloqueada, mesmo alternando os cookies de duas sessões.

## Origens das repetições

- **Usuário e clínica.** Cada instância de `useAuth` inicializava com GET de usuário e, em sequência, GET de clínica. NavBar e páginas como Dashboard, Pacientes, Agenda e Minha Clínica montam consumidores do hook. Minha Clínica também consulta dados próprios, e o login consulta o nome da clínica. As leituras explícitas de atualização de cadastro continuam consultando o servidor.
- **Assinatura.** NavBar, menu lateral e páginas de pacientes, prontuário, clínica e planos consultavam o mesmo endpoint de modo independente, inclusive quando montavam simultaneamente.
- **CSRF.** A raiz da aplicação, o login, a inicialização de cada `useAuth` e o interceptor de mutações podiam iniciar a mesma leitura. No servidor o token é vinculado ao cookie de refresh. Ele deve ser obtido novamente após login, ou renovado na rejeição de CSRF.
- **Ambiente.** Com o Vite de desenvolvimento, o Strict Mode do React executa novamente efeitos de montagem. As leituras de TISS com cancelamento podem chegar ao Express mesmo quando a resposta é descartada no navegador. No build de produção não ocorre a repetição de efeitos de desenvolvimento, mas consumidores simultâneos, mudanças de página e recargas continuam possíveis. O E2E concentra toda a jornada em segundos, usa o mesmo IP e ainda faz consultas explícitas para verificar persistência e isolamento. Não há medição de tráfego da produção neste diagnóstico.

Em um backend com a configuração observada, usuários atrás do mesmo IP público ou gateway podem dividir o limite geral. Por exemplo, dez usuários que façam 50 requisições de API cada em 15 minutos esgotariam a margem do mesmo IP nessa instância. O IP observado pelo Express e a distribuição entre instâncias dependem da topologia de proxy. Esta análise não altera a configuração de produção.

## Correções e critério objetivo

As leituras simultâneas de inicialização de perfil e clínica e as consultas simultâneas de assinatura sem configuração específica passaram a compartilhar a promessa em andamento. Leituras subsequentes voltam ao servidor. Login e encerramento de sessão invalidam o compartilhamento anterior. O CSRF continua somente em memória, é reaproveitado na mesma sessão, tem busca concorrente deduplicada e continua sendo renovado na rejeição já tratada pelo interceptor. Um pedido anterior não pode sobrescrever o token em memória da nova sessão.

Na regressão controlada com quatro inicializações simultâneas, o volume passou de 16 chamadas para 4 — uma por endpoint. A renovação concorrente de CSRF iniciou somente uma consulta nova. Esses resultados medem o mecanismo, não o volume integral do Chromium após a correção.

A fixture agora observa o próprio middleware antes que outro limitador possa sobrescrever `req.rateLimit`. Emite totais por endpoint sem registrar cookie, corpo ou query string. O E2E exige uma chave de loopback, uma janela, total observado igual ao contador real, nenhuma rejeição geral e **pelo menos 50 requisições disponíveis** ao concluir (no máximo 450 usadas). O mesmo registro entra nas evidências em caso de falha. As verificações HTTP 200 das listas e os quatro acessos cruzados HTTP 404 continuam sendo critérios de aceite.

Separar as duas jornadas com processos Express e bancos descartáveis independentes evitaria que a verificação complementar dependesse da janela consumida pela jornada operacional. Para manter cobertura equivalente, o cenário de isolamento precisaria preparar um lote real arquivado, as referências válidas de autorização, contrato e agenda na clínica A, uma sessão administrativa distinta da clínica B e comprovar acesso permitido pela clínica A antes dos quatro 404 pela B. Mantive a jornada unificada nesta etapa, com um critério de consumo mensurável que continua exercitando a mesma troca de sessão e os mesmos registros.

Passaram 62 regressões de backend e quatro testes de sessão do frontend, além do build de produção local. A execução Chromium com contador foi interrompida pelo sandbox na abertura da porta descartável (`listen EPERM`). O total após a correção e a margem real permanecem pendentes de confirmação. [Comando para repetir no Mac](OPERACAO.md#e2e-com-mongodb-real)

## Execução real com a otimização de requisições

A execução em `falha-yeTYEF` durou 29,485 segundos. As 12 etapas operacionais e o isolamento da segunda clínica nos cadastros, agenda e XML passaram. O GET de lotes retornou 200, os quatro acessos cruzados retornaram 404 e o trace não registrou HTTP 429. A falha ocorreu somente na asserção final do contador.

A captura contém 346 registros do observador, com soma de 346 por endpoint, uma chave de loopback, uma janela e zero bloqueios. O trace do navegador contém 336 respostas de API. O menor saldo do limitador geral no trace foi 154, na resposta HTTP 404 ao download cruzado. O próprio cabeçalho anunciou o limite de 500, confirmando um contador de 346 naquele ponto, independentemente da soma do coletor. Entre os registros do observador houve 17 chamadas de CSRF, 20 de assinatura, 16 de clínica e 12 de usuário. A linha de base anterior contava respostas no trace, enquanto esses números vêm do observador do servidor.

O leitor do NDJSON iniciava a busca pelo maior contador com um objeto vazio. Como todo número comparado a `undefined` com `>` resulta em falso, o acumulador nunca recebia uma linha. Agora ele valida cada métrica e usa o primeiro registro real na redução. Os testes específicos passaram com dados do limitador real gravados fora de ordem, campos ausentes, coleta vazia e margem inconsistente. O piso de 50 continua na asserção final. A pendência de aceite se limita a confirmar que o E2E termina com as métricas corrigidas. [Comando para repetir no Mac](OPERACAO.md#e2e-com-mongodb-real)

## Aceite integral em 06/12/2026

O mantenedor executou no Mac o E2E completo com Playwright, Chromium e MongoDB em replica set descartável. Foram aprovadas 12 de 12 etapas operacionais em 28,796 segundos, com 1 teste aprovado, 0 falhas e 0 ignorados. Passaram os cenários de solicitantes internos e externos completos e parciais, o isolamento entre clínicas, o HTTP 409 esperado para vigência faturada, o download do XML, o hash e o XSD oficial.

A asserção final confirmou 346 de 500 requisições usadas e 154 disponíveis, acima do piso de 50. A redução foi de pelo menos 30,9% em relação à execução que contabilizou pelo menos 501 requisições. A aceitação integral e as pendências desta execução estão encerradas.

A próxima etapa é a validação manual pelo mantenedor no VS Code. Permanece no backlog a avaliação de carga com múltiplos usuários simultâneos compartilhando o mesmo IP, incluindo a medição de consumo por perfil e de rejeições pelo limitador geral.

## Aceite da confirmação pela agenda em 07/12/2026

O E2E completo no Mac terminou em **32,174 segundos**, com **387 de 500 requisições utilizadas** e **113 disponíveis**. A variação foi de **zero** em relação à execução imediatamente anterior usada como referência para a mudança. A margem mínima de 50 foi superada. O consumo desta implementação está verificado. [Aceite do fluxo completo](FLUXO-EXECUCAO-CLINICA.md#aceite-integral-em-07122026)

## Refinamentos em 08/12/2026

O mantenedor confirmou **381 de 500 requisições utilizadas** e **119 disponíveis** após os refinamentos. Foram seis requisições a menos que na execução anterior de 387. A margem mínima de 50 foi superada. [Aceite automatizado](REFINO-CONFERENCIA.md#aceite-automatizado-em-08122026)
