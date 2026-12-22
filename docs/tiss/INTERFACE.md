# Interface do faturista

A fila SP/SADT atende o faturista que confere e fecha grupos de guias ao longo do dia. A navegação do Dashboard MED1 delimita a clínica. Dentro do módulo, a ação de maior destaque é revisar a seleção antes de fechar.

| Referência local | Decisão verificável |
| --- | --- |
| Protótipo guardado no acervo da sessão | Quatro seções, filtros acima da fila e resumo da seleção junto à ação. O drawer conserva o contexto enquanto o faturista corrige os dados da guia. |
| Dashboard e Agenda do MED1 | Usar as cores, tipografia e ícones existentes. Tabela compacta no desktop e fichas no tablet e no celular. Texto identifica o estado mesmo sem cor. |
| GEAP e fluxo de fisioterapia do Perfisios | Exibir as datas individuais e o total de sessões por guia candidata. A previsão do motor determina quantas guias e lotes serão gerados, inclusive entre competências. |
| Motor SP/SADT | Carregar a fila paginada. A seleção coletiva usa o recorte carregado, exclui bloqueios conhecidos e respeita 50 autorizações e 300 sessões por operação da interface. O servidor decide se o XML pode ser fechado. |

| Estado | Gatilho e ação |
| --- | --- |
| Carregando | Manter o painel e sinalizar a operação. Bloquear reenvio de um comando em andamento. |
| Vazio | Explicar a ausência conforme o filtro ou a fila. Permitir limpar filtros ou carregar mais resultados. |
| Erro | Preservar a seleção e permitir revisão, correção ou nova tentativa com o mesmo identificador quando o resultado do fechamento for incerto. |
| Parcial | Manter os resultados disponíveis. Sinalizar pendências e informar que retornos e glosas aguardam implementação no backend. |
| Sucesso | Mostrar os lotes arquivados, valor, quantidade, competência e o download permitido pela concessão. |
| Permissão | Ocultar recursos protegidos e orientar o retorno ao Dashboard ou a solicitação de acesso ao administrador da clínica. |

A revisão usa 1440×900, 768×1024 e 390×844. Conferir teclado, foco do drawer e seu retorno, toque, rótulos, conteúdo longo e ausência de rolagem horizontal na fila. Indicadores financeiros têm origem na previsão ou no arquivo confirmado. A meta de 180 segundos se mede do primeiro filtro ao download, com 50 guias regulares usando dados completos.

## Integração

A rota do Dashboard é `/dashboard/faturamento-tiss`. A navegação consulta `GET /api/tiss/contexto` e exibe o módulo após o servidor reconhecer a flag e uma capacidade de faturamento ou configuração. A abertura direta segue a mesma verificação. O cliente reutiliza a sessão e a proteção CSRF do MED1.

- **A faturar.** A visão opcional `GET /api/tiss/autorizacoes?visao=faturamento` retorna páginas com sessões realizadas e ainda disponíveis para cobrança, nomes do escopo da clínica e bloqueios que podem ser determinados antes da previsão. O painel filtra as páginas carregadas por convênio, profissional, competência e paciente ou guia. Para sessões manuais, o filtro de profissional usa o solicitante cadastrado. Uma seleção fora dos filtros atuais fica identificada na barra de revisão.
- **Conferência.** A correção local complementa os dados fiscais em memória. A aplicação em massa preenche apenas lacunas das autorizações selecionadas. A comprovação usa a gravação existente e exige `tiss.auth.manage`. Pendências da evolução encaminham ao prontuário de origem. O motor valida sessão, cobrança, contrato e XML em `POST /lotes/previsao`. A tela mostra as guias e sessões calculadas antes do fechamento. A edição de cobertura, credenciais, tarifas e o tratamento de correções em evolução assinada seguem os fluxos de origem.
- **Lotes.** `POST /lotes` recebe a seleção conferida, o token de previsão e a chave da solicitação. Uma resposta incerta permite repetir o comando com a mesma chave. Os lotes confirmados têm valor e arquivo consultáveis pelos endpoints de histórico e download. A exportação exige `tiss.billing.export`.
- **Retornos e glosas.** A seção informa a indisponibilidade de protocolos, recebimentos, glosas e estornos e permite voltar ao histórico de lotes.
- **Configurações.** Cadastros e tarifas são consultados nos endpoints existentes. O painel permite publicar uma revisão de vigência, credenciamento, formato, limite e regras da remessa para um contrato já cadastrado. A operação exige `tiss.config.manage` e preserva as revisões anteriores.

## Verificação

O teste de integração executou o router Express em processo. Verificou flag, capacidades distintas, filtro pela clínica autenticada, paginação, exclusão de sessões faturadas ou emitidas e ausência de senhas e referências internas na resposta. A regressão do motor usou o XSD oficial. O backend teve **117 aprovações, 0 falhas e 1 opt-in ignorado**. A execução manual em replica set 8.0.38 está registrada separadamente.

O frontend teve **7 aprovações e 0 falhas**, build Vite aprovado com ambiente isolado e lint aprovado nos arquivos do TISS e do Dashboard alterados. O lint global registrou 32 erros e 3 avisos em arquivos fora da implementação desta etapa.

O Safari 26.2 executou o fluxo da interface com transporte sintético nas três larguras. O ensaio cobriu 50 guias, estados de carregamento, vazio, erro e permissão, pendências, correção em massa, foco, prévia individual, repetição idempotente do fechamento, downloads e histórico. O fluxo usou a mesma interface React do Dashboard. Os arquivos de teste são sintéticos. A medição da meta com o backend em uma sessão de faturista permanece para o piloto. [Evidência visual](evidencias/interface-relatorio.json) · [Resultado do Safari](evidencias/interface-safari.json)

O Plan Canvas encontrou `EPERM` em `127.0.0.1:4517`. O acervo original foi reutilizado e a revisão ocorreu no Safari por arquivo local. Para repetir o ensaio, execute o comando abaixo em `frontend/`, abra o endereço retornado no navegador e use **Executar ensaio** e **Medir layout**.

```sh
env -i PATH="$PATH" NODE_ENV=production node tests/tiss-browser.mjs
```
