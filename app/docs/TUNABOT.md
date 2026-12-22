# TunaBot — Versão pessoal do OpenBot com interface em React

Cópia separada baseada em `https://github.com/openbot-hub/openbot`, mantendo o motor Electron/Node/SQLite/Provedores do OpenBot e substituindo a experiência principal por uma interface em **React 19** organizada por **Projetos** e **Trabalhos**.

## 1. Arquitetura do OpenBot: o que foi reaproveitado e o que foi alterado

### Como o OpenBot original funciona
- **Armazenamento de execuções e conversas**: utiliza `node:sqlite` (`DatabaseSync`) em modo WAL em `<userData>/openbot.db` (`src/backend/database/database-core.ts`), com tabelas de agentes, threads, mensagens, entregas em fila (`projection_deliveries`), workflows (`workflow_runs`, `workflow_steps`) e recuperação no boot (`BootRecovery` e `Workflows.sweepOnce`).
- **Acesso a pastas locais**: usa `pickFolder` (`src/main/folder-dialog.ts`, baseado em `dialog.showOpenDialog`), validação de caminhos canônicos e proteção de diretórios do sistema (`src/main/agent-folders.ts`, `isProtectedFolder`) e propagação de raízes graváveis (`workspaceWritableRoots` em `src/backend/agent/workspace-sandbox.ts`).
- **Pausa para resposta ou aprovação**:
  - Nos **workflows visuais** (`src/backend/workflows/workflows.ts`), o nó `approval` pausa `workflow_runs`/`workflow_steps` no SQLite (sobrevive ao fechamento do app) e só avança após `decide()`.
  - Nos **turnos de agentes** (`src/backend/agent/attention-registry.ts`), perguntas/aprovações ficam em memória acopladas ao RPC do provedor e expiram ao reiniciar (`boot-recovery.ts`).
- **Fronteira UI ↔ Motor**: o processo principal (`src/main/`) e o preload (`src/preload/index.ts`) não têm acoplamento com SolidJS; toda comunicação passa por `window.openbot` (`packages/contracts/src/ipc-endpoints.ts`) com `contextIsolation: true` e `sandbox: true`.

### O que foi reaproveitado do OpenBot
- Processo principal Electron, isolamento de janela (`contextIsolation`, `sandbox`, `handleTrusted`), protocolos internos e preload tipado (`src/preload/index.ts`).
- Seletor nativo de pastas do sistema (`src/main/folder-dialog.ts`) e regras de contenção/proteção de pastas (`folderInside`, `agent-folders.ts`).
- Transações SQLite WAL (`src/backend/database/sqlite-transaction.ts`) com `node:sqlite`.
- Motor de provedores do OpenBot (`AgentService` para `codex` / GPT, `claude` e `antigravity` via ACP) através da ponte `src/main/jobs-openbot-bridge.ts`.

### O que foi criado/alterado para o TunaBot
- **Contratos IPC de Projetos e Trabalhos**: `packages/contracts/src/ipc-jobs.ts`, registrados em `IPC_ENDPOINTS.jobs` e expostos em `window.openbot.jobs`.
- **Motor de Projetos e Trabalhos (`src/backend/jobs/`)**:
  - `job-database.ts`: persistência dedicada em `<userData>/tunabot-jobs.db` (isolada do `openbot.db` oficial), com tabelas `projects`, `jobs`, `job_stage_runs`, `job_timeline_events`, `job_changed_files`, `job_test_results`, `job_review_reports` e `job_approvals`.
  - `job-service.ts`: máquina de estados com isolamento estrito por pasta/projeto, pausa obrigatória antes do início (exige tarefa + pasta + confirmação), pipeline de 5 etapas (`gpt_plan` → `claude_implement` → `antigravity_review` → `gpt_evaluate` com loop de correções → `user_approval`), recuperação no boot (`recoverOnBoot`) e retomada exata da etapa interrompida (`resumeJob`).
  - `job-executor.ts`: executores plugáveis — **OpenBot real** (`OpenBotLiveStageExecutor` usando agentes isolados por trabalho no `AgentService`) e **Sandbox local** (`LocalSandboxStageExecutor`, seguro para testes em pastas de exemplo).
- **Interface React 19 (`src/renderer-react/`)**:
  - Construída com `electron.vite.react.config.ts` (`@vitejs/plugin-react` + Tailwind v4), sem conflito com os arquivos SolidJS originais.
  - Tela inicial centrada em **Projetos** e **Trabalhos** (sem lista de bots).
  - Página dedicada de cada trabalho com barra de 5 etapas, painel de confirmação inicial com seletor nativo de pasta, banner de retomada após reinício, painel de aprovação final e conversa/linha do tempo únicas.
- **Perfil isolado**: ao rodar com `TUNABOT_UI=1`, os dados ficam em um diretório próprio (`TunaBot Dev ...`), sem alterar sua instalação oficial do OpenBot.

## 2. Como instalar e executar

### Requisitos
- **Bun** 1.4+ e **Node.js** 24+ (com `node:sqlite`).
- Neste repositório local (`c:\projetos\TunaBot`), já existe um ambiente portátil em `.tools/` (ignorado pelo git) e o script `scripts/run-tunabot.ps1` o carrega automaticamente.

### Instalação em uma nova máquina
```powershell
git clone https://github.com/Benfic4rthur/tunabot.git TunaBot
cd TunaBot
bun install --frozen-lockfile
```

### Gerar instalador Windows (NSIS com atalho na Área de Trabalho e Menu Iniciar)
```powershell
.\scripts\run-tunabot.ps1 -Action package
```
Ou:
```powershell
bun run react:package:win
```
O instalador é gerado em `dist-tunabot/TunaBot-Setup-<versão>-x64.exe` e instala o aplicativo em `%LOCALAPPDATA%\Programs\TunaBot\TunaBot.exe`, com dados próprios em `%APPDATA%\TunaBot` e workspace em `%USERPROFILE%\TunaBot`, sem interferir no OpenBot original.

### Executar em modo desenvolvimento (Electron + React HMR)
Usando o script pronto no Windows (não exige Bun/Node no PATH global):
```powershell
.\scripts\run-tunabot.ps1 -Action dev
```
Ou, se Bun e Node 24 estiverem no PATH global:
```powershell
bun run react:dev
```

### Gerar build de produção local e abrir o aplicativo
```powershell
.\scripts\run-tunabot.ps1 -Action build
.\scripts\run-tunabot.ps1 -Action start
```
(Ou `bun run react:build` seguido de `bun run react:start`.)

## 3. Como usar
1. Na tela inicial, clique em **Novo trabalho**.
2. O coordenador **GPT** abre a conversa perguntando o que precisa ser feito e em qual pasta local trabalhar.
3. Descreva a tarefa no campo 1, digitando ou ditando, anexe arquivos se precisar e clique em **Escolher pasta do sistema** para selecionar a pasta local via diálogo nativo do Windows.
4. O fluxo permanece pausado até você clicar em **Confirmar tarefa e pasta para iniciar**.
5. Acompanhe todas as etapas na linha do tempo única (mensagens, decisões, ações dos agentes, arquivos alterados, testes e revisão de regressões do Antigravity).
6. Se fechar o aplicativo no meio do trabalho, ao reabrir clique em **Retomar de onde parou** para continuar exatamente da etapa interrompida.
7. Ao final, revise o resumo e clique em **Aprovar resultado** (ou **Solicitar ajustes** para abrir uma nova rodada de correção).
8. Para usar agentes reais conectados no OpenBot (`codex`, `claude`, `antigravity`), selecione **OpenBot real** no topo do trabalho. Para testar sem risco ou consumo de tokens, mantenha **Sandbox local**.

### Remote Control (painel do celular)

- `phone/panel` é a página do celular (React) e `phone/relay` é o repassador, um Cloudflare Worker com um Durable Object por computador. O TunaBot (`src/main/remote-control`) abre uma conexão de saída com ele; nada fica exposto na rede de casa.
- O repassador só vê dados criptografados. A chave de cada celular nasce na leitura do QR Code (ECDH P-256 com o segredo do código) e cada conexão usa chaves novas (AES-256-GCM com contador). As regras ficam em `packages/contracts/src/phone-link.ts` e `phone-link-crypto.ts`.
- Os comandos do celular passam por `src/backend/jobs/job-phone-actions.ts`. Cada aprovação leva o identificador do que estava na tela; se mudou, o TunaBot recusa. Um comando repetido depois de uma reconexão roda uma vez só.
- A franquia do painel é lida com uma chave do Cloudflare só com as permissões Account Analytics: Read e Account Settings: Read, salva em **Configurações > Remote Control > Sou o administrador do painel**. Nunca coloque essa chave no código.
- Os avisos vão do computador direto para o serviço do navegador (Apple, Google, Mozilla ou Microsoft), sem passar pelo repassador. A exceção é o aviso de computador desligado, explicado abaixo.
- A franquia no topo do painel é a do agente da etapa que está rodando (`agent-quotas.ts`), relida no máximo uma vez por minuto.
- A temperatura vem da memória compartilhada do Core Temp (`core-temp.ts`), lida a cada segundo só com a opção ligada. O `heat-monitor.ts` decide o aviso e o desligamento automático. A instalação usa o pacote oficial `ALCPU.CoreTemp` do winget.
- Antes de desligar, o TunaBot para os trabalhos (`stopAllNow`) e deixa no repassador o aviso "Computador desligado" já criptografado. O repassador só envia quando a conexão do computador cai e apaga se ele voltar. Em desenvolvimento o computador nunca é desligado.
- Testar no computador: `node node_modules/vite/bin/vite.js build -c phone/vite.config.ts`, depois `wrangler dev` dentro de `phone`, e abrir o TunaBot de desenvolvimento com `TUNABOT_PANEL_URL=http://127.0.0.1:8787`.
- Publicar: o mesmo build e `wrangler deploy` dentro de `phone`.

## 4. Executar os testes automatizados (em pastas de exemplo temporárias)
```powershell
.\scripts\run-tunabot.ps1 -Action test
```
Ou:
```powershell
bun run react:test
```
Os testes criam pastas de exemplo temporárias (`sample-glint` e `sample-natcont`) no diretório temporário do sistema e as removem automaticamente ao final — nenhuma pasta real do usuário é acessada.
