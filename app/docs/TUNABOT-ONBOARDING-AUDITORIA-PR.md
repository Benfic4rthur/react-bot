# TunaBot — Onboarding, política Git, auditoria e pull requests

Decisões técnicas, estado final e limitações da evolução do TunaBot para trabalhar em projetos existentes, inclusive de terceiros.

## Onde está cada parte

| Área | Arquivos |
| --- | --- |
| Contratos | `packages/contracts/src/ipc-job-work.ts` (política Git, branch da tarefa, PR, auditoria, memória, fluxos, entradas e parsers), `ipc-jobs.ts` (`JobKind` `"onboarding"`, `JobDetail.work`, `SendJobMessageInput.newBranch`), `ipc-endpoints.ts` |
| Banco | `src/backend/jobs/job-work-store.ts`: tabelas novas no mesmo `tunabot-jobs.db`, criadas com `CREATE TABLE IF NOT EXISTS` (migração só aditiva, nenhum dado antigo muda). `job-kind-database.ts` devolve o tipo `onboarding` nas leituras. |
| Git e GitHub | `job-git.ts` (processos sem shell, inspeção, worktrees, sincronização da base, commit, push com bloqueios, clone seguro, credenciais mascaradas) e `job-github.ts` (API oficial pelo `gh api`, injetável para testes). |
| Fluxos de estudo | `job-study-flows.ts`: fases do Onboarding, da Auditoria e da atualização da memória, regra de somente leitura, leitura dos relatórios e nome da branch. |
| Orquestração | `job-service.ts`: Onboarding, abrir manutenção, política Git, branch por tarefa, auditoria, correção de achados, publicação, monitor de PR, feedback e avisos. |
| Main e bandeja | `application-services.ts` liga o monitor de PR; `index.ts` envia os avisos para a bandeja (mascote desapontado, feliz ou com balões) ou para a notificação do sistema. |
| Interface | `JobOnboardingForm.tsx` (formulário), `JobWorkPanel.tsx` (Git, PR, auditoria, memória, confete), `JobWorkspacePage.tsx`, `JobActivity.tsx`, `WorkspaceHome.tsx`. |
| Teste | `scripts/tunabot-work-flows-e2e.ts` → `.openbot-build/tunabot-work-flows-e2e.json`. |

## Como funciona

### Onboarding

1. "Novo trabalho" → tipo **Onboarding**. A fonte pode ser uma pasta local (o Git é detectado) ou um repositório GitHub (lista da conta ou link colado, com pasta de destino).
2. O clone nunca é feito por cima de uma pasta com arquivos.
3. O formulário pergunta de quem é o projeto. A sugestão vem do dono do remoto e da conta do `gh`, e nunca assume que uma pasta local é própria.
4. Em projeto colaborativo é preciso confirmar que a organização permite enviar o código aos provedores escolhidos.
5. O estudo tem 6 fases:
   - inventário;
   - arquitetura (investigador A);
   - negócio, APIs, testes e execução (investigador B);
   - validação cruzada A→B e B→A;
   - consolidação.
6. O relatório separa fatos, inferências, lacunas e limites.
7. O estudo roda numa cópia isolada da revisão (`git worktree add --detach` em `<userData>/tunabot-worktrees/analise`). O TunaBot compara HEAD e `git status` antes e depois de cada fase e desfaz qualquer mudança na cópia. A pasta do usuário não é tocada.
8. A memória fica no banco, ligada ao projeto e ao commit. Arquivar o Onboarding não apaga a memória.
9. "Abrir projeto de manutenção" cria uma única manutenção, sem branch e sem execução. Se ela já existe, o botão abre a existente.

### Isolador do Windows

- **Onde vale:** Onboarding, planejamento, auditoria, memória e tarefas com branch própria. Uma tarefa que trabalha direto na pasta do projeto, sem política Git, não é isolada.
- **Como funciona:** `TunaBotConfine.exe` abre o agente com baixa integridade e dentro de um Job Object. Se o TunaBot fecha, todos os processos do agente terminam juntos.
- **Gravação:** só na pasta da tarefa e nas pastas temporárias do próprio agente. A pasta `.git` é só leitura.
- **Leitura:** pastas pessoais, credenciais, dados do TunaBot e outros projetos ficam fechados enquanto há agente trabalhando. As permissões voltam ao normal no fim. Depois de um encerramento forçado, elas voltam na próxima abertura.
- **Ferramentas:** Node, npm, Git, Git Bash e servidores em `localhost` funcionam lá dentro. O npm não recebe o login de registros privados.
- **Login dos agentes:** cada agente usa uma pasta de configuração descartável, com o próprio login. A sua configuração não muda.
- **Falha fechada:** sem o isolador, a etapa não começa, e o motivo aparece no trabalho.

### Política Git na manutenção

- **Projeto próprio** tem quatro opções, com branch base configurável:
  - branch atual;
  - branch por tarefa com push;
  - branch por tarefa com PR;
  - somente local.
- **Projeto colaborativo com remoto** usa sempre branch por tarefa com PR. O código bloqueia push na base, nas branches padrão e de desenvolvimento, e em qualquer branch que não seja a da tarefa. Não existe merge automático.
- **Momento da branch:** ela é criada depois que o plano é aprovado, antes da implementação. O TunaBot confere o `git status`, sincroniza a base pelo `origin`, cria a branch numa worktree própria e avisa sem perguntar de novo.
- **Nome da branch:** vem do ticket (`AB#123`, `PROJ-12`, `#123`) e do título, com o prefixo que o repositório já usa.
- **Correções e feedback do PR** usam a mesma branch. Uma branch integrada ou fechada nunca é reaproveitada.

### Auditoria

- O botão **Auditar** tem dois escopos:
  - projeto inteiro;
  - alterações da tarefa, comparadas com a base da branch.
- A auditoria tem até 9 fases:
  - escopo;
  - dois investigadores independentes;
  - validação cruzada;
  - consolidação;
  - investigação dirigida A e B, quando a consolidação pede;
  - relatório final.
- Cada achado traz evidência, arquivo e linha, severidade, confiança, impacto, como verificar e sugestão. O relatório nunca promete que o código está "seguro".
- "Corrigir problemas encontrados" depende do escopo:
  - auditoria do projeto: vira uma tarefa nova, numa branch nova;
  - auditoria das alterações: fica na mesma tarefa e na mesma branch.
- Antes de publicar, o painel oferece "Auditar alterações novamente".

### Pull requests

- Depois da sua aprovação, o próprio TunaBot faz o commit, o push e cria ou atualiza o PR. Os agentes não fazem push.
- O corpo do PR tem estas seções:
  - Resumo;
  - Mudanças;
  - Testes realizados;
  - Ticket;
  - Observação.
- O corpo do PR não leva caminhos locais nem o nome dos agentes. Arquivos com cara de segredo (`.env`, chaves) ficam fora do commit. Modelos como `.env.example` entram normalmente.
- O commit leva exatamente a árvore de arquivos aprovada. Os ganchos de commit do projeto (husky, lefthook, pre-commit) não rodam nele, porque poderiam mudar o que foi aprovado. Os agentes recebem a ordem de rodar as mesmas verificações antes, e o trabalho registra esse aviso.
- **Quando o TunaBot consulta o PR:**
  - ao abrir o app;
  - ao abrir o trabalho;
  - a cada 5 minutos enquanto houver PR ativo.
- **Limites da consulta:** no mínimo 60 s entre duas consultas do mesmo PR. Quando a API do GitHub limita as consultas, o intervalo dobra até 60 min. Duas consultas ao mesmo tempo viram uma só.
- **Estados:**
  - aguardando revisão;
  - alterações solicitadas;
  - CI com falha;
  - aprovado, aguardando merge;
  - integrado;
  - fechado sem merge.
- Quando há feedback, aparecem:
  - o aviso com o mascote desapontado;
  - um resumo dos comentários;
  - "Resolver feedback do PR", que retoma os agentes na mesma branch e no mesmo PR.
- Os comentários entram no prompt como dados, não como ordens.
- Uma aprovação aparece como aprovada, não como integrada.
- **Merge:** a tarefa é encerrada, a comemoração aparece uma única vez e a branch não é mais usada. Nenhuma branch é apagada.
- **Fechado sem merge:** fica registrado, sem comemoração.

## Testes feitos

- `bun scripts/tunabot-work-flows-e2e.ts`: 71 de 71 casos passaram. Aceita `collab`, `own` ou `guarded` para rodar só uma das três partes, que podem rodar ao mesmo tempo. Usa repositórios Git descartáveis com remoto local e uma API do GitHub simulada. Cobre:
  - migração de banco antigo;
  - Onboarding local e por clone;
  - bloqueio de clone por cima de pasta existente;
  - política colaborativa forçada;
  - branch criada só depois da aprovação do plano;
  - nome da branch pelo ticket;
  - isolamento;
  - push na base bloqueado;
  - auditoria das alterações e do projeto;
  - correção na mesma branch;
  - PR criado;
  - feedback com aviso único, também depois de reiniciar;
  - novos commits no mesmo PR;
  - aprovado e depois integrado, com comemoração única;
  - branch nova depois do merge;
  - PR fechado sem merge;
  - limite da API com espera;
  - cancelamento da auditoria;
  - Onboarding retomado depois de reiniciar;
  - estratégias "branch atual" e "branch com push";
  - fluxo normal de nova tarefa;
  - `.env` bloqueado e `.env.example` aceito;
  - projeto com ganchos de commit;
  - pasta da tarefa apontando para outro repositório;
  - disco sem permissões.
- `src/backend/windows-process-confinement.test.ts`: 15 de 15. Abre processos de verdade no isolador, inclusive Claude Code, Codex e Antigravity instalados.
- **Agentes reais** (projeto de teste e repositório privado de teste no GitHub):
  - Onboarding completo, com as 6 fases;
  - duas tarefas com plano, implementação, revisão e avaliação;
  - commit, push e pull request.
- Vitest dos serviços de trabalho, da bandeja, do IPC, do preload, do renderer e dos contratos: 637 testes passaram.
- Typecheck de `tsconfig.node.json` e `tsconfig.react.json` sem erros. Biome sem erros nos arquivos alterados.
- **Interface real** (build de produção, perfil de teste separado):
  - formulário de Onboarding, com leitura real de um repositório público pelo `gh`;
  - relatório e botão de manutenção;
  - painel de Git, PR com feedback e auditoria em execução e concluída;
  - textos das fases sem etapas falsas.

## Limitações conhecidas

- A consulta e a criação de PRs dependem do `gh` instalado e autenticado. Sem ele, o TunaBot mostra o erro no cartão do PR.
- Não há PR a partir de fork: a branch da tarefa precisa ir para o próprio `origin`.
- A worktree da tarefa não traz as dependências instaladas (`node_modules` etc.). O agente pode precisar instalá-las.
- Pasta sem Git: a regra de somente leitura vale só pelo prompt, porque não há como conferir pelo Git.
- A publicação é real mesmo no modo simulação: ela faz commit e push de verdade na branch da tarefa.
- Nenhum teste foi feito contra um repositório remoto de terceiros.
- **O isolador não cobre tudo:**
  - discos exFAT, FAT ou de rede não têm permissões, então só há o aviso e a ordem aos agentes;
  - o cofre de credenciais do Windows continua acessível aos processos do agente;
  - o agente pode listar os nomes dos itens nas pastas que levam até a pasta da tarefa e ler arquivos comuns do sistema;
  - duas tarefas isoladas ao mesmo tempo não ficam separadas uma da outra para leitura.
