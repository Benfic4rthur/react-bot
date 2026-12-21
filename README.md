<div align="center">

<img src="app/assets/tunabot-mascot-icon.png" alt="TunaBot icon" width="112" />

# TunaBot

**Task Unification Network for Agents** · *formerly / antes ReactBot*

**A project-first multi-agent coding desktop app built with React 19 on top of OpenBot.**  
**Um aplicativo desktop de programação organizado por projetos e trabalhos, com interface React 19 sobre o motor do OpenBot.**

[![Download Windows Installer](https://img.shields.io/badge/Download-Windows%20x64%20(.exe)-2563eb?style=for-the-badge&logo=windows)](https://github.com/Benfic4rthur/tunabot/releases/latest/download/TunaBot-Setup-0.92.2-x64.exe)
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

1. Download **`TunaBot-Setup-0.92.2-x64.exe`** from [**GitHub Releases**](https://github.com/Benfic4rthur/tunabot/releases/latest) (or click the blue **Download Windows x64 (.exe)** button above).
2. Run the installer — it installs TunaBot into `%LOCALAPPDATA%\Programs\TunaBot`, creates **Desktop** and **Start Menu** shortcuts, and keeps a completely separate profile from official OpenBot.
3. Open **TunaBot** from your Desktop or Taskbar. Closing the window (`X`) minimizes it to the Windows system tray; minimizing (`—`) keeps it in the taskbar; right-click the tray icon → **Sair do TunaBot** to exit completely.

---

## Interface Preview / Visão da Interface

<div align="center">

**Workspace Home — Live 5h & Weekly Quotas, Official Provider Rings, Projects & Jobs**  
<img src="app/assets/tunabot-home-preview.png" alt="TunaBot Home workspace with live 5h and Weekly quotas, projects grouped by folder and recent jobs" width="100%" />

<br />

**Job Conversation — Clean Layout, Drawn Flowcharts, Built-in Preview, Read Aloud, Voice Dictation & Attachments**  
<img src="app/assets/tunabot-job-preview.png" alt="TunaBot job conversation in the clean layout: one-line stages, single mode toggle, a drawn flowchart and the local site open in the preview panel" width="100%" />

<br />

**Settings — Connected Providers, Animated Avatars, Read Aloud, Voice Dictation & GitHub Integration**  
<img src="app/assets/tunabot-settings-preview.png" alt="TunaBot Settings with connected providers, avatar customization, read-aloud voice and voice dictation options" width="100%" />

</div>

---

## English

### Coding work, organized around the project and the job

TunaBot is a personal, noncommercial derivative of [OpenBot](https://github.com/openbot-hub/openbot). It embeds OpenBot's local Electron engine, SQLite WAL persistence, native OS folder picker, GitHub OAuth connector, and multi-provider agent runtime while delivering a **React 19** workspace built around **Projects** and **Jobs**.

- **Strict isolation by project and job:** Tasks in one local folder stay completely separated from tasks in another folder. Every new job keeps its own conversation, timeline, changed files, test results, code review, and approval history — even when two jobs target the same folder.
- **Standalone desktop app:** Does not require OpenBot to be installed or running. All data lives separately in `%APPDATA%\TunaBot\tunabot-jobs.db`.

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

### Key features

- **Live dual-window quota monitoring:** Displays both **5h session** and **Weekly (7d)** quotas for GPT/Codex and Claude Code, plus **Antigravity** model group windows, with official provider logos inside concentric quota rings on the left rail.
- **GitHub OAuth for public & private repositories:** Connect your GitHub account inside **Settings**, authorize public or private repos, link a repository per project or per job, and decide on Final Approval whether to keep changes local or let the agent autonomously pick the safest commit/branch/PR strategy (never destructive `--force` pushes).
- **Customizable animated avatars & approval sound:** Customize the color, silhouette, and expression of GPT, Claude, Antigravity, and **your own Approval avatar** (mascot drawing, uploaded photo, or initials). Active agents animate while working, idle agents snooze with cartoon `z Z Z` and drool, and an optional periodic chime notifies you whenever a job is waiting for your approval.
- **Automatic updates via GitHub Releases:** TunaBot checks for updates on startup and from **Settings**. The updater runs without a terminal and verifies the installed version. Installations in Program Files use the installer and may require Windows administrator approval. Other installations prefer the ZIP package.
- **Fast workspace management:** All projects and drafts appear in the left sidebar; right-click any job card or sidebar item to open/configure or delete with smart confirmation guards.
- **Built-in preview of local sites:** When an agent answers with a local address such as `http://localhost:5173`, the page opens in a panel next to the conversation, with Reload, "Open in external browser" and Close. Agents start the project server and give the address when you ask to see the result.
- **Attachments:** Attach PDFs, Word files, spreadsheets, images and other files with the paperclip, drag and drop, or Ctrl+V. Click any attachment to preview it inside the app, before or after sending. Large files show a progress bar. You can attach files before choosing a folder: they are kept in an app folder for that job and deleted with the job.
- **Read aloud and voice dictation (offline):** The Listen button reads any answer with a local voice (no emojis read out). The microphone next to the paperclip writes what you say into the text box while you talk (Parakeet, runs on your computer). In **Settings > Ditado por voz** (voice dictation) you choose whether you send the request yourself or it is sent after 3 seconds of silence.
- **Time, tokens and quota per request:** While agents work, the strip above the text box shows the time since your request and the tokens spent so far. The last answer of each request shows the total next to Listen: time, tokens and how much of the 5h and weekly quotas it used.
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

- **Isolamento total por projeto e por trabalho:** Tarefas em pastas diferentes nunca se misturam, e cada novo trabalho mantém conversa, linha do tempo, arquivos alterados, testes, revisão e aprovação independentes — mesmo dentro da mesma pasta.
- **Aplicativo Windows independente:** Não precisa do OpenBot original instalado ou aberto. Possui identidade própria (`local.arthur.tunabot`), pasta de instalação própria (`%LOCALAPPDATA%\Programs\TunaBot`), dados isolados (`%APPDATA%\TunaBot\tunabot-jobs.db`), atalhos e bandeja próprios.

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

### Destaques

- **Franquias ao vivo (5h + Semanal):** Mostra simultaneamente as janelas de **5h** e **Semanal (7d)** do GPT/Codex e do Claude Code, além dos grupos de modelos do **Antigravity**, com os **logos oficiais dos provedores** nos anéis duplos do canto inferior esquerdo.
- **GitHub com repositórios públicos e privados:** Faça login com sua conta do GitHub em **Configurações**, libere seus repositórios públicos ou privados, vincule por projeto ou por trabalho e escolha na aprovação final se quer manter local ou deixar o agente escolher a estratégia mais segura de commit/branch/PR (sem `--force`).
- **Rostinhos animados, bots dormindo (`Zzz`), seu avatar e aviso sonoro:** Personalize cor, formato e expressão de cada agente e do **seu avatar na etapa de Aprovação** (desenho, foto própria ou inicial). O agente ativo anima enquanto trabalha, os bots em espera cochilam babando com `z Z Z` saindo da cabeça, e o **aviso sonoro periódico configurável** alerta quando chegar a sua vez de aprovar.
- **Atualizações automáticas via GitHub Releases:** O TunaBot procura novas versões ao iniciar e em **Configurações**. O atualizador roda sem abrir o terminal e verifica a versão instalada. Em Arquivos de Programas, ele usa o instalador e o Windows pode pedir autorização de administrador. Nas demais pastas, ele dá preferência ao ZIP.
- **Gestão rápida na barra lateral e menu de botão direito:** Trabalhos e rascunhos aparecem direto na barra lateral, com botão de **Configurações** acessível também dentro de cada trabalho e exclusão via botão direito com confirmação inteligente.
- **Prévia do site local dentro do app:** Quando o agente responde com um endereço local, como `http://localhost:5173`, a página abre num painel ao lado da conversa, com Recarregar, "Abrir no navegador externo" e Fechar. Se você pedir para ver o resultado, o agente inicia o servidor do projeto e passa o endereço.
- **Anexos:** Anexe PDF, Word, planilhas, imagens e outros arquivos pelo clipe, arrastando ou com Ctrl+V. Clique em qualquer anexo para ver a prévia dentro do app, antes ou depois de enviar. Arquivos grandes mostram barra de progresso. Dá para anexar antes de escolher a pasta: os anexos ficam numa pasta do app para aquele trabalho e são apagados junto com ele.
- **Leitura em voz e ditado (sem internet):** O botão Ouvir lê qualquer resposta com uma voz local (sem ler emojis). O microfone ao lado do clipe escreve na caixa o que você fala, enquanto você fala (Parakeet, roda no seu computador). Em **Configurações > Ditado por voz** você escolhe se envia o pedido você mesmo ou se ele é enviado após 3 segundos de silêncio.
- **Tempo, tokens e franquia por pedido:** Enquanto os agentes trabalham, a faixa acima da caixa de texto mostra o tempo desde o seu pedido e os tokens gastos até agora. A última resposta de cada pedido mostra o total ao lado do Ouvir: tempo, tokens e quanto gastou das franquias de 5h e semanal.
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
