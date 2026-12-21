import {
  type GitHubRepoListing,
  type OnboardingSource,
  type OnboardingSourceInfo,
  PROJECT_GIT_STRATEGY_LABELS,
  type ProjectGitStrategy,
  type ProjectOwnership,
} from "@openbot/contracts/ipc-job-work";
import type { JobDetail } from "@openbot/contracts/ipc-jobs";
import { AlertTriangle, Compass, FolderOpen, GitFork, Loader2, ShieldCheck } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { type JobsApi, resolveDesktopJobsApi } from "../lib/jobs-api";

type SourceKind = OnboardingSource["kind"];

export type JobWorkRunner = (work: (api: JobsApi) => Promise<JobDetail | null>) => void;

const OWN_STRATEGIES: ProjectGitStrategy[] = ["current_branch", "branch_push", "branch_pr", "local_only"];

const fieldClass =
  "mt-1.5 h-10 w-full rounded-xl border border-white/[0.09] bg-[#111214] px-3.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-white/25 focus:outline-none";

export function JobOnboardingForm({
  detail,
  busy,
  agentConfig,
  onRun,
}: {
  detail: JobDetail;
  busy: boolean;
  agentConfig: ReactNode;
  onRun: JobWorkRunner;
}) {
  const api = resolveDesktopJobsApi();
  const [kind, setKind] = useState<SourceKind>("local");
  const [folderPath, setFolderPath] = useState<string | null>(null);
  const [repo, setRepo] = useState("");
  const [destination, setDestination] = useState<string | null>(null);
  const [repos, setRepos] = useState<GitHubRepoListing[] | null>(null);
  const [reposError, setReposError] = useState<string | null>(null);
  const [info, setInfo] = useState<OnboardingSourceInfo | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [nameEdited, setNameEdited] = useState(false);
  const [ownership, setOwnership] = useState<ProjectOwnership | null>(null);
  const [strategy, setStrategy] = useState<ProjectGitStrategy>("branch_pr");
  const [baseBranch, setBaseBranch] = useState<string>("");
  const [aiPolicyConfirmed, setAiPolicyConfirmed] = useState(false);

  useEffect(() => {
    if (kind !== "github" || repos !== null || !api?.listGitHubRepos) return;
    let alive = true;
    void api
      .listGitHubRepos()
      .then((result) => {
        if (!alive) return;
        setRepos(result.repos);
        setReposError(result.error);
      })
      .catch((error: unknown) => {
        if (alive) setReposError(error instanceof Error ? error.message : String(error));
      });
    return () => {
      alive = false;
    };
  }, [api, kind, repos]);

  const inspectRef = useRef<(source: OnboardingSource) => Promise<void>>(async () => undefined);
  useEffect(() => {
    const candidate = repo.trim();
    if (kind !== "github" || !/^(https:\/\/github\.com\/)?[\w.-]+\/[\w.-]+(\.git)?\/?$/u.test(candidate)) return;
    const timer = window.setTimeout(() => void inspectRef.current({ kind: "github", repo: candidate }), 700);
    return () => window.clearTimeout(timer);
  }, [kind, repo]);

  async function inspect(source: OnboardingSource) {
    if (!api?.inspectOnboardingSource) return;
    setInspecting(true);
    setInspectError(null);
    try {
      const next = await api.inspectOnboardingSource(source);
      setInfo(next);
      if (!nameEdited) setName(next.suggestedName);
      setOwnership(null);
      setAiPolicyConfirmed(false);
      setBaseBranch(next.defaultBranch ?? next.currentBranch ?? "");
      if (next.kind === "local" && (!next.isGitRepo || !next.remoteUrl)) setStrategy("local_only");
      else setStrategy("branch_pr");
    } catch (error) {
      setInfo(null);
      setInspectError(error instanceof Error ? error.message : String(error));
    } finally {
      setInspecting(false);
    }
  }

  inspectRef.current = inspect;

  async function pickSource() {
    const picked = await api?.pickOnboardingFolder?.("source");
    if (!picked) return;
    setFolderPath(picked);
    await inspect({ kind: "local", folderPath: picked });
  }

  async function pickDestination() {
    const picked = await api?.pickOnboardingFolder?.("destination");
    if (picked) setDestination(picked);
  }

  function chooseKind(next: SourceKind) {
    setKind(next);
    setInfo(null);
    setInspectError(null);
  }

  const collaborative = ownership === "collaborative";
  const hasRemote = Boolean(info?.remoteUrl || info?.repoFullName);
  const forcedPr = collaborative && hasRemote;
  const noGit = info !== null && info.kind === "local" && !info.isGitRepo;
  const effectiveStrategy: ProjectGitStrategy = noGit ? "local_only" : forcedPr ? "branch_pr" : strategy;
  const sourceReady = kind === "local" ? Boolean(folderPath) : repo.trim().length > 0 && Boolean(destination);
  const canStart =
    !busy &&
    !inspecting &&
    sourceReady &&
    info !== null &&
    ownership !== null &&
    name.trim().length > 0 &&
    (!collaborative || aiPolicyConfirmed);

  function start() {
    if (!canStart || ownership === null) return;
    const source: OnboardingSource =
      kind === "local" ? { kind: "local", folderPath: folderPath ?? "" } : { kind: "github", repo: repo.trim() };
    onRun((jobsApi) => {
      if (!jobsApi.startOnboarding) throw new Error("Esta versão não oferece Onboarding.");
      return jobsApi.startOnboarding({
        jobId: detail.job.id,
        name: name.trim(),
        source,
        destinationParent: kind === "github" ? destination : null,
        ownership,
        strategy: effectiveStrategy,
        baseBranch: baseBranch || null,
        aiPolicyConfirmed: collaborative ? aiPolicyConfirmed : false,
      });
    });
  }

  const branchOptions = info?.branches.length ? info.branches : baseBranch ? [baseBranch] : [];

  return (
    <div className="mt-4 space-y-4">
      <p className="rounded-xl border border-violet-400/20 bg-violet-500/[0.07] p-3 text-xs text-violet-100/90">
        O Onboarding estuda o projeto com vários agentes e salva o que eles aprenderam. Nenhum código, branch ou arquivo
        do projeto é alterado durante o estudo.
      </p>

      <div>
        <span className="block text-xs font-medium text-zinc-300">1. De onde vem o projeto</span>
        <div className="mt-1.5 inline-flex rounded-lg border border-white/[0.08] bg-[#111214] p-0.5 text-xs">
          {(
            [
              ["local", "Pasta local", FolderOpen],
              ["github", "Repositório GitHub", GitFork],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              disabled={busy}
              aria-pressed={kind === id}
              onClick={() => chooseKind(id)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition ${
                kind === id ? "bg-white/[0.12] text-white" : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <Icon className="h-3 w-3" />
              {label}
            </button>
          ))}
        </div>

        {kind === "local" ? (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || inspecting}
              onClick={() => void pickSource()}
              className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-white/[0.05] px-3 py-1.5 text-xs text-zinc-100 hover:bg-white/[0.1]"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              {folderPath ? "Trocar pasta" : "Escolher pasta do projeto"}
            </button>
            {folderPath && <code className="break-all text-[11px] text-zinc-400">{folderPath}</code>}
          </div>
        ) : (
          <div className="mt-2 space-y-2">
            <label htmlFor="onboarding-repo" className="block text-[11px] text-zinc-400">
              Escolha um repositório da sua conta ou cole o link (público ou privado)
            </label>
            <input
              id="onboarding-repo"
              list="onboarding-repo-list"
              value={repo}
              onChange={(event) => setRepo(event.target.value)}
              placeholder="dono/repositorio ou https://github.com/dono/repositorio"
              className={fieldClass}
            />
            <datalist id="onboarding-repo-list">
              {(repos ?? []).map((item) => (
                <option key={item.fullName} value={item.fullName}>
                  {item.private ? "Privado" : "Público"}
                  {item.description ? ` · ${item.description}` : ""}
                </option>
              ))}
            </datalist>
            {reposError && <p className="text-[11px] text-amber-300">{reposError}</p>}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void pickDestination()}
                className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-white/[0.05] px-3 py-1.5 text-xs text-zinc-100 hover:bg-white/[0.1]"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                {destination ? "Trocar pasta de destino" : "Escolher onde clonar"}
              </button>
              {destination && <code className="break-all text-[11px] text-zinc-400">{destination}</code>}
            </div>
            <p className="text-[11px] text-zinc-500">
              O clone vai para uma pasta nova dentro do destino. Se ela já existir com arquivos, o TunaBot não clona por
              cima.
            </p>
          </div>
        )}

        {inspecting && (
          <p className="mt-2 inline-flex items-center gap-1.5 text-[11px] text-zinc-400">
            <Loader2 className="h-3 w-3 animate-spin" /> Lendo o projeto…
          </p>
        )}
        {inspectError && <p className="mt-2 text-[11px] text-rose-300">{inspectError}</p>}
        {info && (
          <div className="mt-2 rounded-xl border border-white/[0.07] bg-[#111214] p-3 text-[11px] text-zinc-300">
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              <span>{info.isGitRepo || info.kind === "github" ? "Git detectado" : "Pasta sem Git"}</span>
              {info.repoFullName && (
                <span>
                  GitHub: {info.repoFullName}
                  {info.repoPrivate === null ? "" : info.repoPrivate ? " (privado)" : " (público)"}
                </span>
              )}
              {info.defaultBranch && <span>Branch padrão: {info.defaultBranch}</span>}
              {info.currentBranch && <span>Branch atual: {info.currentBranch}</span>}
              {info.developmentBranches.length > 0 && (
                <span>Desenvolvimento: {info.developmentBranches.join(", ")}</span>
              )}
              {info.contributionFiles.length > 0 && <span>Regras: {info.contributionFiles.join(", ")}</span>}
            </div>
            {[
              ...info.warnings,
              ...(info.hasLocalChanges ? ["Há alterações locais não salvas no Git; elas não serão tocadas."] : []),
            ].map((warning) => (
              <p key={warning} className="mt-1.5 flex items-start gap-1.5 text-amber-200">
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                {warning}
              </p>
            ))}
          </div>
        )}
      </div>

      <div>
        <label htmlFor="onboarding-name" className="block text-xs font-medium text-zinc-300">
          2. Nome do projeto
        </label>
        <input
          id="onboarding-name"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setNameEdited(true);
          }}
          placeholder="Preenchido ao escolher a fonte"
          className={fieldClass}
        />
      </div>

      <div>
        <span className="block text-xs font-medium text-zinc-300">3. De quem é o projeto</span>
        <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
          {(
            [
              ["own", "Projeto próprio", "Você decide como usar as branches."],
              [
                "collaborative",
                "Projeto colaborativo",
                "De uma empresa ou de outras pessoas: cada tarefa ganha uma branch e um pull request.",
              ],
            ] as const
          ).map(([id, label, hint]) => (
            <button
              key={id}
              type="button"
              disabled={busy || info === null}
              aria-pressed={ownership === id}
              onClick={() => setOwnership(id)}
              className={`rounded-xl border p-3 text-left text-xs transition ${
                ownership === id
                  ? "border-violet-400/50 bg-violet-500/10 text-zinc-100"
                  : "border-white/[0.08] bg-[#111214] text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <span className="block font-medium">{label}</span>
              <span className="mt-0.5 block text-[11px] text-zinc-400">{hint}</span>
            </button>
          ))}
        </div>
        {info && <p className="mt-1.5 text-[11px] text-zinc-500">Sugestão: {info.ownershipReason}</p>}
        {collaborative && (
          <label className="mt-2 flex items-start gap-2 rounded-xl border border-amber-400/25 bg-amber-500/[0.06] p-3 text-[11px] text-amber-100">
            <input
              type="checkbox"
              checked={aiPolicyConfirmed}
              onChange={(event) => setAiPolicyConfirmed(event.target.checked)}
              className="mt-0.5"
            />
            <span>
              Confirmo que a organização permite enviar este código aos provedores de IA escolhidos abaixo.
              {info && info.aiPolicyFiles.length > 0 && ` Veja também: ${info.aiPolicyFiles.join(", ")}.`}
            </span>
          </label>
        )}
      </div>

      <div>
        <span className="block text-xs font-medium text-zinc-300">4. Como as tarefas usam o Git</span>
        {forcedPr || noGit ? (
          <p className="mt-1.5 flex items-start gap-1.5 rounded-xl border border-white/[0.07] bg-[#111214] p-3 text-[11px] text-zinc-300">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-300" />
            {noGit
              ? "A pasta não usa Git: o trabalho fica somente local."
              : "Projeto colaborativo: cada tarefa ganha uma branch e um pull request. O TunaBot nunca grava direto na branch base nem faz merge sozinho."}
          </p>
        ) : (
          <select
            aria-label="Estratégia de branches"
            value={strategy}
            disabled={busy || info === null}
            onChange={(event) => {
              const next = OWN_STRATEGIES.find((item) => item === event.target.value);
              if (next) setStrategy(next);
            }}
            className={fieldClass}
          >
            {OWN_STRATEGIES.filter((item) => hasRemote || item === "local_only" || item === "current_branch").map(
              (item) => (
                <option key={item} value={item}>
                  {PROJECT_GIT_STRATEGY_LABELS[item]}
                </option>
              ),
            )}
          </select>
        )}
        {!noGit && branchOptions.length > 0 && (
          <label className="mt-2 block text-[11px] text-zinc-400">
            Branch base das tarefas
            <select
              value={baseBranch}
              disabled={busy}
              onChange={(event) => setBaseBranch(event.target.value)}
              className={fieldClass}
            >
              {branchOptions.map((branch) => (
                <option key={branch} value={branch}>
                  {branch}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div className="border-t border-white/[0.07] pt-3">{agentConfig}</div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.07] pt-4">
        <p className="text-xs text-zinc-400">
          {canStart
            ? "Tudo pronto. O estudo pode ser pausado e retomado."
            : collaborative && !aiPolicyConfirmed
              ? "Confirme a política de uso de IA da organização para continuar."
              : "Escolha a fonte do projeto e de quem ele é."}
        </p>
        <button
          type="button"
          disabled={!canStart}
          onClick={start}
          className="inline-flex items-center gap-2 rounded-xl bg-[#f3f4f6] px-4 py-2 text-xs font-semibold text-[#111214] transition hover:bg-white disabled:cursor-not-allowed disabled:bg-white/[0.08] disabled:text-zinc-500"
        >
          <Compass className="h-3.5 w-3.5" />
          Iniciar Onboarding
        </button>
      </div>
    </div>
  );
}
