<div align="center">

<img src="assets/reactbot-mascot-icon.png" alt="ReactBot icon" width="112" />

# ReactBot

**A project-first coding workspace built from OpenBot.**  
**Um espaço de programação organizado por projeto, derivado do OpenBot.**

[English](#english) · [Português](#português) · [Technical Guide](REACTBOT.md) · [Downloads](#downloads--downloads) · [OpenBot](https://github.com/openbot-hub/openbot)

<img src="assets/reactbot-mascot-cover.png" alt="ReactBot cover: separate coding workspaces linked by an agent workflow" width="100%" />

</div>

## English

### Coding work, organized around the work

ReactBot is a personal, noncommercial derivative of [OpenBot](https://github.com/openbot-hub/openbot). It keeps OpenBot's local Electron desktop engine, SQLite WAL persistence, native OS folder picker, and multi-provider agent runtime while replacing the main experience with a **React 19** workspace focused on **Projects** and **Jobs**.

The central idea is simple: **one project, many distinct jobs; one place to follow each job**. A task in one folder (such as Glint) stays completely isolated from a task in another folder (such as NatCont). Each new job keeps its own conversation, timeline, changed files, test results, code review, and final approval — even when two jobs target the same folder.

### Workflow and configurable agent roles

Every job follows a function-driven 5-stage pipeline:

1. **Coordination and planning** — gathers the task and local folder (picked via the OS folder dialog), pauses until you explicitly confirm, investigates the project, and writes a plan.
2. **Implementation and tests** — applies the plan and executes tests.
3. **Review and regression check** — inspects changes and searches for bugs and regressions.
4. **Review evaluation** — evaluates findings and requests targeted fix rounds from the implementation agent when needed, or submits the result for final approval.
5. **Final approval** — pauses cleanly until you approve the delivery or request adjustments.

#### Default agent configuration

By default, ReactBot assigns:

| Role | Default agent |
| --- | --- |
| Coordination and planning | **GPT (`codex`)** |
| Implementation and tests | **Claude (`claude`)** |
| Review and regression check | **Antigravity (`antigravity`)** |
| Review evaluation | **GPT (`codex`)** |

#### How to switch agents per role

- **Global defaults:** Open **Agent configuration & quotas** from the left rail (gauge icon) or the home header (**Configuração dos agentes**) to select any available provider for each of the 4 roles, or click **Restore defaults**. Changing the global default affects only new jobs; existing and completed jobs keep the exact agent configuration saved when they were created.
- **Per-job override:** When creating a new job, you can inspect and change who coordinates, implements, reviews, and evaluates directly in the pre-start confirmation panel before clicking **Confirm task and folder to start**.
- **Provider availability guard:** If a selected provider is unavailable (not signed in, disabled, or missing CLI) for the active execution mode, ReactBot highlights the affected role and blocks job startup until you choose an available provider or connect the account.
- **Provider quotas and authentication:** The left rail displays live circular quota rings for GPT, Claude, and Antigravity. Click any ring to inspect remaining allowance, reset countdowns, and connect or refresh providers.
- **Persistence and resume:** Every stage, message, decision, changed file, test output, review, and agent assignment is stored in `%APPDATA%\ReactBot\reactbot-jobs.db`. Closing and reopening the app lets you resume interrupted jobs from the exact stage where they stopped using the same saved agent configuration.

### Build, package, and test (Windows)

```powershell
# Install dependencies (requires Bun 1.4+ and Node 24+)
bun install --frozen-lockfile

# Run automated backend + React UI tests (uses temporary sample folders only)
bun run react:test

# Run in development mode
bun run react:dev

# Build and generate the Windows NSIS installer (dist-reactbot/ReactBot-Setup-<version>-x64.exe)
bun run react:package:win
```

On Windows, you can also use the helper launcher `.\scripts\run-reactbot.ps1 -Action dev|build|start|test|package`.

### Separation from official OpenBot

ReactBot uses its own application ID (`local.arthur.reactbot`), executable (`ReactBot.exe`), Windows install directory (`%LOCALAPPDATA%\Programs\ReactBot`), Desktop and Start Menu shortcuts (`ReactBot`), system tray icon, user data directory (`%APPDATA%\ReactBot`), agent workspace root (`%USERPROFILE%\ReactBot`), protocol scheme (`reactbot://`), and disabled OpenBot auto-updater so it never replaces or shares databases with an official OpenBot installation.

---

## Português

### Programação organizada pelo trabalho

O ReactBot é uma derivação pessoal e não comercial do [OpenBot](https://github.com/openbot-hub/openbot). Ele aproveita o motor local Electron/Node/SQLite e as integrações com provedores do OpenBot, oferecendo uma interface em **React 19** organizada por **Projetos** e **Trabalhos**.

A ideia central é simples: **um projeto pode ter vários trabalhos separados, e cada trabalho tem um lugar próprio para acompanhar tudo**. Uma tarefa em uma pasta (como Glint) nunca se mistura com outra pasta (como NatCont). Cada trabalho mantém conversa, linha do tempo, arquivos alterados, testes, revisão e aprovação final independentes — mesmo quando dois trabalhos usam a mesma pasta.

### Fluxo e configuração flexível dos agentes

Cada trabalho segue 5 etapas orientadas pela função, mostrando sempre qual agente foi escolhido para executá-la:

1. **Coordenação e planejamento** — pergunta o que precisa ser feito e em qual pasta local trabalhar (via janela do sistema), pausa até sua confirmação explícita, investiga o projeto e elabora o plano.
2. **Implementação e testes** — executa o plano e roda os testes.
3. **Revisão e busca de regressões** — analisa alterações e procura regressões.
4. **Avaliação da revisão** — avalia os achados e solicita rodadas de correção ao agente implementador quando necessário, ou encaminha o resultado para sua aprovação.
5. **Aprovação final** — pausa de forma durável até você aprovar ou solicitar ajustes.

#### Configuração padrão dos agentes

Por padrão, o ReactBot usa:

| Papel | Agente padrão |
| --- | --- |
| Coordenação e planejamento | **GPT (`codex`)** |
| Implementação e testes | **Claude (`claude`)** |
| Revisão e busca de regressões | **Antigravity (`antigravity`)** |
| Avaliação da revisão | **GPT (`codex`)** |

#### Como trocar os agentes de cada etapa

- **Padrão global:** Abra **Configuração dos agentes e franquias** pelo rail lateral esquerdo (ícone de medidor) ou pelo botão **Configuração dos agentes** na tela inicial para escolher, entre os provedores disponíveis, quem coordena, quem implementa, quem revisa e quem avalia a revisão (com opção de restaurar o padrão). Alterar o padrão afeta apenas novos trabalhos; trabalhos antigos preservam a configuração salva neles.
- **Personalização por trabalho:** Ao criar um trabalho, você visualiza e pode alterar os agentes de cada papel antes de clicar em **Confirmar tarefa e pasta para iniciar**.
- **Bloqueio por provedor indisponível:** Quando um provedor escolhido não está disponível no modo atual, o ReactBot exibe um aviso indicando o papel afetado e impede o início até você escolher outro agente disponível ou conectar o provedor.
- **Franquias e autenticação:** O rail lateral esquerdo exibe os anéis circulares de franquia para GPT, Claude e Antigravity. Clique em qualquer anel para ver a cota restante, previsão de renovação e conectar contas.
- **Persistência e retomada:** Tudo fica gravado em `%APPDATA%\ReactBot\reactbot-jobs.db`. Ao fechar e reabrir o aplicativo, cada trabalho retoma exatamente de onde parou mantendo o histórico e os agentes escolhidos naquele trabalho.

### Compilar, empacotar e testar (Windows)

```powershell
# Instalar dependências (requer Bun 1.4+ e Node 24+)
bun install --frozen-lockfile

# Rodar os testes automatizados (usa apenas pastas de exemplo temporárias)
bun run react:test

# Rodar em desenvolvimento
bun run react:dev

# Gerar o instalador Windows NSIS (dist-reactbot/ReactBot-Setup-<versão>-x64.exe)
bun run react:package:win
```

No Windows, também é possível usar `.\scripts\run-reactbot.ps1 -Action dev|build|start|test|package`.

### Separação em relação ao OpenBot original

O ReactBot possui identidade (`local.arthur.reactbot`), executável (`ReactBot.exe`), pasta de instalação (`%LOCALAPPDATA%\Programs\ReactBot`), atalhos na Área de Trabalho e Menu Iniciar (`ReactBot`), ícone na bandeja do sistema, dados do usuário (`%APPDATA%\ReactBot`), pasta de workspaces (`%USERPROFILE%\ReactBot`), protocolo (`reactbot://`) e auto-updater desativado, garantindo convivência totalmente separada da instalação oficial do OpenBot.

## Downloads / Downloads

- **Windows installer / Instalador para Windows:** Build locally with `bun run react:package:win` (`dist-reactbot/ReactBot-Setup-0.91.1-x64.exe`) or check [Releases](https://github.com/Benfic4rthur/react-bot/releases).
- **Technical architecture & setup details / Detalhes técnicos:** [REACTBOT.md](REACTBOT.md).

## Origin and license / Origem e licença

ReactBot is an independent derivative of OpenBot, **not an official OpenBot release**. OpenBot is available at [openbot-hub/openbot](https://github.com/openbot-hub/openbot). The derived code remains subject to the [PolyForm Noncommercial License 1.0.0](LICENSE) and its required notices. This project is intended for personal, noncommercial use.

O ReactBot é uma derivação independente do OpenBot, **não uma versão oficial do OpenBot**. O código original está em [openbot-hub/openbot](https://github.com/openbot-hub/openbot). O código derivado continua sujeito à [Licença PolyForm Noncommercial 1.0.0](LICENSE) e aos avisos obrigatórios. Este projeto se destina a uso pessoal e não comercial.

Required Notice: Copyright 2026 Synthetify Labs spółka z ograniczoną odpowiedzialnością.

Required Notice: For a commercial license, contact licenses@openbot.run.
