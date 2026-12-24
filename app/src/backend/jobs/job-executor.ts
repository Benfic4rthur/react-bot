import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import {
  type AgentProviderId,
  type AgentProviderStatus,
  type AgentReasoningEffort,
  type JobAgentRole,
  type JobChangedFile,
  type JobModelOption,
  type JobProviderAvailability,
  type JobReviewFinding,
  type JobReviewReport,
  type JobRoleAssignments,
  type JobRoleModelConfigs,
  type JobSummary,
  type JobTestResult,
  type JobWorkflowRole,
  jobProviderDisplayName,
} from "@openbot/contracts/ipc";
import type { JobLiveActivity, JobPermission, JobQuotaSpend, JobTurnUsage } from "@openbot/contracts/ipc-jobs";
import { UNLISTED_PENDING_ISSUE } from "@openbot/contracts/job-view";
import type { PhoneAgentQuota } from "@openbot/contracts/phone-link";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import type { JobSessionMap } from "./job-database";
import { git } from "./job-git";
import { deliverPrompt } from "./job-long-prompt";
import { QuotaExhaustedError } from "./job-quota-wait";

const PORTUGUESE_PROGRESS_RULE =
  "Idioma: escreva em português do Brasil todas as mensagens de andamento, comentários intermediários, itens da sua lista de tarefas e a resposta final. Nomes de arquivos, comandos, código e termos técnicos ficam como estão.\n\nLista de tarefas: antes de ler ou editar qualquer arquivo, crie sua lista de tarefas (todo list) com todos os passos desta etapa, cada um curto e concreto, e mantenha a lista atualizada: marque cada tarefa como em andamento ao começar e como concluída ao terminar. Se descobrir um passo novo, acrescente à lista. O TunaBot usa essa lista para mostrar o progresso real ao usuário.";

const ANSWER_RULE =
  "Idioma: escreva em português do Brasil. Vá direto à resposta: não crie lista de tarefas nem mensagens de andamento.";

const CLEANUP_RULE =
  "Janelas e programas: feche tudo o que você abrir para testar (janelas do aplicativo, navegadores, servidores, emuladores e processos em segundo plano) assim que cada teste terminar, e confira antes da resposta final que nada seu ficou aberto. Prefira testar sem mostrar janela quando der o mesmo resultado, e abra uma de cada vez. Encerre só o que você mesmo abriu, pelo número do processo guardado ao abrir: nunca encerre por nome, porque o usuário pode estar usando o mesmo programa. A única exceção é quando o usuário pediu para ver o resultado: aí deixe aberto só o necessário e avise o que ficou aberto.";

const TEST_TIME_RULE =
  "Tempo de teste: a franquia do usuário é para o trabalho, não para ficar testando. Quem testa é um script; você só lê o resultado. Rode os testes num único comando, com uma saída curta que diga se passou ou qual foi o erro, parando no primeiro erro (por exemplo --bail=1 no vitest). Deu erro, já no começo que seja: pare o teste e trate o erro. Enquanto o script roda, espere o comando terminar sem comentar e sem ficar consultando o andamento. Não crie testes demorados nem repita medição para melhorar números que já atendem ao pedido. Só passe dos limites abaixo se o usuário pedir.";

const IMPLEMENT_TEST_RULE =
  'Seu teste é o mínimo: confira por script só se o que você alterou funciona, corrija o que falhar e rode de novo só o que falhou. Não abra o programa, não navegue por ele, não rode a bateria completa e não meça desempenho: isso é do revisor, na etapa seguinte. A exceção é o que só dá para conferir abrindo o programa e sem isso você não consegue seguir. Termine a resposta final com a lista "Para o revisor testar": o que mudou para o usuário, o que você não testou e onde tem mais risco de ter quebrado algo.';

const REVIEW_TEST_RULE =
  'O teste mais completo é seu: quem implementou testou só o mínimo. Comece pela lista "Para o revisor testar", rode a bateria completa do projeto uma vez e confira no programa aberto, por script, o que mudou para o usuário e o que já funcionava perto disso, procurando o que os testes prontos não veem. Achou erro: repita só aquele teste mais uma vez para ter certeza e pare aí; cada teste roda no máximo duas vezes. Teste que abre o programa, inclusive usando ou jogando: até 10 minutos no total. Medição de desempenho só se a mudança afeta o desempenho ou o pedido fala disso, uma vez, em até 5 minutos. Diga no veredicto o que falhou, com os passos para repetir, e o que ficou sem testar. Não corrija você mesmo.';

function testRules(role: JobWorkflowRole): string[] {
  if (role === "implement") return [TEST_TIME_RULE, IMPLEMENT_TEST_RULE];
  if (role === "review") return [TEST_TIME_RULE, REVIEW_TEST_RULE];
  return [TEST_TIME_RULE];
}

export interface JobStageContext {
  protectedWorkspace?: boolean;
  job: JobSummary;
  projectName: string;
  projectPath: string;
  round: number;
  stageRole: JobWorkflowRole;
  providerId: AgentProviderId;
  providerLabel: string;
  roleAssignments: JobRoleAssignments;
  roleModelConfigs: JobRoleModelConfigs;
  model: string | null;
  reasoningEffort: AgentReasoningEffort | null;
  planSummary: string;
  correctionNotes: string[];
  handoffNote?: string | null;
  ignoreLowQuota?: boolean;
  workspaceNote?: string | null;
  originalBrief?: string | null;
  confirmWorkspace?: () => Promise<void>;
  changedFiles: JobChangedFile[];
  testResults: JobTestResult[];
  latestReview: JobReviewReport | null;
  sessionMap: JobSessionMap;
  saveSessionMap: (next: JobSessionMap) => void;
  recordAction: (actor: JobAgentRole, title: string, body: string, metadata?: DynamicRecord) => void;
  reportLiveUsage?: (usage: JobTurnUsage) => void;
  reportLiveActivity?: (activity: Omit<JobLiveActivity, "stage">) => void;
  reportPermissions?: (waiting: JobPermission[]) => void;
  recordTurnUsage?: (usage: JobTurnUsage | null) => (quota: JobQuotaSpend[]) => void;
  signal: AbortSignal;
}

export interface GptPlanStageOutput {
  summary: string;
  planMarkdown: string;
  inspectedFiles: string[];
  targetFiles: string[];
  nothingToDo: boolean;
}

export interface ClaudeImplementStageOutput {
  summary: string;
  changedFiles: Array<{
    filePath: string;
    changeType: "added" | "modified" | "deleted";
    summary: string;
    diffPreview?: string | null;
  }>;
  testResult: {
    command: string;
    status: "passed" | "failed" | "skipped";
    passedCount: number;
    failedCount: number;
    durationMs: number;
    output: string;
  };
}

export interface AntigravityReviewStageOutput {
  verdict: "approved" | "changes_requested";
  summary: string;
  findings: JobReviewFinding[];
  regressionsChecked: string[];
}

export interface GptEvaluateStageOutput {
  decision: "request_corrections" | "ready_for_approval";
  summary: string;
  correctionPrompt: string | null;
  approvalTitle: string;
  approvalSummary: string;
  escalateReviewEffort?: boolean;
  escalationJustification?: string | null;
  implementEffortReason?: string | null;
  implementKeepReason?: string | null;
  pendingIssues?: string[];
}

export interface GitHubPublishStageOutput {
  summary: string;
  strategyUsed: string;
  details: string;
}

export interface GitHubPublishStageContext extends JobStageContext {
  repoFullName: string;
  repoPrivate: boolean | null;
  approvalNote: string | null;
  publishRules: string | null;
}

export interface JobStageExecutor {
  getProviderAvailability(): JobProviderAvailability[];
  hasQuota?(providerId: AgentProviderId, model: string | null): boolean;
  quotaCameBack?(providerId: AgentProviderId, model: string | null): Promise<boolean>;
  readQuotaLeft?(providerId: AgentProviderId, model: string | null): Promise<PhoneAgentQuota | null>;
  runGptPlan(ctx: JobStageContext): Promise<GptPlanStageOutput>;
  runClaudeImplement(ctx: JobStageContext): Promise<ClaudeImplementStageOutput>;
  runAntigravityReview(ctx: JobStageContext): Promise<AntigravityReviewStageOutput>;
  runGptEvaluate(ctx: JobStageContext): Promise<GptEvaluateStageOutput>;
  runGitHubPublish?(ctx: GitHubPublishStageContext): Promise<GitHubPublishStageOutput>;
  runRoleTurn?(ctx: JobStageContext, prompt: string, sessionScope: string): Promise<string>;
  answerQuestion?(ctx: JobStageContext, prompt: string): Promise<string>;
  tellWorker?(jobId: string, text: string): Promise<boolean>;
  answerPermission?(permissionId: string, allow: boolean): Promise<boolean>;
}

export interface LocalSandboxExecutorOptions {
  stepDelayMs?: number;
  simulateReviewFindingOnRound?: number;
  unavailableProviders?: readonly AgentProviderId[];
  extraProviders?: readonly AgentProviderId[];
}

async function scanProjectFiles(projectPath: string, limit = 24): Promise<string[]> {
  const entries = await readdir(projectPath, { withFileTypes: true }).catch(() => []);
  const visible = entries
    .filter((entry) => !entry.name.startsWith(".") && entry.name !== "node_modules" && entry.name !== "dist")
    .sort((a, b) => a.name.localeCompare(b.name));
  const files: string[] = [];
  for (const entry of visible) {
    if (files.length >= limit) break;
    if (entry.isDirectory()) {
      const nested = await readdir(join(projectPath, entry.name), { withFileTypes: true }).catch(() => []);
      for (const child of nested) {
        if (files.length >= limit) break;
        if (!child.name.startsWith(".")) {
          files.push(child.isDirectory() ? `${entry.name}/${child.name}/` : `${entry.name}/${child.name}`);
        }
      }
      if (nested.length === 0) files.push(`${entry.name}/`);
    } else {
      files.push(entry.name);
    }
  }
  return files;
}

async function readPackageSummary(projectPath: string): Promise<{ name?: string; testScript?: string } | null> {
  try {
    const raw = await readFile(join(projectPath, "package.json"), "utf8");
    const parsed = JSON.parse(raw);
    if (!isDynamicRecord(parsed)) return null;
    const scripts = isDynamicRecord(parsed.scripts) ? parsed.scripts : null;
    return {
      name: typeof parsed.name === "string" ? parsed.name : undefined,
      testScript: typeof scripts?.test === "string" ? scripts.test : undefined,
    };
  } catch {
    return null;
  }
}

async function readGitChangedFiles(projectPath: string): Promise<ClaudeImplementStageOutput["changedFiles"]> {
  const [status, edited, stat] = await Promise.all([
    git(projectPath, ["status", "--porcelain", "--no-renames", "-z"]),
    git(projectPath, ["diff", "--name-only", "--no-renames", "-z", "HEAD"]),
    git(projectPath, ["diff", "--stat", "HEAD"]),
  ]);
  if (status.code !== 0) return [];
  const editedPaths = new Set(edited.stdout.split("\0"));
  return status.stdout
    .split("\0")
    .filter((entry) => entry.length >= 4)
    .map((entry) => ({ code: entry.slice(0, 2), filePath: entry.slice(3) }))
    .filter(({ code, filePath }) => code === "??" || edited.code !== 0 || editedPaths.has(filePath))
    .slice(0, 30)
    .map(({ code, filePath }) => ({
      filePath,
      changeType: code.includes("?") || code.includes("A") ? "added" : code.includes("D") ? "deleted" : "modified",
      summary: `Alteração detectada via git (${code.trim()}) em ${filePath}`,
      diffPreview: stat.stdout.trim() || null,
    }));
}

function waitAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) {
    if (signal.aborted) return Promise.reject(new Error("aborted"));
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("aborted"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function providerRoleTag(providerId: AgentProviderId): JobProviderAvailability["role"] {
  if (providerId === "codex") return "gpt";
  if (providerId === "claude") return "claude";
  if (providerId === "antigravity") return "antigravity";
  return "other";
}

export class LocalSandboxStageExecutor implements JobStageExecutor {
  readonly #stepDelayMs: number;
  readonly #simulateReviewFindingOnRound: number | null;
  readonly #unavailable: ReadonlySet<AgentProviderId>;
  readonly #extraProviders: readonly AgentProviderId[];

  constructor(options: LocalSandboxExecutorOptions = {}) {
    this.#stepDelayMs = options.stepDelayMs ?? 1600;
    this.#simulateReviewFindingOnRound = options.simulateReviewFindingOnRound ?? null;
    this.#unavailable = new Set(options.unavailableProviders ?? []);
    this.#extraProviders = options.extraProviders ?? [];
  }

  getProviderAvailability(): JobProviderAvailability[] {
    const ids: AgentProviderId[] = ["codex", "claude", "antigravity"];
    for (const extra of this.#extraProviders) {
      if (!ids.includes(extra)) ids.push(extra);
    }
    return ids.map((providerId) => {
      const available = !this.#unavailable.has(providerId);
      return {
        role: providerRoleTag(providerId),
        providerId,
        label: jobProviderDisplayName(providerId),
        available,
        reason: available ? null : `Provedor ${jobProviderDisplayName(providerId)} indisponível no ambiente atual.`,
        models: [],
      };
    });
  }

  async tellWorker(): Promise<boolean> {
    return true;
  }

  async answerQuestion(ctx: JobStageContext): Promise<string> {
    await waitAbortable(this.#stepDelayMs, ctx.signal);
    return `Simulação: com agentes reais, ${ctx.providerLabel} responderia sua mensagem aqui, sem parar o trabalho.`;
  }

  async runRoleTurn(ctx: JobStageContext, prompt: string): Promise<string> {
    await waitAbortable(this.#stepDelayMs, ctx.signal);
    const files = (await scanProjectFiles(ctx.projectPath)).filter((item) => !item.endsWith("/"));
    const file = files[0] ?? "README.md";
    ctx.recordAction(
      ctx.providerId,
      `${ctx.providerLabel} analisou a pasta (Modo Sandbox Local)`,
      `Arquivos vistos: ${files.slice(0, 6).join(", ") || "nenhum"}`,
      {
        providerId: ctx.providerId,
      },
    );
    const finding = {
      id: ctx.stageRole === "implement" ? "A1" : "B1",
      title: `Validação de entrada ausente em ${file}`,
      severity: "medium",
      category: ctx.stageRole === "implement" ? "segurança" : "qualidade",
      files: [{ path: file, line: 1 }],
      evidence: "Simulação do Modo Sandbox Local.",
      impact: "Entrada inválida pode chegar ao processamento.",
      verification: "Ler o arquivo indicado.",
      recommendation: "Validar a entrada antes de usar.",
    };
    if (prompt.includes('"followUps"')) {
      return `Consolidação simulada.\n\`\`\`json\n${JSON.stringify({
        summary: `Auditoria simulada de ${ctx.projectName}.`,
        coverage: `Arquivos vistos: ${files.length}.`,
        limitations: "Modo Sandbox Local: nenhum agente real analisou o código.",
        testsRun: [],
        findings: [{ ...finding, id: "F1", confidence: "confirmed", foundBy: ["A", "B"], contestNote: null }],
        unresolved: [],
        followUps: [],
      })}\n\`\`\``;
    }
    if (prompt.includes('"verdicts"')) {
      return `Validação simulada.\n\`\`\`json\n${JSON.stringify({ verdicts: [{ id: finding.id === "A1" ? "B1" : "A1", verdict: "confirmed", note: "Simulação." }], newFindings: [] })}\n\`\`\``;
    }
    if (prompt.includes('"findings"')) {
      return `Investigação simulada.\n\`\`\`json\n${JSON.stringify({ findings: [finding], coverage: "Simulação.", testsRun: [], limitations: "Modo Sandbox Local." })}\n\`\`\``;
    }
    if (prompt.includes('"modules"')) {
      return [
        "## Visão geral",
        `Projeto ${ctx.projectName} analisado no Modo Sandbox Local.`,
        "## Estrutura do repositório",
        files
          .slice(0, 12)
          .map((item) => `- ${item}`)
          .join("\n") || "- (pasta vazia)",
        "## Como executar e validar",
        "[Inferência] Sem comandos confirmados no Modo Sandbox Local.",
        "## Limitações desta análise",
        "Nenhum agente real leu o código.",
        "```json",
        JSON.stringify({ modules: files.slice(0, 8) }),
        "```",
      ].join("\n");
    }
    return `${ctx.providerLabel} (Modo Sandbox Local) estudou ${files.length} arquivo(s) de ${ctx.projectName}.\n${files
      .slice(0, 10)
      .map((item) => `- [Confirmado] ${item}`)
      .join("\n")}`;
  }

  async runGptPlan(ctx: JobStageContext): Promise<GptPlanStageOutput> {
    await waitAbortable(this.#stepDelayMs, ctx.signal);
    const files = await scanProjectFiles(ctx.projectPath);
    const pkg = await readPackageSummary(ctx.projectPath);
    const targetFiles = files.filter((item) => !item.endsWith("/")).slice(0, 3);
    const fallbackTargets = targetFiles.length > 0 ? targetFiles : [`src/${basename(ctx.projectPath)}-feature.ts`];
    const reviewerLabel = jobProviderDisplayName(ctx.roleAssignments.review);

    ctx.recordAction(
      ctx.providerId,
      "Leitura da estrutura local do projeto",
      `${ctx.providerLabel} inspecionou ${ctx.projectPath} (${files.length} entradas encontradas${pkg?.name ? `, pacote "${pkg.name}"` : ""}).`,
      { inspectedCount: files.length, packageName: pkg?.name ?? null, providerId: ctx.providerId },
    );

    // Reproduce an idle planning result in the sandbox only for explicit standalone requests.
    if (/^(?:só acompanhar|apenas acompanhar|nada a fazer)[.!]?$/iu.test(ctx.job.taskDescription.trim())) {
      return {
        summary: "Nenhuma alteração solicitada.",
        planMarkdown: "O pedido é apenas de acompanhamento.",
        inspectedFiles: files,
        targetFiles: [],
        nothingToDo: true,
      };
    }

    const planMarkdown = [
      `### Plano de investigação e implementação (${ctx.projectName})`,
      `- **Agente de coordenação e planejamento:** ${ctx.providerLabel}`,
      `- **Objetivo confirmado:** ${ctx.job.taskDescription}`,
      `- **Pasta isolada do projeto:** \`${ctx.projectPath}\``,
      `- **Arquivos-alvo identificados:** ${fallbackTargets.map((item) => `\`${item}\``).join(", ")}`,
      `- **Estratégia:**`,
      `  1. Implementar a alteração solicitada mantendo isolamento total deste projeto.`,
      `  2. Executar validação e testes automatizados (${pkg?.testScript ?? "suíte de verificação do projeto"}).`,
      `  3. Submeter o diff para revisão de regressões com ${reviewerLabel}.`,
    ].join("\n");

    return {
      summary: `Plano de ${ctx.providerLabel} pronto para "${ctx.job.title}" em ${ctx.projectName} com ${fallbackTargets.length} arquivo(s)-alvo.`,
      planMarkdown,
      inspectedFiles: files,
      targetFiles: fallbackTargets,
      nothingToDo: false,
    };
  }

  async runClaudeImplement(ctx: JobStageContext): Promise<ClaudeImplementStageOutput> {
    await waitAbortable(this.#stepDelayMs, ctx.signal);
    const files = await scanProjectFiles(ctx.projectPath);
    const pkg = await readPackageSummary(ctx.projectPath);
    const isCorrection = ctx.round > 1 || ctx.correctionNotes.length > 0;
    const primaryTarget = files.find((item) => !item.endsWith("/")) ?? `src/${ctx.projectName.toLowerCase()}.ts`;
    const evaluatorLabel = jobProviderDisplayName(ctx.roleAssignments.evaluate);

    ctx.recordAction(
      ctx.providerId,
      isCorrection ? `Aplicando correções da rodada ${ctx.round}` : "Executando implementação do plano",
      isCorrection
        ? `${ctx.providerLabel} ajustando os pontos solicitados por ${evaluatorLabel} em ${ctx.projectPath}: ${ctx.correctionNotes.at(-1) ?? "correções da revisão"}.`
        : `${ctx.providerLabel} implementando as mudanças planejadas no projeto ${ctx.projectName} (${ctx.projectPath}).`,
      { round: ctx.round, target: primaryTarget, providerId: ctx.providerId },
    );

    await ctx.confirmWorkspace?.();
    const gitFiles = await readGitChangedFiles(ctx.projectPath);
    const changedFiles =
      gitFiles.length > 0
        ? gitFiles
        : [
            {
              filePath: primaryTarget,
              changeType: "modified" as const,
              summary: isCorrection
                ? `Correção da rodada ${ctx.round} aplicada por ${ctx.providerLabel} para "${ctx.job.title}".`
                : `Implementação principal aplicada por ${ctx.providerLabel} para "${ctx.job.title}".`,
              diffPreview: [
                `--- a/${primaryTarget}`,
                `+++ b/${primaryTarget}`,
                `@@ -1,3 +1,5 @@`,
                `+// Trabalho ${ctx.job.id} (${ctx.projectName}) - rodada ${ctx.round} (${ctx.providerLabel})`,
                `+export const jobImplementationReady = true;`,
              ].join("\n"),
            },
            {
              filePath: `${primaryTarget.replace(/\.[^.]+$/u, "")}.test.ts`,
              changeType: "added" as const,
              summary: `Cobertura de testes gerada por ${ctx.providerLabel} (rodada ${ctx.round}).`,
              diffPreview: `+test("${ctx.projectName}: ${ctx.job.title}", () => { expect(true).toBe(true); });`,
            },
          ];

    const testCommand = pkg?.testScript ? "npm test" : `verify --project ${ctx.projectName}`;
    ctx.recordAction(
      ctx.providerId,
      "Executando suíte de testes",
      `${ctx.providerLabel} executando "${testCommand}" em ${ctx.projectPath}`,
      { command: testCommand, round: ctx.round, providerId: ctx.providerId },
    );

    return {
      summary: isCorrection
        ? `Correções da rodada ${ctx.round} concluídas por ${ctx.providerLabel} em ${ctx.projectName} com testes aprovados.`
        : `Simulação concluída com ${changedFiles.length} ${changedFiles.length === 1 ? "arquivo" : "arquivos"} e testes simulados aprovados.`,
      changedFiles,
      testResult: {
        command: testCommand,
        status: "passed",
        passedCount: 6 + ctx.round,
        failedCount: 0,
        durationMs: 420 + ctx.round * 35,
        output: `PASS ${ctx.projectName} (${ctx.providerLabel}, rodada ${ctx.round}): ${6 + ctx.round} testes aprovados, 0 falhas.`,
      },
    };
  }

  async runAntigravityReview(ctx: JobStageContext): Promise<AntigravityReviewStageOutput> {
    await waitAbortable(this.#stepDelayMs, ctx.signal);
    const triggerFinding =
      this.#simulateReviewFindingOnRound !== null && ctx.round === this.#simulateReviewFindingOnRound;
    const latestFile = ctx.changedFiles.at(-1)?.filePath ?? "src/index.ts";

    ctx.recordAction(
      ctx.providerId,
      `Auditoria de código e regressões (rodada ${ctx.round})`,
      `${ctx.providerLabel} analisando ${ctx.changedFiles.length} arquivo(s) alterado(s) e ${ctx.testResults.length} execução(ões) de teste em ${ctx.projectName}.`,
      { round: ctx.round, reviewedFiles: ctx.changedFiles.length, providerId: ctx.providerId },
    );

    if (triggerFinding) {
      return {
        verdict: "changes_requested",
        summary: `${ctx.providerLabel} encontrou 1 possível regressão na rodada ${ctx.round} em ${latestFile}. Correção recomendada antes da aprovação.`,
        findings: [
          {
            id: `finding_r${ctx.round}_1`,
            severity: "blocking",
            filePath: latestFile,
            title: "Validar caso de borda e regressão de estado",
            description: `A mudança em ${latestFile} precisa cobrir entrada vazia e preservar o comportamento anterior do projeto ${ctx.projectName}.`,
          },
        ],
        regressionsChecked: [
          "Isolamento de estado por pasta de projeto",
          "Tratamento de casos de borda na rotina alterada",
          "Consistência dos resultados de teste",
        ],
      };
    }

    return {
      verdict: "approved",
      summary: `Revisão da rodada ${ctx.round} por ${ctx.providerLabel} aprovada sem regressões bloqueantes em ${ctx.projectName}.`,
      findings: [],
      regressionsChecked: [
        "Isolamento de arquivos e escopo da pasta do projeto",
        "Compatibilidade retroativa dos fluxos existentes",
        "Verificação de resultados dos testes automatizados",
      ],
    };
  }

  async runGptEvaluate(ctx: JobStageContext): Promise<GptEvaluateStageOutput> {
    await waitAbortable(this.#stepDelayMs, ctx.signal);
    const review = ctx.latestReview;
    const reviewerLabel = jobProviderDisplayName(ctx.roleAssignments.review);
    const implementerLabel = jobProviderDisplayName(ctx.roleAssignments.implement);
    const hasBlocking =
      review !== null &&
      (review.verdict === "changes_requested" || review.findings.some((finding) => finding.severity === "blocking"));

    if (hasBlocking && ctx.round < ctx.job.maxRevisionRounds) {
      const reasons = review.findings.map((finding) => `- ${finding.title}: ${finding.description}`).join("\n");
      const hasCriticalOrBlocking = review.findings.some((finding) => finding.severity === "blocking");
      return {
        decision: "request_corrections",
        summary: `${ctx.providerLabel} avaliou os apontamentos de ${reviewerLabel} (rodada ${ctx.round}) e solicitou correções para ${implementerLabel}.`,
        correctionPrompt: `Corrigir os achados da revisão de ${reviewerLabel} (rodada ${ctx.round}):\n${reasons}`,
        approvalTitle: "",
        approvalSummary: "",
        escalateReviewEffort: hasCriticalOrBlocking,
        escalationJustification: hasCriticalOrBlocking
          ? `Achado bloqueante identificado na rodada ${ctx.round} exigindo auditoria mais rigorosa na próxima rodada.`
          : `Apontamentos não bloqueantes na rodada ${ctx.round}; esforço atual mantido.`,
        implementEffortReason: hasCriticalOrBlocking ? `Achado bloqueante na rodada ${ctx.round}.` : null,
      };
    }

    return {
      decision: "ready_for_approval",
      pendingIssues: hasBlocking ? review.findings.map((finding) => `${finding.title}: ${finding.description}`) : [],
      summary: `Avaliação final concluída por ${ctx.providerLabel}: implementação (${implementerLabel}), testes e revisão (${reviewerLabel}) estão consistentes para "${ctx.job.title}".`,
      correctionPrompt: null,
      approvalTitle: `Aprovar entrega: ${ctx.job.title}`,
      approvalSummary: [
        `Projeto: ${ctx.projectName} (${ctx.projectPath})`,
        `Agentes usados: Planejamento=${jobProviderDisplayName(ctx.roleAssignments.plan)} · Implementação=${implementerLabel} · Revisão=${reviewerLabel} · Avaliação=${ctx.providerLabel}`,
        `Rodadas executadas: ${ctx.round}`,
        `Arquivos alterados: ${ctx.changedFiles.length}`,
        `Último teste: ${ctx.testResults.at(-1)?.status ?? "passed"} (${ctx.testResults.at(-1)?.passedCount ?? 0} aprovados)`,
        `Revisão (${reviewerLabel}): ${review?.verdict === "approved" ? "Aprovada sem regressões" : "Avaliada com ressalvas"}`,
      ].join("\n"),
    };
  }

  async runGitHubPublish(ctx: GitHubPublishStageContext): Promise<GitHubPublishStageOutput> {
    await waitAbortable(this.#stepDelayMs, ctx.signal);
    const visibility = ctx.repoPrivate === true ? "privado" : ctx.repoPrivate === false ? "público" : "GitHub";
    ctx.recordAction(
      ctx.providerId,
      `Simulando estratégia segura de envio para ${ctx.repoFullName}`,
      `Modo Sandbox Local: nenhum git push real foi executado. Em modo OpenBot real, ${ctx.providerLabel} inspecionaria git status, branch e remoto para escolher a forma mais segura de publicar em ${ctx.repoFullName} (${visibility}).`,
      { repoFullName: ctx.repoFullName, repoPrivate: ctx.repoPrivate, sandbox: true },
    );
    return {
      strategyUsed: "Simulação Sandbox (sem push real)",
      summary: `Publicação simulada para ${ctx.repoFullName} (${visibility}) em modo Sandbox Local.`,
      details: [
        `Repositório alvo: https://github.com/${ctx.repoFullName} (${visibility})`,
        `Agente responsável: ${ctx.providerLabel}`,
        `Estratégia simulada: verificar branch atual e histórico, criar commit limpo e enviar sem --force (ou abrir branch dedicada se houver proteção/divergência).`,
        ctx.approvalNote ? `Observação do usuário: ${ctx.approvalNote}` : null,
      ]
        .filter(Boolean)
        .join("\n"),
    };
  }
}

export interface OpenBotLiveBridge {
  getProviderStatuses(): AgentProviderStatus[];
  hasQuota?(providerId: AgentProviderId, model: string | null): boolean;
  quotaCameBack?(providerId: AgentProviderId, model: string | null): Promise<boolean>;
  readQuotaLeft?(providerId: AgentProviderId, model: string | null): Promise<PhoneAgentQuota | null>;
  getAvailableModels?(): JobModelOption[];
  tellWorker?(jobId: string, text: string): Promise<boolean>;
  answerPermission?(permissionId: string, allow: boolean): Promise<boolean>;
  runIsolatedProviderTurn(input: {
    jobId: string;
    role: JobWorkflowRole;
    providerId: AgentProviderId;
    model?: string | null;
    reasoningEffort?: AgentReasoningEffort | null;
    projectName: string;
    projectPath: string;
    protectedWorkspace?: boolean;
    existingAgentId?: string;
    disposable?: boolean;
    ignoreLowQuota?: boolean;
    prompt: string;
    signal: AbortSignal;
    onUsage?: (usage: JobTurnUsage) => void;
    onActivity?: (activity: Omit<JobLiveActivity, "stage">) => void;
    onQuotaNotice?: (notice: JobQuotaNotice) => void;
    onPermissions?: (waiting: JobPermission[]) => void;
  }): Promise<OpenBotTurnResult>;
}

export interface JobQuotaNotice {
  stopping: boolean;
  left: number;
  week: boolean;
  delivered: boolean;
}

export interface OpenBotTurnResult {
  agentId: string;
  replyText: string;
  usage?: JobTurnUsage | null;
  quota?: Promise<JobQuotaSpend[] | null>;
}

function recordQuotaNotice(ctx: JobStageContext, { stopping, left, week, delivered }: JobQuotaNotice): void {
  const amount = `${left < 1 ? "menos de 1%" : `${Math.floor(left)}%`} da franquia ${week ? "da semana" : "de 5 horas"}`;
  if (!delivered && !stopping) return;
  ctx.recordAction(
    ctx.providerId,
    stopping
      ? `Franquia quase no fim: ${ctx.providerLabel} está salvando o trabalho para pausar`
      : `Franquia baixa: ${ctx.providerLabel} vai escolher tarefas que caibam no que resta`,
    stopping
      ? `Resta ${amount}. Ele termina o que está aberto, grava onde parou e o trabalho pausa para não perder nada.`
      : `Resta ${amount}. Ele não começa nada grande que possa ficar pela metade.`,
    { quotaNotice: true },
  );
}

export class OpenBotLiveStageExecutor implements JobStageExecutor {
  readonly #bridge: OpenBotLiveBridge;

  constructor(bridge: OpenBotLiveBridge) {
    this.#bridge = bridge;
  }

  hasQuota(providerId: AgentProviderId, model: string | null): boolean {
    return this.#bridge.hasQuota?.(providerId, model) ?? true;
  }

  async quotaCameBack(providerId: AgentProviderId, model: string | null): Promise<boolean> {
    return (await this.#bridge.quotaCameBack?.(providerId, model)) ?? false;
  }

  async readQuotaLeft(providerId: AgentProviderId, model: string | null): Promise<PhoneAgentQuota | null> {
    return (await this.#bridge.readQuotaLeft?.(providerId, model)) ?? null;
  }

  getProviderAvailability(): JobProviderAvailability[] {
    const statuses = this.#bridge.getProviderStatuses();
    const allModels = this.#bridge.getAvailableModels?.() ?? [];
    const orderedIds: AgentProviderId[] = ["codex", "claude", "antigravity"];
    for (const status of statuses) {
      if (!orderedIds.includes(status.id)) orderedIds.push(status.id);
    }

    return orderedIds.map((providerId) => {
      const found = statuses.find((entry) => entry.id === providerId);
      const label = found?.displayName || jobProviderDisplayName(providerId);
      const role = providerRoleTag(providerId);
      const models = allModels.filter((model) => model.provider === providerId);
      if (!found) {
        return { role, providerId, label, available: false, reason: "Provedor não detectado no OpenBot.", models };
      }
      if (found.off) {
        return { role, providerId, label, available: false, reason: "Provedor desativado nas configurações.", models };
      }
      if (found.state === "available") {
        return { role, providerId, label, available: true, reason: null, models };
      }
      return {
        role,
        providerId,
        label,
        available: false,
        reason: found.message ?? `Estado atual: ${found.state}`,
        models,
      };
    });
  }

  runRoleTurn(ctx: JobStageContext, prompt: string, sessionScope: string): Promise<string> {
    return this.#invoke(ctx, prompt, sessionScope);
  }

  async tellWorker(jobId: string, text: string): Promise<boolean> {
    return (await this.#bridge.tellWorker?.(jobId, text)) ?? false;
  }

  async answerPermission(permissionId: string, allow: boolean): Promise<boolean> {
    return (await this.#bridge.answerPermission?.(permissionId, allow)) ?? false;
  }

  answerQuestion(ctx: JobStageContext, prompt: string): Promise<string> {
    return this.#invoke(ctx, prompt, "", true);
  }

  async #invoke(ctx: JobStageContext, basePrompt: string, sessionScope = "", isAnswer = false): Promise<string> {
    const mapKey = `${ctx.protectedWorkspace ? ctx.projectPath + ":" : ""}${sessionScope ? `${sessionScope}:` : ""}${ctx.stageRole}:${ctx.providerId}`;
    const prompt = [
      ctx.handoffNote ?? "",
      ctx.workspaceNote ?? "",
      basePrompt,
      ...(isAnswer ? [ANSWER_RULE] : [CLEANUP_RULE, ...testRules(ctx.stageRole), PORTUGUESE_PROGRESS_RULE]),
    ]
      .filter(Boolean)
      .join("\n\n");
    const delivered = await deliverPrompt(ctx.projectPath, prompt, ctx.job.taskDescription, ctx.originalBrief ?? null);
    const result = await this.#bridge
      .runIsolatedProviderTurn({
        jobId: ctx.job.id,
        role: ctx.stageRole,
        providerId: ctx.providerId,
        model: ctx.model,
        reasoningEffort: ctx.reasoningEffort,
        projectName: ctx.projectName,
        projectPath: ctx.projectPath,
        protectedWorkspace: ctx.protectedWorkspace ?? false,
        existingAgentId: ctx.sessionMap[mapKey],
        disposable: isAnswer,
        ignoreLowQuota: ctx.ignoreLowQuota ?? false,
        prompt: delivered.prompt,
        signal: ctx.signal,
        onUsage: (usage) => ctx.reportLiveUsage?.(usage),
        onActivity: (activity) => ctx.reportLiveActivity?.(activity),
        onQuotaNotice: (notice) => recordQuotaNotice(ctx, notice),
        onPermissions: (waiting) => ctx.reportPermissions?.(waiting),
      })
      .catch((error: unknown) => {
        if (!isAnswer && error instanceof QuotaExhaustedError && error.agentId)
          ctx.saveSessionMap({ ...ctx.sessionMap, [mapKey]: error.agentId });
        throw error;
      })
      .finally(delivered.remove);
    const applyQuota = ctx.recordTurnUsage?.(result.usage ?? null);
    void result.quota
      ?.then((quota) => {
        if (applyQuota && quota && quota.length > 0) applyQuota(quota);
      })
      .catch(() => undefined);
    if (!isAnswer && result.agentId && result.agentId !== ctx.sessionMap[mapKey]) {
      ctx.saveSessionMap({ ...ctx.sessionMap, [mapKey]: result.agentId });
    }
    return result.replyText;
  }

  async runGptPlan(ctx: JobStageContext): Promise<GptPlanStageOutput> {
    const files = await scanProjectFiles(ctx.projectPath);
    ctx.recordAction(
      ctx.providerId,
      `Enviando coordenação e planejamento para ${ctx.providerLabel}`,
      `Pasta vinculada exclusivamente a este trabalho: ${ctx.projectPath}`,
      { providerId: ctx.providerId },
    );
    const repoHint = ctx.job.githubRepoFullName
      ? `Repositório GitHub vinculado: https://github.com/${ctx.job.githubRepoFullName} (${ctx.job.githubRepoPrivate ? "privado" : "público"}). NÃO execute git push nesta etapa — a publicação só acontece após a aprovação final do usuário.`
      : "";
    const reply = await this.#invoke(
      ctx,
      [
        `Você está atuando no papel de Coordenação e Planejamento (${ctx.providerLabel}) do trabalho ${ctx.job.id} no projeto "${ctx.projectName}".`,
        `Pasta local autorizada: ${ctx.projectPath}`,
        repoHint,
        `Tarefa confirmada pelo usuário: ${ctx.job.taskDescription}`,
        `Investigue apenas a pasta acima (sem alterar arquivos ainda). Converse com o usuário em português para alinhar o que precisa ser feito: se houver dúvida, ambiguidade ou mais de um caminho, faça perguntas objetivas e sugira opções. Quando o escopo estiver claro, apresente um plano objetivo de implementação e testes. A execução ficará pausada aguardando o usuário responder para ajustar o plano ou clicar em "Aprovar plano e enviar para implementação".`,
        `A linha "${NOTHING_TO_DO_MARKER}" encerra a tarefa sem implementar nada: nunca a escreva quando o pedido exigir mudança em arquivos, mesmo que você ainda não tenha alterado nada. Só se o pedido for apenas uma pergunta, análise, explicação, checagem, acompanhamento ou cadastro para manutenção futura, comece a sua mensagem final com a linha exata "${NOTHING_TO_DO_MARKER}" e, na linha seguinte, responda diretamente ao usuário em português com os resultados (ou uma pergunta se faltar contexto). Não implemente, não sugira que já alterou arquivos e não proponha plano nem peça aprovação para ajustes extras que o usuário não pediu (se notar algo desatualizado, apenas mencione como observação).`,
        PREVIEW_HINT,
      ]
        .filter(Boolean)
        .join("\n"),
    );
    const parsed = parseNothingToDoReply(reply);
    const nothingToDo = parsed.nothingToDo && !asksToApprovePlan(parsed.body);
    const planMarkdown = parsed.body;
    return {
      summary: firstLine(planMarkdown, `Plano gerado por ${ctx.providerLabel} para ${ctx.projectName}.`),
      planMarkdown,
      inspectedFiles: files,
      targetFiles: files.filter((item) => !item.endsWith("/")).slice(0, 5),
      nothingToDo,
    };
  }

  async runClaudeImplement(ctx: JobStageContext): Promise<ClaudeImplementStageOutput> {
    ctx.recordAction(
      ctx.providerId,
      ctx.round <= 1
        ? `Delegando implementação e testes para ${ctx.providerLabel} (rodada ${ctx.round} de ${ctx.job.maxRevisionRounds}: primeira implementação do plano aprovado)`
        : `Delegando correções para ${ctx.providerLabel} (rodada ${ctx.round} de ${ctx.job.maxRevisionRounds}: corrigir o que a revisão apontou e testar de novo)`,
      `Executando na pasta ${ctx.projectPath}`,
      { providerId: ctx.providerId, round: ctx.round },
    );
    const correctionBlock =
      ctx.correctionNotes.length > 0
        ? `\nCorreções obrigatórias solicitadas na avaliação da revisão:\n${ctx.correctionNotes.join("\n")}`
        : "";
    const repoHint = ctx.job.githubRepoFullName
      ? `Repositório GitHub vinculado: https://github.com/${ctx.job.githubRepoFullName}. NÃO execute git push ainda — aguarde a aprovação final do usuário.`
      : "";
    const reply = await this.#invoke(
      ctx,
      [
        `Você está atuando no papel de Implementação e Testes (${ctx.providerLabel}) para o trabalho ${ctx.job.id} no projeto "${ctx.projectName}".`,
        `Pasta local: ${ctx.projectPath}`,
        repoHint,
        `Tarefa: ${ctx.job.taskDescription}`,
        `Plano aprovado:\n${ctx.planSummary}`,
        correctionBlock,
        `Implemente as mudanças na pasta do projeto, confira por script o que mudou e resuma arquivos alterados e resultados dos testes. Sempre que concluir um módulo, bloco importante ou bateria de testes, envie uma atualização curta em português informando o que já foi feito e qual o próximo passo. Na resposta final, comece com uma frase curta explicando o que fez e o resultado.`,
        PREVIEW_HINT,
      ]
        .filter(Boolean)
        .join("\n"),
    );
    await ctx.confirmWorkspace?.();
    const gitFiles = await readGitChangedFiles(ctx.projectPath);
    const failedHint = /\b(fail|failed|falhou|erro nos testes)\b/iu.test(reply);
    return {
      summary: reply.trim() || `Implementação e testes concluídos por ${ctx.providerLabel} (rodada ${ctx.round}).`,
      changedFiles:
        gitFiles.length > 0
          ? gitFiles
          : [
              {
                filePath: ctx.projectName,
                changeType: "modified",
                summary: `Alterações relatadas por ${ctx.providerLabel} no resumo da etapa.`,
                diffPreview: null,
              },
            ],
      testResult: {
        command: `${ctx.providerId}-test-execution`,
        status: failedHint ? "failed" : "passed",
        passedCount: failedHint ? 0 : 1,
        failedCount: failedHint ? 1 : 0,
        durationMs: 0,
        output: reply,
      },
    };
  }

  async runAntigravityReview(ctx: JobStageContext): Promise<AntigravityReviewStageOutput> {
    ctx.recordAction(
      ctx.providerId,
      `Enviando código para revisão e busca de regressões com ${ctx.providerLabel} (rodada ${ctx.round})`,
      `Verificando regressões em ${ctx.projectPath}`,
      { providerId: ctx.providerId, round: ctx.round },
    );
    const changedSummary = ctx.changedFiles.map((file) => `- ${file.changeType}: ${file.filePath}`).join("\n");
    const implementation = ctx.testResults.at(-1)?.output?.trim().slice(-6_000);
    const reply = await this.#invoke(
      ctx,
      [
        `Você está atuando no papel de Revisão e Busca de Regressões (${ctx.providerLabel}) do trabalho ${ctx.job.id} no projeto "${ctx.projectName}".`,
        `Pasta local: ${ctx.projectPath}`,
        `Tarefa: ${ctx.job.taskDescription}`,
        `Arquivos alterados:\n${changedSummary || "(verificar git diff na pasta)"}`,
        implementation ? `Resposta de quem implementou:\n${implementation}` : "",
        `Revise o código e procure regressões. Envie breves atualizações de progresso em português conforme concluir cada parte relevante da revisão. Responda claramente com "Veredicto: Aprovado" ou "Veredicto: Correções necessárias" seguido dos achados.`,
      ].join("\n"),
    );
    const needsChanges = /VEREDICTO:\s*CORRE[ÇC][ÕO]ES[\s_]+NECESS[ÁA]RIAS|CHANGES_REQUESTED/iu.test(reply);
    const cleanReply = normalizeProtocolMarkers(reply);
    return {
      verdict: needsChanges ? "changes_requested" : "approved",
      summary: cleanReply,
      findings: needsChanges
        ? [
            {
              id: `rev_finding_r${ctx.round}`,
              severity: "blocking",
              filePath: ctx.changedFiles[0]?.filePath ?? null,
              title: `Achado reportado pela revisão de ${ctx.providerLabel}`,
              description: cleanReply,
            },
          ]
        : [],
      regressionsChecked: [`Revisão de diff por ${ctx.providerLabel}`, "Análise de regressões na pasta do projeto"],
    };
  }

  async runGptEvaluate(ctx: JobStageContext): Promise<GptEvaluateStageOutput> {
    const reviewerLabel = jobProviderDisplayName(ctx.roleAssignments.review);
    const implementerLabel = jobProviderDisplayName(ctx.roleAssignments.implement);
    ctx.recordAction(
      ctx.providerId,
      `${ctx.providerLabel} avaliando a revisão de ${reviewerLabel} (rodada ${ctx.round})`,
      `Decidindo entre solicitar correções para ${implementerLabel} ou encaminhar para sua aprovação final.`,
      { providerId: ctx.providerId, round: ctx.round },
    );
    const escalationPromptLines =
      ctx.round < ctx.job.maxRevisionRounds
        ? [
            `Se solicitar correções, avalie de forma contextual (sem depender apenas de número de arquivos, linhas ou achados) se a próxima auditoria de ${reviewerLabel} deve aumentar o nível de esforço em 1 grau.`,
            `Considere: gravidade, impacto funcional, risco de regressão, segurança, complexidade das correções, abrangência arquitetural e reincidência de problemas anteriores.`,
            `Para problemas triviais, mantenha o esforço atual e escreva "Escalonamento da revisão: Manter".`,
            `Para problemas críticos, moderados recorrentes ou correções de risco relevante, escreva "Escalonamento da revisão: Aumentar".`,
            `Em seguida, escreva "Justificativa do escalonamento: <resumo objetivo e contextual>".`,
            `Decida em separado o esforço de ${implementerLabel} para fazer estas correções. O esforço usado nesta rodada foi ${ctx.roleModelConfigs.implement.reasoningEffort ?? "o padrão"}. O nível que o usuário escolheu costuma bastar e subir é exceção, então o normal é "Escalonamento da implementação: Manter". Escreva "Escalonamento da implementação: Aumentar" só se você concluir, pelo resultado desta rodada, que faltou esforço: ele tentou resolver o problema e falhou, ou errou em raciocínio difícil que as correções vão exigir de novo. Quantidade ou gravidade dos achados, sozinhas, não são motivo.`,
            `Se escrever Aumentar, escreva também "Justificativa da implementação: <o motivo concreto>". Sem o motivo, o esforço não sobe. O aumento vale só para a próxima rodada. Se escrever Manter, use a mesma linha "Justificativa da implementação:" para dizer em uma frase simples por que não precisa subir.`,
          ]
        : [
            `Esta é a última rodada automática: não haverá outra correção depois da sua resposta. Confira cada ponto que a revisão levantou e inicie com "Decisão: Pronto para aprovação", mesmo que tenha sobrado problema.`,
            `Na linha seguinte escreva "Pendências: Nenhuma" se nada ficou sem solução, ou "Pendências: Sim". Se for Sim, liste logo abaixo só o que ficou sem solução, um item por linha começando com "- ", em português simples: o problema, o que o usuário vai notar e se é grave ou leve. Não diga que está tudo certo se houver pendência.`,
          ];
    const reply = await this.#invoke(
      ctx,
      [
        `Você está atuando no papel de Avaliação da Revisão (${ctx.providerLabel}) na rodada ${ctx.round}/${ctx.job.maxRevisionRounds}.`,
        `Tarefa: ${ctx.job.taskDescription}`,
        `Revisão feita por ${reviewerLabel} (${ctx.latestReview?.verdict ?? "unknown"}):\n${ctx.latestReview?.summary ?? ""}`,
        `Se houver correções necessárias e ainda restarem rodadas, inicie sua resposta com "Decisão: Solicitar correções" e liste as correções para ${implementerLabel}.`,
        ...escalationPromptLines,
        `Caso contrário, inicie com "Decisão: Pronto para aprovação" e escreva o resumo final em português para aprovação do usuário.`,
      ].join("\n"),
    );
    const wantsCorrection =
      ctx.round < ctx.job.maxRevisionRounds &&
      (/DECIS[ÃA]O:\s*SOLICITAR[\s_]+CORRE[ÇC][ÕO]ES/iu.test(reply) ||
        ctx.latestReview?.verdict === "changes_requested");
    const escalationDecision = parseReviewEscalationDecision(reply);
    const cleanReply = normalizeProtocolMarkers(reply);
    if (wantsCorrection) {
      return {
        decision: "request_corrections",
        summary:
          cleanReply.trim() || `${ctx.providerLabel} solicitou correções com base na revisão de ${reviewerLabel}.`,
        correctionPrompt: cleanReply,
        approvalTitle: "",
        approvalSummary: "",
        escalateReviewEffort: escalationDecision.escalateReviewEffort,
        escalationJustification: escalationDecision.justification,
        implementEffortReason: parseImplementEffortReason(reply),
        implementKeepReason: parseImplementKeepReason(reply),
      };
    }
    return {
      decision: "ready_for_approval",
      pendingIssues: parsePendingIssues(reply, ctx.latestReview?.verdict === "changes_requested"),
      summary:
        cleanReply.trim() || `${ctx.providerLabel} aprovou a revisão e preparou a entrega para sua aprovação final.`,
      correctionPrompt: null,
      approvalTitle: `Aprovar entrega: ${ctx.job.title}`,
      approvalSummary: cleanReply,
    };
  }

  async runGitHubPublish(ctx: GitHubPublishStageContext): Promise<GitHubPublishStageOutput> {
    const visibility = ctx.repoPrivate === true ? "privado" : ctx.repoPrivate === false ? "público" : "GitHub";
    ctx.recordAction(
      ctx.providerId,
      `${ctx.providerLabel} iniciando publicação no GitHub (${ctx.repoFullName})`,
      `Analisando o estado do Git em ${ctx.projectPath} para escolher a estratégia mais segura de envio para https://github.com/${ctx.repoFullName} (${visibility}).`,
      { repoFullName: ctx.repoFullName, repoPrivate: ctx.repoPrivate, providerId: ctx.providerId },
    );
    const reply = await this.#invoke(
      ctx,
      [
        `O usuário aprovou o resultado final do trabalho "${ctx.job.title}" e autorizou você (${ctx.providerLabel}) a publicar as atualizações no GitHub.`,
        `Pasta local do projeto: ${ctx.projectPath}`,
        `Repositório GitHub alvo: https://github.com/${ctx.repoFullName}.git (${visibility})`,
        ctx.approvalNote ? `Observação do usuário na aprovação: ${ctx.approvalNote}` : "",
        ctx.publishRules ? `Regra obrigatória deste envio: ${ctx.publishRules}` : "",
        `Você tem liberdade para escolher a melhor e mais segura forma de subir as alterações sem quebrar nada no repositório:`,
        `1. Inspecione git status, git branch, git remote -v e o histórico recente.`,
        `2. Se a pasta ainda não tiver remote origin configurado para https://github.com/${ctx.repoFullName}.git, configure-o com segurança.`,
        `3. Escolha a melhor estratégia para este repositório: commit limpo direto na branch atual se estiver limpa e segura, ou criar uma branch dedicada (e abrir Pull Request se fizer sentido) caso haja proteção de branch, divergência ou risco de conflito.`,
        `4. Nunca use comandos destrutivos (proibido git push --force, git reset --hard ou apagar histórico) e nunca inclua segredos, tokens ou arquivos temporários no commit. O único autor é o usuário: não coloque coautor ("Co-authored-by") nem menção a agente ou IA na mensagem do commit ou no Pull Request.`,
        `5. Se o projeto for um site ou aplicativo web estático compatível com GitHub Pages e o repositório permitir, configure e publique também no GitHub Pages (sem impedir ou falhar o push caso não seja aplicável) e informe o link final do site.`,
        `6. Ao concluir, informe objetivamente qual estratégia escolheu, a branch, o hash do commit (e link do PR ou GitHub Pages se criou) e o resultado do push.`,
      ]
        .filter(Boolean)
        .join("\n"),
    );
    return {
      strategyUsed: "Autônoma do agente",
      summary: firstLine(reply, `${ctx.providerLabel} publicou as alterações em ${ctx.repoFullName}.`),
      details: reply,
    };
  }
}

function firstLine(text: string, fallback: string): string {
  const line = text
    .split(/\r?\n/u)
    .map((part) => part.trim())
    .find((part) => part.length > 0);
  return line ? line.slice(0, 220) : fallback;
}

export const NOTHING_TO_DO_MARKER = "NADA A FAZER";
const PREVIEW_HINT =
  "Se o usuário pedir para ver o resultado (por exemplo um site ou uma tela web), inicie o servidor local do projeto em segundo plano, deixe-o rodando e escreva na resposta o endereço completo, como http://localhost:5173. O TunaBot abre esse endereço numa prévia ao lado da conversa.";

const STANDALONE_NOTHING_TO_DO_LINE = /^[\s*`'"_#-]*NADA A FAZER[\s*`'"_.:!-]*$/iu;
const INLINE_NOTHING_TO_DO_PREFIX = /^[\s*`'"_]*NADA A FAZER[\s*`'"_]*[:—–-]\s*(.+)$/iu;

export function asksToApprovePlan(reply: string): boolean {
  return /\bplano\b/iu.test(reply) && /\baprov/iu.test(reply);
}

export function parseNothingToDoReply(reply: string): { nothingToDo: boolean; body: string } {
  const lines = reply.split(/\r?\n/u);
  let inFence = false;
  let firstNonEmptyIndex = -1;
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index] ?? "";
    const trimmed = raw.trim();
    if (trimmed.startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (trimmed.length > 0 && firstNonEmptyIndex === -1) firstNonEmptyIndex = index;
    if (STANDALONE_NOTHING_TO_DO_LINE.test(trimmed)) {
      const after = lines
        .slice(index + 1)
        .join("\n")
        .trim();
      const before = lines.slice(0, index).join("\n").trim();
      return {
        nothingToDo: true,
        body: after || before || "Nenhuma alteração solicitada.",
      };
    }
    if (index === firstNonEmptyIndex) {
      const inline = INLINE_NOTHING_TO_DO_PREFIX.exec(trimmed);
      if (inline?.[1]) {
        const rest = lines
          .slice(index + 1)
          .join("\n")
          .trim();
        return {
          nothingToDo: true,
          body: rest ? `${inline[1].trim()}\n${rest}` : inline[1].trim(),
        };
      }
    }
  }
  return { nothingToDo: false, body: reply };
}

export function startsWithNothingToDoMarker(reply: string): boolean {
  return parseNothingToDoReply(reply).nothingToDo;
}

const PROTOCOL_MARKER_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /^[\s*`'"_#-]*DECIS[ÃA]O:\s*PRONTO[\s_]+PARA[\s_]+APROVA[ÇC][ÃA]O[\s*`'"_.:!-]*$/iu,
    "**Decisão:** Pronto para aprovação",
  ],
  [/^[\s*`'"_#-]*DECIS[ÃA]O:\s*SOLICITAR[\s_]+CORRE[ÇC][ÕO]ES[\s*`'"_.:!-]*$/iu, "**Decisão:** Solicitar correções"],
  [
    /^[\s*`'"_#-]*VEREDICTO:\s*CORRE[ÇC][ÕO]ES[\s_]+NECESS[ÁA]RIAS[\s*`'"_.:!-]*$/iu,
    "**Veredicto:** Correções necessárias",
  ],
  [/^[\s*`'"_#-]*VEREDICTO:\s*APROVADO[\s*`'"_.:!-]*$/iu, "**Veredicto:** Aprovado"],
  [
    /^[\s*`'"_#-]*ESCALONAMENTO(?:\s+DA\s+REVIS[ÃA]O)?:\s*AUMENTAR[\s*`'"_.:!-]*$/iu,
    "**Escalonamento da revisão:** Aumentar esforço",
  ],
  [
    /^[\s*`'"_#-]*ESCALONAMENTO(?:\s+DA\s+REVIS[ÃA]O)?:\s*MANTER[\s*`'"_.:!-]*$/iu,
    "**Escalonamento da revisão:** Manter esforço",
  ],
  [
    /^[\s*`'"_#-]*ESCALONAMENTO\s+DA\s+IMPLEMENTA[ÇC][ÃA]O:\s*AUMENTAR[\s*`'"_.:!-]*$/iu,
    "**Escalonamento da implementação:** Aumentar esforço",
  ],
  [
    /^[\s*`'"_#-]*ESCALONAMENTO\s+DA\s+IMPLEMENTA[ÇC][ÃA]O:\s*MANTER[\s*`'"_.:!-]*$/iu,
    "**Escalonamento da implementação:** Manter esforço",
  ],
];

export function parseReviewEscalationDecision(reply: string): {
  escalateReviewEffort: boolean;
  justification: string | null;
} {
  let escalateReviewEffort = false;
  let justification: string | null = null;
  for (const rawLine of reply.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (/^[*`'"_#-]*ESCALONAMENTO(?:\s+DA\s+REVIS[ÃA]O)?[*`'"_]*\s*:\s*[*`'"_]*AUMENTAR/iu.test(line)) {
      escalateReviewEffort = true;
    } else if (/^[*`'"_#-]*ESCALONAMENTO(?:\s+DA\s+REVIS[ÃA]O)?[*`'"_]*\s*:\s*[*`'"_]*MANTER/iu.test(line)) {
      escalateReviewEffort = false;
    } else {
      const justMatch = /^[*`'"_#-]*JUSTIFICATIVA(?:\s+DO\s+ESCALONAMENTO)?[*`'"_]*\s*:\s*(.+)$/iu.exec(line);
      if (justMatch?.[1]) {
        const cleaned = justMatch[1].replace(/[*`]+$/u, "").trim();
        if (cleaned.length > 0) justification = cleaned;
      }
    }
  }
  return { escalateReviewEffort, justification };
}

function parseImplementEffort(reply: string): { raises: boolean; reason: string | null } {
  let raises = false;
  let reason: string | null = null;
  for (const rawLine of reply.split(/\r?\n/u)) {
    const line = rawLine.replace(/[*`_#]/gu, "").trim();
    const decision = /^(?:-\s*)?ESCALONAMENTO\s+DA\s+IMPLEMENTA[ÇC][ÃA]O\s*:\s*(AUMENTAR|MANTER)/iu.exec(line);
    if (decision?.[1]) raises = decision[1].toUpperCase() === "AUMENTAR";
    const found = /^(?:-\s*)?JUSTIFICATIVA\s+DA\s+IMPLEMENTA[ÇC][ÃA]O\s*:\s*(.+)$/iu.exec(line);
    if (found?.[1]) reason = found[1].trim();
  }
  return { raises, reason };
}

export function parseImplementEffortReason(reply: string): string | null {
  const { raises, reason } = parseImplementEffort(reply);
  return raises ? reason : null;
}

export function parsePendingIssues(reply: string, reviewAskedChanges: boolean): string[] {
  const lines = reply.split(/\r?\n/u).map((line) => line.trim());
  const plain = (line: string) => line.replace(/[*`_#]/gu, "").trim();
  const at = lines.findIndex((line) => /^PEND[ÊE]NCIAS\s*:/iu.test(plain(line)));
  const answer = plain(lines[at] ?? "").replace(/^PEND[ÊE]NCIAS\s*:\s*/iu, "");
  if (at >= 0 && /^(?:nenhuma?|n[ãa]o)\b/iu.test(answer)) return [];
  const asksChanges = /DECIS[ÃA]O:\s*SOLICITAR[\s_]+CORRE[ÇC][ÕO]ES/iu.test(plain(reply));
  if (at < 0) return reviewAskedChanges || asksChanges ? [UNLISTED_PENDING_ISSUE] : [];
  const issues: string[] = [];
  for (const line of lines.slice(at + 1)) {
    const item = /^(?:[-*•]|\d+[.)])\s+(.+)$/u.exec(line)?.[1];
    if (item) issues.push(item.replace(/\*\*|`/gu, "").trim());
    else if (line && issues.length > 0) break;
  }
  return issues.length > 0 ? issues : [UNLISTED_PENDING_ISSUE];
}

export function parseImplementKeepReason(reply: string): string | null {
  const { raises, reason } = parseImplementEffort(reply);
  return raises ? null : reason;
}

export function normalizeProtocolMarkers(reply: string): string {
  return reply
    .split(/\r?\n/u)
    .map((line) => {
      for (const [pattern, replacement] of PROTOCOL_MARKER_PATTERNS) {
        if (pattern.test(line)) return replacement;
      }
      return line;
    })
    .join("\n");
}
