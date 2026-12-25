<div align="center">

<img src="app/assets/tunabot-mascot-icon.png" alt="TunaBot icon" width="112" />

# TunaBot

**Task Unification Network for Agents** · *formerly / antes ReactBot*

**A project-first multi-agent coding desktop app built with React 19 on top of OpenBot.**  
**Um aplicativo desktop de programação organizado por projetos e trabalhos, com interface React 19 sobre o motor do OpenBot.**

[![Download Windows Installer](https://img.shields.io/badge/Download-Windows%20x64%20(.exe)-2563eb?style=for-the-badge&logo=windows)](https://github.com/Benfic4rthur/tunabot/releases/latest/download/TunaBot-Setup-0.111.4-x64.exe)
[![GitHub Release](https://img.shields.io/github/v/release/Benfic4rthur/tunabot?style=for-the-badge&color=10b981&label=Release)](https://github.com/Benfic4rthur/tunabot/releases/latest)
[![React 19](https://img.shields.io/badge/UI-React%2019%20%2B%20Tailwind%20v4-38bdf8?style=for-the-badge&logo=react)](https://github.com/Benfic4rthur/tunabot)
[![License](https://img.shields.io/badge/License-PolyForm%20Noncommercial%201.0.0-6366f1?style=for-the-badge)](LICENSE)

[Download Windows (.exe)](https://github.com/Benfic4rthur/tunabot/releases/latest) · [English](#english) · [Português](#português) · [Technical Guide](app/docs/TUNABOT.md) · [Original OpenBot](https://github.com/openbot-hub/openbot)

<br />

<img src="app/assets/tunabot-mascot-cover.png" alt="TunaBot cover: separate coding workspaces linked by an agent workflow" width="100%" />

</div>

---

## Download (Windows x64) / Baixar Instalador

> **No PowerShell, Bun, Node or terminal commands required for daily use.**  
> **Não precisa de PowerShell, Bun, Node ou comandos no dia a dia.**

1. Download **`TunaBot-Setup-0.111.4-x64.exe`** from [**GitHub Releases**](https://github.com/Benfic4rthur/tunabot/releases/latest) (or click the blue **Download Windows x64 (.exe)** button above).
2. Run the installer — it installs TunaBot into `%LOCALAPPDATA%\Programs\TunaBot`, creates **Desktop** and **Start Menu** shortcuts, and keeps a completely separate profile from official OpenBot.
3. Open **TunaBot** from your Desktop or Taskbar. Closing the window (`X`) minimizes it to the Windows system tray; minimizing (`—`) keeps it in the taskbar; hover the tray icon for a one-line summary, or right-click it to see who is working, the current task, the progress and the quota without opening the app, with buttons to pause safely, open and exit completely (**Sair do TunaBot**).

---

## Interface Preview / Visão da Interface

<div align="center">

**Workspace Home — Live 5h & Weekly Quotas, Official Provider Rings, Projects & Jobs**  
<img src="app/assets/tunabot-home-preview.png" alt="TunaBot Home workspace with live 5h and Weekly quotas, projects grouped by folder and recent jobs" width="100%" />

<br />

**Job Conversation — Clean Layout, Drawn Flowcharts, Built-in Preview, Read Aloud, Voice Dictation & Attachments**  
<img src="app/assets/tunabot-job-preview.png" alt="TunaBot job conversation in the clean layout: one-line stages, single mode toggle, a drawn flowchart and the local site open in the preview panel" width="100%" />

<br />

**Live Progress — Whole Job and Current Stage, Task List, What the Agent Is Doing Now & Safe Pause**  
<img src="app/assets/tunabot-progress-preview.png" alt="TunaBot job in progress: the agent works on task 5 of 9, with the whole-job and stage percentages, time, tokens and the safe pause button" width="100%" />

<br />

**Onboarding — Study an Existing Project (Local Folder or GitHub), Own or Collaborative**  
<img src="app/assets/tunabot-onboarding-preview.png" alt="TunaBot Onboarding form with a GitHub repository, collaborative project choice, AI policy confirmation and the locked branch-per-task with pull request policy" width="100%" />

<br />

**Onboarding Report — What the Agents Learned, Read-Only**  
<img src="app/assets/tunabot-onboarding-report-preview.png" alt="TunaBot Onboarding report with collapsible sections and the button that opens the maintenance project" width="100%" />

<br />

**Maintenance — Task Branch & Pull Request Feedback**  
<img src="app/assets/tunabot-maintenance-pr-preview.png" alt="TunaBot maintenance job with the project Git policy, the task branch and a pull request with requested changes" width="100%" />

<br />

**Audit — Findings with Evidence, File and Line, Ready to Fix**  
<img src="app/assets/tunabot-audit-preview.png" alt="TunaBot audit window with the report history and two findings showing severity, evidence, impact and how to verify" width="100%" />

<br />

**Remote Control — Follow and Command Your Jobs on the Phone / Acompanhe e Comande os Trabalhos pelo Celular**  
<img src="app/assets/tunabot-remote-control-phone-preview.png" alt="TunaBot phone panel with the list of jobs, the list of projects, the live progress of a job with its tasks, and the menu to open, rename, archive or delete a job" width="100%" />

<br />

**Remote Control — Live Temperature and Shutdown / Temperatura ao Vivo e Desligar o Computador**  
<img src="app/assets/tunabot-remote-control-heat-preview.png" alt="TunaBot phone panel with the live processor temperature, the maximum temperature, the confirmation to shut the computer down, the countdown with the cancel button and the notice that the computer is off" width="100%" />

<br />

**Remote Control — Connect by QR Code and See Who Is Connected / Conecte por QR Code e Veja Quem Está Conectado**  
<img src="app/assets/tunabot-remote-control-preview.png" alt="TunaBot Settings with the Remote Control section open, showing the QR code, the allowed phone, its status, the disconnect button and the option to allow commands from the phone" width="100%" />

<br />

**Settings — Agent, Model, Effort & Backup per Role, Connected Providers, Avatars and Voice**  
<img src="app/assets/tunabot-settings-preview.png" alt="TunaBot Settings with the agent, model, effort and backup of each role, automatic effort escalation and connected providers" width="100%" />

</div>

---

## English

### Coding work, organized around the project and the job

TunaBot is a personal, noncommercial derivative of [OpenBot](https://github.com/openbot-hub/openbot). It embeds OpenBot's local Electron engine, SQLite WAL persistence, native OS folder picker, GitHub OAuth connector, and multi-provider agent runtime while delivering a **React 19** workspace built around **Projects** and **Jobs**.

- **Strict isolation by project and job:** Tasks in one local folder stay completely separated from tasks in another folder. Every new job keeps its own conversation, timeline, changed files, test results, code review, and approval history — even when two jobs target the same folder. Protected stages on Windows (Onboarding, planning, audit, memory refresh, and task worktrees) run **GPT Codex**, **Claude Code**, and **Antigravity** inside a native **Windows isolator** (`TunaBotConfine.exe`): they write only in the task folder, and your personal folders, credentials and other projects stay closed to them while they work. Every permission goes back to normal at the end. Node, npm, Git and `localhost` work inside it. Windows cannot protect exFAT, FAT or network drives: TunaBot warns you and forbids the agents to touch them.
- **Standalone desktop app:** Does not require OpenBot to be installed or running. All data lives separately in `%APPDATA%\TunaBot\tunabot-jobs.db` (installations that came from ReactBot keep using `%APPDATA%\ReactBot`).

### 5-stage workflow with configurable agent roles

Every job pauses before execution until you explicitly confirm the task description, local folder, optional GitHub repository, and assigned agents:

1. **Coordination and planning** — aligns task & local folder via the OS dialog, investigates the project, and writes a plan.
2. **Implementation and tests** — applies the plan and executes tests.
3. **Review and regression check** — inspects changes and searches for bugs or regressions.
4. **Review evaluation** — evaluates findings, triggers fix rounds when needed, or submits the result for approval.
5. **Final approval (+ optional GitHub publish)** — pauses durably until you approve, request adjustments, or approve and let the agent safely publish to your linked GitHub repository.

| Stage role | Default agent | Configurable? |
| --- | --- | --- |
| Coordination and planning | **GPT (`codex`)** | Yes (globally & per job) |
| Implementation and tests | **Claude (`claude`)** | Yes (globally & per job) |
| Review and regression check | **Antigravity (`antigravity`)** | Yes (globally & per job) |
| Review evaluation | **GPT (`codex`)** | Yes (globally & per job) |

### Working on existing projects (including as a collaborator)

New job types: **New task**, **Maintenance project** and **Onboarding**.

1. **Onboarding (read-only study).** Choose a local folder or a GitHub repository (from your account or a pasted link; it is cloned into an empty folder, never over existing files). Say whose project it is:
   - **Own project:** you choose how tasks use Git.
   - **Collaborative project** (a company's or other people's): you confirm that the organization allows sending this code to the AI providers you selected.

   Several agents study the project in an isolated copy: inventory, architecture, business rules/APIs/tests, cross-validation and consolidation. No code, branch or file of your project changes. The report separates facts, inferences and gaps, and the knowledge is saved per project and commit. **Open maintenance project** creates (or opens) the maintenance job, with no branch and no run.
2. **Git policy per project.** Own projects: current branch, branch per task + push, branch per task + pull request, or local only. **Collaborative projects with a remote always use one branch per task and a pull request.** TunaBot blocks pushes to the base branch and to other people's branches, and never merges.
3. **Task branch.** The branch is created only after you approve the plan, from the updated base, in its own worktree (your folder and other tasks are not touched). Its name comes from the ticket and the title (`feature/PROJ-42-...`). Fixes and PR feedback reuse the same branch; a merged branch is never reused.
4. **Audit.** The **Audit** button checks the whole project or only the task changes: two independent investigators, cross-validation and consolidation. Each finding has evidence, file and line, severity, confidence and how to verify. Select findings and click **Fix found problems**: a project audit becomes a new task on a new branch; a changes audit stays on the same branch. Run **Audit changes again** before publishing.
5. **Pull request follow-up.** After your approval TunaBot itself commits exactly what you approved, pushes the task branch and opens or updates the PR (no local paths or agent names in the body). The project's commit hooks do not run in that commit, so the agents run the same checks before finishing. It checks the PR through the GitHub API when the app opens, when you open the job and every 5 minutes, with backoff on rate limits. States: waiting for review, changes requested, CI failing, approved (waiting for merge), merged, closed without merge.
   - **Changes requested:** a disappointed mascot shows a summary of the comments and **Resolve PR feedback**, which sends the agents back to the same branch and PR. Comments are treated as data, not as orders.
   - **Merged:** the task closes and TunaBot celebrates once. Branches are never deleted automatically.

Requires the GitHub CLI (`gh`) installed and signed in. Details and limitations: [Onboarding, audit and PRs](app/docs/TUNABOT-ONBOARDING-AUDITORIA-PR.md).

### Key features

- **Live dual-window quota monitoring:** Displays both **5h session** and **Weekly (7d)** quotas for GPT/Codex and Claude Code, plus **Antigravity** model group windows, with official provider logos inside concentric quota rings on the left rail.
- **Live progress:** The job card shows what the agent is doing now (reading, editing, testing, running a command), its task list, the percentage of the whole job and of the current stage, and a tally of edits, commands and tests.
- **Backup agent when the quota runs out:** Choose a backup agent, model and effort for each role. If the main agent runs out of quota, the backup takes over with the context of what is done and what is left. When the quota comes back, the main agent takes the role again at the next stage. If every agent of the role is out of quota, or if you choose no backup, the job waits and continues by itself when the quota renews; TunaBot must be open. You can cancel the wait, and a job you paused never resumes by itself.
- **Pause before the quota ends:** The agent is told when 6% of the 5-hour quota is left (3% of the weekly one) and picks only the tasks that fit. At 3% (1% weekly) it finishes what is open, records where it stopped and the job pauses, so nothing is lost. If it does not stop, TunaBot pauses for it. The job continues by itself, in the same conversation, when the quota renews. With a backup agent, the work goes to the backup instead.
- **Short tests that you can watch:** The implementer checks only what changed, by script. The reviewer does the fuller test, with time limits and at most two runs of each test. When an agent opens the program to test it, you can show the window or mute it without pausing the work.
- **Automatic effort escalation:** When the evaluation asks for fixes, it can raise the implementer's effort by one level, only with a written reason and only for that round; then it goes back to the level you chose. The reviewer's effort goes up when the evaluation finds critical risks or recurring regressions. Every new stage or request starts at the level you chose. You can turn it off in **Settings**.
- **Safe pause and resume:** **Pausar com segurança** (safe pause) stops the job as soon as the agent finishes its current task. Progress is saved to disk all the time, so a power cut or a restart does not start the stage over. If the internet drops, the job pauses and resumes by itself when the connection is back (up to 2 hours).
- **GitHub OAuth for public & private repositories:** Connect your GitHub account inside **Settings**, authorize public or private repos, link a repository per project or per job, and decide on Final Approval whether to keep changes local or let the agent autonomously pick the safest commit/branch/PR strategy (never destructive `--force` pushes). In projects with a Git policy, TunaBot itself publishes and follows that policy.
- **Customizable animated avatars & approval sound:** Customize the color, silhouette, and expression of GPT, Claude, Antigravity, and **your own Approval avatar** (mascot drawing, uploaded photo, or initials). Active agents animate while working, idle agents snooze with cartoon `z Z Z` and drool, and an optional periodic chime notifies you whenever a job is waiting for your approval.
- **Automatic updates via GitHub Releases:** TunaBot checks for updates on startup, every 30 minutes and from **Settings**. The updater runs without a terminal and verifies the installed version. Installations in Program Files use the installer and may require Windows administrator approval. Other installations prefer the ZIP package.
- **Project stages:** When a request is too big for a single delivery, or when you ask for it, the planner splits the project into stages and TunaBot keeps the list. When you approve a stage, TunaBot uploads it to GitHub, checks that the commit really arrived, and stops. The next stage only starts when you click **Continuar para a etapa N** (continue to stage N), on the computer or on the phone: the job continues in the same conversation, hands your original request to the agents and prepares the plan of that stage. If the upload fails, the next stage waits and **Enviar de novo** (send again) retries it. Nothing is programmed before you approve that stage's plan, and small requests are not split. Before that, you can click **Solicitar alterações** (request changes) to ask for an improvement in the same conversation: it does not count as a stage, and the next stage keeps waiting.
- **App updates published for you:** When the project is a desktop app built with electron-builder and electron-updater that updates itself from a public GitHub repository, approving the result also publishes the new version. TunaBot checks the version number, the installer and the uploaded files first. If the installer is older than the code, the agent builds a new one. If only the version fails, **Publicar a versão** (publish the version) tries again and the next stage is not blocked. If the repository is private, TunaBot warns you that installed copies will not update on their own and opens a step-by-step guide to set up your own update address on Cloudflare.
- **Fast workspace management:** All projects and drafts appear in the left sidebar; right-click any job card or sidebar item to open, configure, archive or delete it. Deleting asks for confirmation. Archived jobs and projects stay under **Arquivados** (archived). A project with no jobs can be deleted from the list; the folder on your computer is never deleted.
- **Built-in preview of local sites:** When an agent answers with a local address such as `http://localhost:5173`, the page opens in a panel next to the conversation, with Reload, "Open in external browser" and Close. Agents start the project server and give the address when you ask to see the result.
- **Attachments:** Attach PDFs, Word files, spreadsheets, images and other files with the paperclip, drag and drop, or Ctrl+V. Click any attachment to preview it inside the app, before or after sending. Large files show a progress bar. You can attach files before choosing a folder: they are kept in an app folder for that job and deleted with the job.
- **Read aloud and voice dictation (offline):** The Listen button reads any answer with a local voice (no emojis read out). The microphone next to the paperclip writes what you say into the text box while you talk (Parakeet, runs on your computer). Both models are downloaded once, on the first start, and kept between updates. In **Settings > Ditado por voz** (voice dictation) you choose whether you send the request yourself or it is sent after 4 seconds of silence.
- **Time, tokens and quota per request:** While agents work, the strip above the text box shows the time since your request and the tokens spent so far. The last answer of each request shows the total next to Listen: time, tokens and how much of the 5h and weekly quotas it used. In maintenance jobs, each task gets its own summary with the time the agents really worked.
- **Ask while it works:** Write in the message box while an agent is working and another agent of the same job answers in the conversation, from a copy of the project and the live progress, without stopping the work. What you write is also handed to the agents of the next stages. Agents are told to close every window and program they opened as soon as each test ends.
- **Remote Control on your phone:** In **Settings > Remote Control**, scan a QR code and follow your jobs from anywhere: progress, tasks of the stage and the conversation. The panel is a web page that you add to the iPhone Home Screen, without the App Store, and it sends notifications when a plan or a delivery is ready, when a quota ends or renews, and when a job finishes or fails. The icon shows how many notices you have not seen yet. It works while the computer is on and TunaBot is open. The content leaves the computer encrypted and only your phone can open it; the QR code works for one phone and expires in 5 minutes. The same screen lists the allowed phones, shows who is connected and disconnects any of them. From the phone you can also approve a plan or a delivery, ask for changes, ask questions, send new requests, pause, resume and start the next stage. The **Jobs** and **Projects** tabs let you start a new job in a project, and rename, archive or delete from the list. Approving, publishing and deleting ask for confirmation, and deleting never removes the project files. You can turn the commands off in the same screen; the phone then only shows. While a job runs, the top of the panel shows how much of the 5-hour and weekly quota is left for the agent that is working. The job screen also shows the effort of each agent and lets you change it; only the agent that is working stays locked until it finishes. Turn on **Monitorar a temperatura pelo celular** (temperature on the phone) to see the hottest processor core live, read from Core Temp, which TunaBot installs with your permission if you do not have it. Choose the maximum temperature to get a warning, and optionally let the computer shut down when it stays 1 minute above it and does not cool down 1 minute after the warning. You can also shut the computer down from the phone: it asks for confirmation, gives 20 seconds to cancel, saves the jobs and tells you when the computer is off. Other programs close without saving.
- **Clean job screen, your choice:** By default the job screen is minimal: stages in one line, one Simulation / Real agents toggle, and Copy, Listen and usage on older answers show up on mouse-over. In **Settings > Tela do trabalho** (job screen) you can switch to **Detalhada** (detailed) to see everything, with no restart.
- **Flowcharts drawn in the answer:** Mermaid flowcharts appear as boxes and arrows, with a **Ver código** (view code) button; Listen reads them as sentences.
- **What's new:** **Settings > Novidades** (what's new) lists, in plain words, what changed in each version.

### Build from source (Windows)

```powershell
# The project lives in the app folder
cd app

# Install dependencies (requires Bun 1.4+ and Node 24+)
bun install --frozen-lockfile

# Run backend + React UI automated tests (temporary sample folders only)
bun run react:test

# Run in development mode
bun run react:dev

# Build and package the Windows NSIS installer (.exe) and in-place updater (.zip) in dist-tunabot/
bun run react:package:win
```

Helper script on Windows: `.\scripts\run-tunabot.ps1 -Action dev|build|start|test|package`.

---

## Português

### Programação organizada por projeto e por trabalho

O TunaBot é uma derivação pessoal e não comercial do [OpenBot](https://github.com/openbot-hub/openbot). Ele embute o motor local Electron/Node/SQLite, o seletor nativo de pastas, o conector GitHub OAuth e os provedores de agentes do OpenBot em uma interface **React 19** focada em **Projetos** e **Trabalhos**.

- **Isolamento total por projeto e por trabalho:** Tarefas em pastas diferentes nunca se misturam, e cada novo trabalho mantém conversa, linha do tempo, arquivos alterados, testes, revisão e aprovação independentes — mesmo dentro da mesma pasta. No Windows, as etapas protegidas (Onboarding, planejamento, auditoria, memória e worktrees de tarefa) executam **GPT Codex**, **Claude Code** e **Antigravity** dentro de um **isolador nativo do Windows** (`TunaBotConfine.exe`): eles gravam só na pasta da tarefa, e suas pastas pessoais, credenciais e outros projetos ficam fechados enquanto eles trabalham. No fim, todas as permissões voltam ao normal. Node, npm, Git e `localhost` funcionam lá dentro. O Windows não consegue proteger discos exFAT, FAT ou de rede: o TunaBot avisa e proíbe os agentes de mexer neles.
- **Aplicativo Windows independente:** Não precisa do OpenBot original instalado ou aberto. Possui identidade própria (`local.arthur.tunabot`), pasta de instalação própria (`%LOCALAPPDATA%\Programs\TunaBot`), dados isolados (`%APPDATA%\TunaBot\tunabot-jobs.db`; quem veio do ReactBot continua na pasta `%APPDATA%\ReactBot`), atalhos e bandeja próprios. Com a janela fechada, passar o mouse no ícone da bandeja mostra um resumo, e o botão direito mostra quem está trabalhando, a tarefa de agora, o andamento e a franquia, com botões para pausar com segurança, abrir e sair.

### Fluxo em 5 etapas com agentes configuráveis

Todo trabalho fica pausado antes de iniciar até você confirmar a tarefa, a pasta local, o repositório GitHub (opcional) e a equipe de agentes:

1. **Coordenação e planejamento** — alinha tarefa e pasta local pelo seletor do sistema, investiga o projeto e monta o plano.
2. **Implementação e testes** — aplica o plano e roda os testes.
3. **Revisão e busca de regressões** — analisa diffs e procura bugs ou regressões.
4. **Avaliação da revisão** — avalia os achados e solicita rodadas de correção quando necessário, ou libera para sua aprovação.
5. **Aprovação final (+ envio opcional ao GitHub)** — pausa até você aprovar localmente, pedir ajustes ou aprovar e autorizar o agente a subir para o GitHub com autonomia e segurança.

| Papel no fluxo | Agente padrão | Configurável? |
| --- | --- | --- |
| Coordenação e planejamento | **GPT (`codex`)** | Sim (padrão global e por trabalho) |
| Implementação e testes | **Claude (`claude`)** | Sim (padrão global e por trabalho) |
| Revisão e busca de regressões | **Antigravity (`antigravity`)** | Sim (padrão global e por trabalho) |
| Avaliação da revisão | **GPT (`codex`)** | Sim (padrão global e por trabalho) |

### Trabalhar em projetos existentes (inclusive como colaborador)

Tipos de trabalho: **Nova tarefa**, **Projeto de manutenção** e **Onboarding**.

1. **Onboarding (estudo somente leitura).** Escolha uma pasta local ou um repositório do GitHub (da sua conta ou colando o link; o clone vai para uma pasta vazia, nunca por cima de arquivos). Diga de quem é o projeto:
   - **Projeto próprio:** você escolhe como as tarefas usam o Git.
   - **Projeto colaborativo** (de uma empresa ou de outras pessoas): você confirma que a organização permite enviar o código aos provedores de IA escolhidos.

   Vários agentes estudam o projeto numa cópia isolada: inventário, arquitetura, regras de negócio/APIs/testes, validação cruzada e consolidação. Nenhum código, branch ou arquivo do seu projeto muda. O relatório separa fatos, inferências e lacunas, e o conhecimento fica salvo por projeto e commit. **Abrir projeto de manutenção** cria (ou abre) o trabalho de manutenção, sem criar branch e sem rodar nada.
2. **Política Git por projeto.** Projeto próprio: branch atual, branch por tarefa + push, branch por tarefa + pull request, ou somente local. **Projeto colaborativo com remoto usa sempre uma branch por tarefa e pull request.** O TunaBot bloqueia push na branch base e em branches de outras pessoas, e nunca faz merge.
3. **Branch da tarefa.** A branch só é criada depois que você aprova o plano, a partir da base atualizada, numa worktree própria (sua pasta e outras tarefas não são tocadas). O nome vem do ticket e do título (`feature/PROJ-42-...`). Correções e feedback do PR usam a mesma branch; uma branch já integrada nunca é reaproveitada.
4. **Auditoria.** O botão **Auditar** analisa o projeto inteiro ou só as alterações da tarefa: dois investigadores independentes, validação cruzada e consolidação. Cada achado traz evidência, arquivo e linha, severidade, confiança e como verificar. Marque os achados e clique em **Corrigir problemas encontrados**: a auditoria do projeto vira uma tarefa nova em branch nova; a das alterações fica na mesma branch. Use **Auditar alterações novamente** antes de publicar.
5. **Acompanhamento do pull request.** Depois da sua aprovação, o próprio TunaBot faz o commit exatamente do que você aprovou, o push da branch da tarefa e cria ou atualiza o PR (sem caminhos locais nem nome dos agentes no texto). Os ganchos de commit do projeto não rodam nesse commit, então os agentes rodam as mesmas verificações antes de terminar. Ele consulta o PR pela API do GitHub ao abrir o app, ao abrir o trabalho e a cada 5 minutos, esperando mais quando o GitHub limita as consultas. Estados: aguardando revisão, alterações solicitadas, CI com falha, aprovado (aguardando merge), integrado, fechado sem merge.
   - **Alterações solicitadas:** o mascote desapontado mostra um resumo dos comentários e o botão **Resolver feedback do PR**, que leva os agentes de volta à mesma branch e ao mesmo PR. Os comentários são tratados como dados, não como ordens.
   - **Integrado (merge):** a tarefa é encerrada e o TunaBot comemora uma única vez. Nenhuma branch é apagada automaticamente.

Requer o GitHub CLI (`gh`) instalado e autenticado. Detalhes e limitações: [Onboarding, auditoria e PRs](app/docs/TUNABOT-ONBOARDING-AUDITORIA-PR.md).

### Destaques

- **Franquias ao vivo (5h + Semanal):** Mostra simultaneamente as janelas de **5h** e **Semanal (7d)** do GPT/Codex e do Claude Code, além dos grupos de modelos do **Antigravity**, com os **logos oficiais dos provedores** nos anéis duplos do canto inferior esquerdo.
- **Progresso ao vivo:** O cartão do trabalho mostra o que o agente faz agora (lendo, editando, testando, rodando um comando), a lista de tarefas dele, o percentual do trabalho inteiro e da etapa atual, e um placar de edições, comandos e testes.
- **Agente reserva quando a franquia acaba:** Escolha agente, modelo e esforço reserva para cada papel. Se a franquia do principal acabar, a reserva assume com o contexto do que já foi feito e do que falta. Quando a franquia volta, o principal reassume na etapa seguinte. Se todos os agentes do papel ficarem sem franquia, ou se você escolher nenhuma reserva, o trabalho espera e continua sozinho quando ela renovar; o TunaBot precisa estar aberto. Você pode cancelar a espera, e um trabalho que você pausou nunca volta sozinho.
- **Pausa antes de a franquia acabar:** O agente é avisado quando restam 6% da franquia de 5 horas (3% da semanal) e escolhe só as tarefas que cabem. Com 3% (1% na semanal) ele termina o que está aberto, grava onde parou e o trabalho pausa, para não perder nada. Se ele não parar, o TunaBot pausa por ele. O trabalho continua sozinho, na mesma conversa, quando a franquia renova. Com agente reserva, o trabalho passa para a reserva.
- **Testes curtos, que você pode acompanhar:** Quem implementa confere por script só o que mudou. Quem revisa faz o teste mais completo, com limite de tempo e no máximo duas vezes cada teste. Quando um agente abre o programa para testar, você pode mostrar a janela ou tirar o som sem pausar o trabalho.
- **Escalonamento automático de esforço:** Quando pede correções, a avaliação pode subir o esforço da implementação em 1 nível, só com um motivo escrito e só para aquela rodada; depois volta ao nível que você escolheu. O da revisão sobe quando a avaliação aponta riscos críticos ou regressões recorrentes. Cada etapa ou pedido novo começa no nível que você escolheu. Dá para desligar em **Configurações**.
- **Pausar com segurança e retomar:** O botão **Pausar com segurança** para o trabalho assim que o agente termina a tarefa atual. O progresso é gravado em disco o tempo todo: queda de luz ou reinício não faz a etapa recomeçar do zero. Se a internet cair, o trabalho pausa e retoma sozinho quando ela voltar (até 2 horas).
- **GitHub com repositórios públicos e privados:** Faça login com sua conta do GitHub em **Configurações**, libere seus repositórios públicos ou privados, vincule por projeto ou por trabalho e escolha na aprovação final se quer manter local ou deixar o agente escolher a estratégia mais segura de commit/branch/PR (sem `--force`). Em projetos com política Git, quem publica é o próprio TunaBot, seguindo essa política.
- **Rostinhos animados, bots dormindo (`Zzz`), seu avatar e aviso sonoro:** Personalize cor, formato e expressão de cada agente e do **seu avatar na etapa de Aprovação** (desenho, foto própria ou inicial). O agente ativo anima enquanto trabalha, os bots em espera cochilam babando com `z Z Z` saindo da cabeça, e o **aviso sonoro periódico configurável** alerta quando chegar a sua vez de aprovar.
- **Atualizações automáticas via GitHub Releases:** O TunaBot procura novas versões ao iniciar, a cada 30 minutos e em **Configurações**. O atualizador roda sem abrir o terminal e verifica a versão instalada. Em Arquivos de Programas, ele usa o instalador e o Windows pode pedir autorização de administrador. Nas demais pastas, ele dá preferência ao ZIP.
- **Gestão rápida na barra lateral e menu de botão direito:** Trabalhos e rascunhos aparecem direto na barra lateral, com botão de **Configurações** acessível também dentro de cada trabalho e, no botão direito, as opções de arquivar ou excluir (a exclusão pede confirmação). O que você arquiva fica no filtro **Arquivados**. Um projeto sem trabalhos pode ser excluído da lista; a pasta no seu computador nunca é apagada.
- **Prévia do site local dentro do app:** Quando o agente responde com um endereço local, como `http://localhost:5173`, a página abre num painel ao lado da conversa, com Recarregar, "Abrir no navegador externo" e Fechar. Se você pedir para ver o resultado, o agente inicia o servidor do projeto e passa o endereço.
- **Anexos:** Anexe PDF, Word, planilhas, imagens e outros arquivos pelo clipe, arrastando ou com Ctrl+V. Clique em qualquer anexo para ver a prévia dentro do app, antes ou depois de enviar. Arquivos grandes mostram barra de progresso. Dá para anexar antes de escolher a pasta: os anexos ficam numa pasta do app para aquele trabalho e são apagados junto com ele.
- **Leitura em voz e ditado (sem internet):** O botão Ouvir lê qualquer resposta com uma voz local (sem ler emojis). O microfone ao lado do clipe escreve na caixa o que você fala, enquanto você fala (Parakeet, roda no seu computador). Os dois modelos são baixados uma vez, na primeira abertura, e ficam guardados entre as atualizações. Em **Configurações > Ditado por voz** você escolhe se envia o pedido você mesmo ou se ele é enviado após 4 segundos de silêncio.
- **Etapas do projeto:** Quando o pedido é grande demais para uma entrega só, ou quando você pede, o planejador divide o projeto em etapas e o TunaBot guarda a lista. Quando você aprova uma etapa, o TunaBot sobe o trabalho para o GitHub, confere se o commit chegou mesmo e para. A próxima etapa só começa quando você clica em **Continuar para a etapa N**, no computador ou no celular: o trabalho segue na mesma conversa, entrega o seu pedido original aos agentes e prepara o plano daquela etapa. Se o envio falhar, a próxima etapa espera e o botão **Enviar de novo** tenta outra vez. Nada é programado antes de você aprovar o plano daquela etapa, e pedidos pequenos não são divididos. Antes disso, dá para clicar em **Solicitar alterações** e pedir uma melhoria na mesma conversa: ela não conta como etapa, e a próxima continua esperando.
- **Atualização do aplicativo publicada sozinha:** Quando o projeto é um programa de computador feito com electron-builder e electron-updater, que se atualiza por um repositório público do GitHub, aprovar o resultado também publica a versão nova. Antes, o TunaBot confere o número da versão, o instalador e os arquivos enviados. Se o instalador for mais antigo que o código, o agente gera outro. Se só a versão falhar, o botão **Publicar a versão** tenta de novo e a próxima etapa não fica travada. Se o repositório for privado, o TunaBot avisa que o programa instalado não vai se atualizar sozinho e abre um passo a passo para criar o seu próprio endereço de atualização no Cloudflare.
- **Tempo, tokens e franquia por pedido:** Enquanto os agentes trabalham, a faixa acima da caixa de texto mostra o tempo desde o seu pedido e os tokens gastos até agora. A última resposta de cada pedido mostra o total ao lado do Ouvir: tempo, tokens e quanto gastou das franquias de 5h e semanal. Na manutenção, cada tarefa ganha o próprio resumo, com o tempo real dos agentes trabalhando.
- **Pergunte enquanto ele trabalha:** Escreva na caixa de mensagem com um agente trabalhando e outro agente do mesmo trabalho responde na conversa, a partir de uma cópia do projeto e do andamento, sem parar o trabalho. O que você escreve também chega aos agentes das etapas seguintes. Os agentes recebem a regra de fechar cada janela e programa que abriram assim que o teste termina.
- **Remote Control no celular:** Em **Configurações > Remote Control**, leia um QR Code e acompanhe os trabalhos de qualquer lugar: andamento, tarefas da etapa e conversa. O painel é uma página que vai para a Tela de Início do iPhone, sem App Store, e manda avisos quando um plano ou uma entrega fica pronta, quando a franquia acaba ou renova e quando o trabalho termina ou falha. O ícone mostra quantos avisos você ainda não viu. Funciona com o computador ligado e o TunaBot aberto. O conteúdo sai criptografado do computador e só o seu celular consegue abrir; o QR Code serve para um celular só e vence em 5 minutos. A mesma tela lista os celulares liberados, mostra quem está conectado e desconecta qualquer um. Pelo celular você também aprova o plano ou a entrega, pede ajustes, faz perguntas, manda pedidos novos, pausa, retoma e começa a próxima etapa. As abas **Trabalhos** e **Projetos** deixam criar um trabalho em um projeto e renomear, arquivar ou apagar direto da lista. Aprovar, publicar e apagar pedem confirmação, e apagar nunca remove os arquivos do projeto. Dá para desligar os comandos na mesma tela; aí o celular só acompanha. Enquanto um trabalho roda, o topo do painel mostra quanto resta da franquia de 5 horas e da semana do agente que está trabalhando. A tela do trabalho também mostra o esforço de cada agente e deixa mudar; só quem está trabalhando fica travado até terminar. Ligue **Monitorar a temperatura pelo celular** para ver ao vivo o núcleo mais quente do processador, lido do Core Temp, que o TunaBot instala com a sua permissão se você não tiver. Escolha a temperatura máxima para receber um aviso e, se quiser, deixe o computador desligar quando ele ficar 1 minuto acima dela e não esfriar em 1 minuto depois do aviso. Também dá para desligar o computador pelo celular: ele pede confirmação, dá 20 segundos para cancelar, salva os trabalhos e avisa quando o computador saiu do ar. Os outros programas fecham sem salvar.
- **Tela do trabalho limpa, do seu jeito:** Por padrão a tela é minimalista: etapas numa linha só, um botão único Simulação / Agentes reais, e Copiar, Ouvir e o gasto das respostas antigas aparecem ao passar o mouse. Em **Configurações > Tela do trabalho** dá para escolher **Detalhada** e ver tudo, sem reiniciar.
- **Fluxogramas desenhados na resposta:** Fluxogramas mermaid aparecem como caixas e setas, com o botão **Ver código**; o Ouvir lê o fluxograma em frases.
- **Novidades:** Em **Configurações > Novidades** você vê, em poucas palavras, o que mudou em cada versão.

### Compilar a partir do código-fonte (Windows)

```powershell
# O projeto fica na pasta app
cd app

# Instalar dependências (requer Bun 1.4+ e Node 24+)
bun install --frozen-lockfile

# Rodar os testes automatizados (usa apenas pastas de exemplo temporárias)
bun run react:test

# Rodar em desenvolvimento
bun run react:dev

# Gerar o instalador Windows (.exe) e o pacote de atualização in-place (.zip) em dist-tunabot/
bun run react:package:win
```

No Windows, também é possível usar `.\scripts\run-tunabot.ps1 -Action dev|build|start|test|package`.

---

## Origin and license / Origem e licença

TunaBot is an independent derivative of OpenBot, **not an official OpenBot release**. OpenBot is available at [openbot-hub/openbot](https://github.com/openbot-hub/openbot). The derived code remains subject to the [PolyForm Noncommercial License 1.0.0](LICENSE) and its required notices. This project is intended for personal, noncommercial use.

O TunaBot é uma derivação independente do OpenBot, **não uma versão oficial do OpenBot**. O código original está em [openbot-hub/openbot](https://github.com/openbot-hub/openbot). O código derivado continua sujeito à [Licença PolyForm Noncommercial 1.0.0](LICENSE) e aos avisos obrigatórios. Este projeto se destina a uso pessoal e não comercial.

Required Notice: Copyright 2026 Synthetify Labs spółka z ograniczoną odpowiedzialnością.

Required Notice: For a commercial license, contact licenses@openbot.run.
