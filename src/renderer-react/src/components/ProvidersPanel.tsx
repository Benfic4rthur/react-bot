import type { DownloadableProviderId } from "@openbot/contracts/ipc";
import type { JobProviderAvailability, JobRoleAssignments } from "@openbot/contracts/ipc-jobs";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Lock,
  LogIn,
  LogOut,
  Palette,
  Power,
  RefreshCw,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import { useState } from "react";
import {
  MASCOT_COLORS,
  MASCOT_EXPRESSIONS,
  MASCOT_SHAPES,
  resetAgentAppearances,
  updateAgentAppearance,
  useAgentAppearances,
} from "../lib/agent-appearance";
import type { GitHubConnectorRepository, GitHubConnectorStatus } from "../lib/github-api";
import {
  type CoreProviderId,
  type ProviderQuotaSummary,
  providerStateLabel,
  quotaToneColor,
} from "../lib/providers-api";
import { AgentAvatar, QuotaRing } from "./AgentAvatar";
import { AgentRoleConfig } from "./AgentRoleConfig";
import { GitHubMark } from "./GitHubRepoPicker";

interface ProvidersPanelProps {
  providers: ProviderQuotaSummary[];
  roleProviderAvailability: JobProviderAvailability[];
  defaultRoleAssignments: JobRoleAssignments;
  githubStatus: GitHubConnectorStatus;
  githubRepositories: GitHubConnectorRepository[];
  githubBusy: boolean;
  focusedProvider: CoreProviderId | null;
  busyProvider: CoreProviderId | "refresh" | "roles" | null;
  onRefresh: () => void;
  onConnect: (provider: CoreProviderId) => void;
  onToggleOn: (provider: CoreProviderId, on: boolean) => void;
  onSignOut: (provider: CoreProviderId) => void;
  onDownload: (provider: DownloadableProviderId) => void;
  onSaveDefaultRoles: (next: JobRoleAssignments) => void;
  onConnectGitHub: () => void;
  onCancelGitHub: () => void;
  onDisconnectGitHub: () => void;
  onOpenGitHubVerification: () => void;
  onOpenGitHubInstall: () => void;
  onRefreshGitHubRepos: () => void;
}

export function ProvidersPanel({
  providers,
  roleProviderAvailability,
  defaultRoleAssignments,
  githubStatus,
  githubRepositories,
  githubBusy,
  focusedProvider,
  busyProvider,
  onRefresh,
  onConnect,
  onToggleOn,
  onSignOut,
  onDownload,
  onSaveDefaultRoles,
  onConnectGitHub,
  onCancelGitHub,
  onDisconnectGitHub,
  onOpenGitHubVerification,
  onOpenGitHubInstall,
  onRefreshGitHubRepos,
}: ProvidersPanelProps) {
  const [copiedCode, setCopiedCode] = useState(false);
  const [previewWorkingId, setPreviewWorkingId] = useState<CoreProviderId | null>(null);
  const appearances = useAgentAppearances();

  function copyUserCode(code: string) {
    void navigator.clipboard?.writeText(code).catch(() => undefined);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  }

  const privateCount = githubRepositories.filter((repo) => repo.private).length;
  const publicCount = githubRepositories.length - privateCount;
  return (
    <div className="flex h-full flex-col bg-[#111214]" data-testid="providers-panel">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.07] px-7 py-5">
        <div>
          <h1 className="text-lg font-medium tracking-tight text-zinc-100">
            Configuração dos agentes e franquias
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            Defina o agente padrão de cada etapa do fluxo e acompanhe a franquia restante e autenticação dos provedores.
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={busyProvider !== null}
          data-testid="refresh-quotas-button"
          className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#1a1b1f] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:bg-[#23252a] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busyProvider === "refresh" ? "animate-spin" : ""}`} />
          Atualizar franquias
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-7 py-6">
        <div className="mx-auto max-w-5xl space-y-6">
          <section className="rounded-2xl border border-white/[0.08] bg-[#16171a] p-5">
            <AgentRoleConfig
              title="Configuração dos agentes (padrão para novos trabalhos)"
              subtitle="Escolha qual provedor desempenha cada papel por padrão. Trabalhos antigos mantêm a equipe salva no momento em que foram criados."
              assignments={defaultRoleAssignments}
              providers={roleProviderAvailability}
              disabled={busyProvider === "roles"}
              testIdPrefix="default-role-select"
              onChange={onSaveDefaultRoles}
            />
          </section>

          <section className="space-y-3">
            <div>
              <h2 className="text-sm font-medium text-zinc-200">Provedores e franquias no OpenBot</h2>
              <p className="text-xs text-zinc-400">
                Conecte sua conta ou baixe o CLI para usar cada provedor no modo OpenBot real e monitorar a cota restante.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {providers.map((provider) => {
                const isBusy = busyProvider === provider.id;
                const highlighted = focusedProvider === provider.id;
                const stateText = providerStateLabel(provider);

                return (
                  <section
                    key={provider.id}
                    data-testid={`provider-card-${provider.id}`}
                    className={`flex flex-col rounded-2xl border bg-[#16171a] p-5 transition ${
                      highlighted ? "border-white/25" : "border-white/[0.08]"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <AgentAvatar role={provider.id} size={40} />
                        <div className="min-w-0">
                          <h3 className="text-sm font-semibold text-zinc-100">{provider.name}</h3>
                          <p className="text-xs text-zinc-400">{provider.roleLabel}</p>
                        </div>
                      </div>

                      <QuotaRing
                        percentRemaining={provider.ringWindows[0]?.remainingPercent ?? provider.remainingPercent}
                        secondaryPercentRemaining={provider.ringWindows[1]?.remainingPercent ?? null}
                        color={
                          provider.ringWindows[0]
                            ? quotaToneColor(provider.ringWindows[0].remainingPercent, provider.accentHex)
                            : provider.accentHex
                        }
                        secondaryColor={
                          provider.ringWindows[1]
                            ? quotaToneColor(provider.ringWindows[1].remainingPercent, provider.accentHex)
                            : provider.accentHex
                        }
                        available={provider.available}
                        size={44}
                        strokeWidth={3.25}
                        label={provider.remainingPercent !== null ? `${provider.remainingPercent}%` : "—"}
                      />
                    </div>

                    <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-medium ${
                          provider.available
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                            : provider.state === "sign-in-required"
                              ? "border-amber-500/30 bg-amber-500/10 text-amber-200"
                              : "border-white/[0.1] bg-white/[0.04] text-zinc-300"
                        }`}
                      >
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ backgroundColor: provider.available ? provider.accentHex : "#71717a" }}
                        />
                        {stateText}
                      </span>
                      {provider.version && (
                        <span className="rounded-md bg-white/[0.04] px-2 py-0.5 font-mono text-[11px] text-zinc-400">
                          v{provider.version}
                        </span>
                      )}
                    </div>

                    {provider.email && (
                      <p className="mt-2 truncate text-xs text-zinc-400" title={provider.email}>
                        Conta: <span className="text-zinc-200">{provider.email}</span>
                      </p>
                    )}

                    <div className="mt-4 flex-1 space-y-3 rounded-xl border border-white/[0.06] bg-[#111214] p-3.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-zinc-300">Franquia e uso</span>
                        <span className="text-zinc-500">
                          {provider.remainingPercent !== null
                            ? `${provider.remainingPercent}% livre`
                            : provider.state === "checking" || provider.state === "not-started"
                              ? "Verificando..."
                              : provider.available
                                ? "Sem leitura de cota"
                                : "Conecte para ler"}
                        </span>
                      </div>

                      {provider.windows.length > 0 ? (
                        <div className="space-y-2.5">
                          {provider.windows.map((win) => (
                            <QuotaBar
                              key={win.key}
                              label={win.label}
                              remainingPercent={win.remainingPercent}
                              resetText={win.resetText}
                              color={quotaToneColor(win.remainingPercent, provider.accentHex)}
                            />
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs leading-relaxed text-zinc-500">
                          {provider.message ??
                            (provider.state === "checking" || provider.state === "not-started"
                              ? "Inicializando provedor e consultando a franquia disponível..."
                              : provider.available
                                ? "Provedor conectado. Clique em Atualizar franquias para consultar as janelas."
                                : "Conecte sua conta para liberar a execução real e consultar a franquia disponível.")}
                        </p>
                      )}
                    </div>

                    <div className="mt-4 flex flex-wrap items-center gap-2">
                      {provider.state === "not-installed" && provider.downloadable && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onDownload(provider.id as DownloadableProviderId)}
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#f3f4f6] px-3 py-2 text-xs font-medium text-[#111214] transition hover:bg-white disabled:opacity-50"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Baixar CLI
                        </button>
                      )}

                      {!provider.available && provider.state !== "not-installed" && (
                        <button
                          type="button"
                          disabled={isBusy || provider.state === "checking" || provider.state === "not-started"}
                          onClick={() => onConnect(provider.id)}
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#f3f4f6] px-3 py-2 text-xs font-medium text-[#111214] transition hover:bg-white disabled:opacity-50"
                        >
                          {provider.state === "checking" || provider.state === "not-started" ? (
                            <>
                              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                              Verificando...
                            </>
                          ) : (
                            <>
                              <LogIn className="h-3.5 w-3.5" />
                              Conectar conta
                            </>
                          )}
                        </button>
                      )}

                      {provider.available && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onSignOut(provider.id)}
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#1c1e22] px-3 py-2 text-xs font-medium text-zinc-200 transition hover:bg-[#25282e] disabled:opacity-50"
                        >
                          <LogOut className="h-3.5 w-3.5" />
                          Trocar conta
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onToggleOn(provider.id, provider.off)}
                        title={provider.off ? "Ativar provedor" : "Desativar provedor"}
                        className="inline-flex items-center justify-center rounded-lg border border-white/[0.1] bg-[#1c1e22] p-2 text-zinc-300 transition hover:bg-[#25282e] disabled:opacity-50"
                      >
                        <Power className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </section>
                );
              })}
            </div>
          </section>

          <section className="rounded-2xl border border-white/[0.08] bg-[#16171a] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Palette className="h-4 w-4 text-zinc-300" />
                <div>
                  <h2 className="text-sm font-medium text-zinc-100">Personalizar rostinhos e cores dos agentes</h2>
                  <p className="text-xs text-zinc-400">
                    Escolha formato, cor e expressão de cada agente para identificar rápido quem está trabalhando em cada
                    etapa.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => resetAgentAppearances()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#1c1e22] px-2.5 py-1.5 text-xs text-zinc-300 transition hover:bg-[#25282e]"
              >
                <RotateCcw className="h-3 w-3" />
                Restaurar cores padrão
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-3">
              {providers.map((provider) => {
                const style = appearances[provider.id];
                const isPreviewWorking = previewWorkingId === provider.id;
                return (
                  <div
                    key={provider.id}
                    data-testid={`appearance-editor-${provider.id}`}
                    className="rounded-xl border border-white/[0.07] bg-[#111214] p-3.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <AgentAvatar
                          role={provider.id}
                          size={38}
                          mood={isPreviewWorking ? "working" : "idle"}
                        />
                        <div>
                          <div className="text-xs font-semibold text-zinc-100">{provider.name}</div>
                          <div className="text-[11px] text-zinc-400">
                            {isPreviewWorking ? "Trabalhando agora..." : "Em repouso"}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPreviewWorkingId(isPreviewWorking ? null : provider.id)}
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                          isPreviewWorking
                            ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                            : "border-white/[0.1] bg-[#1a1b1f] text-zinc-300 hover:bg-[#23252a]"
                        }`}
                      >
                        <Sparkles className="h-3 w-3" />
                        {isPreviewWorking ? "Ativo" : "Testar"}
                      </button>
                    </div>

                    <div className="mt-3 space-y-2.5">
                      <div>
                        <span className="text-[10px] font-medium text-zinc-400">Cor</span>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          {MASCOT_COLORS.map((swatch) => (
                            <button
                              key={swatch.hex}
                              type="button"
                              title={swatch.label}
                              aria-label={`${provider.name}: cor ${swatch.label}`}
                              onClick={() => updateAgentAppearance(provider.id, { color: swatch.hex })}
                              className={`h-5 w-5 rounded-full transition ${
                                style.color.toLowerCase() === swatch.hex.toLowerCase()
                                  ? "ring-2 ring-white ring-offset-2 ring-offset-[#111214]"
                                  : "opacity-80 hover:opacity-100"
                              }`}
                              style={{ backgroundColor: swatch.hex }}
                            />
                          ))}
                        </div>
                      </div>

                      <div>
                        <span className="text-[10px] font-medium text-zinc-400">Formato</span>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {MASCOT_SHAPES.map((shape) => (
                            <button
                              key={shape.id}
                              type="button"
                              onClick={() => updateAgentAppearance(provider.id, { shape: shape.id })}
                              className={`rounded-md px-2 py-0.5 text-[11px] transition ${
                                style.shape === shape.id
                                  ? "bg-white/[0.14] font-medium text-white"
                                  : "bg-white/[0.04] text-zinc-400 hover:text-zinc-200"
                              }`}
                            >
                              {shape.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <span className="text-[10px] font-medium text-zinc-400">Expressão</span>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {MASCOT_EXPRESSIONS.map((expr) => (
                            <button
                              key={expr.id}
                              type="button"
                              onClick={() => updateAgentAppearance(provider.id, { expression: expr.id })}
                              className={`rounded-md px-2 py-0.5 text-[11px] transition ${
                                style.expression === expr.id
                                  ? "bg-white/[0.14] font-medium text-white"
                                  : "bg-white/[0.04] text-zinc-400 hover:text-zinc-200"
                              }`}
                            >
                              {expr.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section
            data-testid="github-connector-section"
            className="rounded-2xl border border-white/[0.08] bg-[#16171a] p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/[0.1] bg-[#111214] text-zinc-100">
                  <GitHubMark className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold text-zinc-100">GitHub e repositórios</h2>
                    <span
                      data-testid="github-status-badge"
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                        githubStatus.state === "connected"
                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                          : githubStatus.state === "pending"
                            ? "border-amber-500/30 bg-amber-500/10 text-amber-200"
                            : "border-white/[0.1] bg-white/[0.04] text-zinc-300"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          githubStatus.state === "connected"
                            ? "bg-emerald-400"
                            : githubStatus.state === "pending"
                              ? "bg-amber-400"
                              : "bg-zinc-500"
                        }`}
                      />
                      {githubStatus.state === "connected"
                        ? `Conectado${githubStatus.login ? ` · @${githubStatus.login}` : ""}`
                        : githubStatus.state === "pending"
                          ? "Aguardando autorização"
                          : githubStatus.state === "expired"
                            ? "Sessão expirada"
                            : "Não conectado"}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                    Conecte seu GitHub para selecionar repositórios públicos ou privados em cada projeto/trabalho e
                    permitir que o agente suba as atualizações da forma mais segura após sua aprovação.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {githubStatus.state === "connected" ? (
                  <>
                    <button
                      type="button"
                      disabled={githubBusy}
                      onClick={onRefreshGitHubRepos}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#1c1e22] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-[#25282e] disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${githubBusy ? "animate-spin" : ""}`} />
                      Atualizar repositórios
                    </button>
                    <button
                      type="button"
                      disabled={githubBusy}
                      onClick={onOpenGitHubInstall}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#1c1e22] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-[#25282e] disabled:opacity-50"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Liberar repositórios
                    </button>
                    <button
                      type="button"
                      disabled={githubBusy}
                      onClick={onDisconnectGitHub}
                      data-testid="github-disconnect-button"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#1c1e22] px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-rose-500/40 hover:text-rose-200 disabled:opacity-50"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      Desconectar
                    </button>
                  </>
                ) : githubStatus.state === "pending" ? (
                  <button
                    type="button"
                    onClick={onCancelGitHub}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#1c1e22] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-[#25282e]"
                  >
                    <X className="h-3.5 w-3.5" />
                    Cancelar login
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={githubBusy}
                    onClick={onConnectGitHub}
                    data-testid="github-connect-button"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#f3f4f6] px-3.5 py-2 text-xs font-medium text-[#111214] transition hover:bg-white disabled:opacity-50"
                  >
                    <GitHubMark className="h-3.5 w-3.5" />
                    Conectar GitHub
                  </button>
                )}
              </div>
            </div>

            {githubStatus.error && (
              <p className="mt-3 rounded-lg border border-rose-500/30 bg-rose-950/35 px-3 py-2 text-xs text-rose-200">
                {githubStatus.error}
              </p>
            )}

            {githubStatus.state === "pending" && githubStatus.userCode && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] px-4 py-3">
                <div>
                  <div className="text-xs font-medium text-amber-100">
                    Digite este código no GitHub para concluir o login:
                  </div>
                  <div className="mt-1 font-mono text-lg font-semibold tracking-widest text-white">
                    {githubStatus.userCode}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => copyUserCode(githubStatus.userCode as string)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#1a1b1f] px-3 py-1.5 text-xs font-medium text-zinc-100 transition hover:bg-[#23252a]"
                  >
                    {copiedCode ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedCode ? "Copiado" : "Copiar código"}
                  </button>
                  <button
                    type="button"
                    onClick={onOpenGitHubVerification}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#f3f4f6] px-3 py-1.5 text-xs font-medium text-[#111214] transition hover:bg-white"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Abrir GitHub
                  </button>
                </div>
              </div>
            )}

            {githubStatus.state === "connected" && (
              <div className="mt-4 rounded-xl border border-white/[0.06] bg-[#111214] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-zinc-200">
                    Repositórios disponíveis ({githubRepositories.length})
                  </span>
                  <span className="flex items-center gap-3 text-[11px] text-zinc-400">
                    <span className="inline-flex items-center gap-1">
                      <Lock className="h-3 w-3 text-amber-300" />
                      {privateCount} privado(s)
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Globe className="h-3 w-3 text-emerald-300" />
                      {publicCount} público(s)
                    </span>
                  </span>
                </div>
                {githubRepositories.length > 0 ? (
                  <div className="mt-2.5 flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
                    {githubRepositories.slice(0, 24).map((repo) => (
                      <span
                        key={repo.fullName}
                        className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#16171a] px-2 py-1 font-mono text-[11px] text-zinc-200"
                      >
                        {repo.private ? (
                          <Lock className="h-3 w-3 text-amber-300" />
                        ) : (
                          <Globe className="h-3 w-3 text-emerald-300" />
                        )}
                        {repo.fullName}
                      </span>
                    ))}
                    {githubRepositories.length > 24 && (
                      <span className="inline-flex items-center rounded-md px-2 py-1 text-[11px] text-zinc-500">
                        +{githubRepositories.length - 24} outro(s) disponíveis no seletor
                      </span>
                    )}
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-zinc-500">
                    Nenhum repositório liberado ainda. Clique em <strong className="text-zinc-300">Liberar repositórios</strong> para escolher quais repositórios públicos ou privados o ReactBot pode acessar.
                  </p>
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function QuotaBar({
  label,
  remainingPercent,
  resetText,
  color,
}: {
  label: string;
  remainingPercent: number;
  resetText: string;
  color: string;
}) {
  const remaining = Math.max(0, Math.min(100, Math.round(remainingPercent)));
  return (
    <div>
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="truncate text-zinc-300">{label}</span>
        <span className="shrink-0 font-mono text-zinc-400">
          {remaining}% livre{resetText ? ` · ${resetText}` : ""}
        </span>
      </div>
      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
        <div
          className="h-full rounded-full transition-all"
          style={{ width: `${remaining}%`, backgroundColor: color }}
        />
      </div>
    </div>
  );
}
