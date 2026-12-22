import { type DownloadableProviderId, isDownloadableProvider } from "@openbot/contracts/ipc";
import type {
  JobProviderAvailability,
  JobRoleAssignments,
  JobRoleModelConfigs,
  TunaBotUpdateState,
} from "@openbot/contracts/ipc-jobs";

import {
  ArrowLeft,
  AudioLines,
  Bell,
  BellOff,
  Check,
  Copy,
  Download,
  ExternalLink,
  Globe,
  ImagePlus,
  LayoutList,
  Lock,
  LogIn,
  LogOut,
  Mic,
  Palette,
  Power,
  RefreshCw,
  RotateCcw,
  Smartphone,
  Sparkles,
  Volume2,
  X,
} from "lucide-react";
import { useRef, useState } from "react";
import {
  APPROVAL_SOUND_INTERVALS,
  MASCOT_COLORS,
  MASCOT_EXPRESSIONS,
  MASCOT_SHAPES,
  playApprovalChime,
  resetAgentAppearances,
  resetUserAvatar,
  resizeImageFileToDataUrl,
  updateAgentAppearance,
  updateApprovalSoundPreference,
  updateUserAvatar,
  useAgentAppearances,
  useApprovalSoundPreference,
  useUserAvatar,
} from "../lib/agent-appearance";
import type { GitHubConnectorRepository, GitHubConnectorStatus } from "../lib/github-api";
import {
  type CoreProviderId,
  type ProviderQuotaSummary,
  providerStateLabel,
  quotaToneColor,
  windowRingCaption,
} from "../lib/providers-api";
import { AgentAvatar, ProviderQuotaRings } from "./AgentAvatar";
import { AgentRoleConfig } from "./AgentRoleConfig";
import { DictationSettings } from "./DictationSettings";
import { GitHubMark } from "./GitHubRepoPicker";
import { JobViewSettings } from "./JobViewSettings";
import { ReaderVoiceSettings } from "./ReaderVoiceSettings";
import { ReleaseNotesSettings } from "./ReleaseNotesSettings";
import { RemoteControlSettings, RemoteQuotaSummary } from "./RemoteControlSettings";
import { SettingsSection } from "./SettingsSection";
import { UpdateHeaderControl } from "./UpdateHeaderControl";

interface ProvidersPanelProps {
  providers: ProviderQuotaSummary[];
  roleProviderAvailability: JobProviderAvailability[];
  defaultRoleAssignments: JobRoleAssignments;
  defaultRoleModelConfigs: JobRoleModelConfigs;
  autoEscalateReviewEffort?: boolean;
  githubStatus: GitHubConnectorStatus;
  githubRepositories: GitHubConnectorRepository[];
  githubBusy: boolean;
  focusedProvider: CoreProviderId | null;
  busyProvider: CoreProviderId | "refresh" | "roles" | null;
  hasActiveJob?: boolean;
  onReturnToJob?: () => void;
  onGoHome?: () => void;
  updateState?: TunaBotUpdateState | null;
  onCheckForUpdates?: () => void;
  onInstallUpdate?: () => void;
  onRefresh: () => void;
  onConnect: (provider: CoreProviderId) => void;
  onToggleOn: (provider: CoreProviderId, on: boolean) => void;
  onSignOut: (provider: CoreProviderId) => void;
  onDownload: (provider: DownloadableProviderId) => void;
  onSaveDefaultRoles: (next: JobRoleAssignments) => void;
  onSaveDefaultRoleModelConfigs: (next: JobRoleModelConfigs) => void;
  onToggleAutoEscalateReviewEffort?: (enabled: boolean) => void;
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
  defaultRoleModelConfigs,
  autoEscalateReviewEffort = true,
  githubStatus,
  githubRepositories,
  githubBusy,
  focusedProvider,
  busyProvider,
  hasActiveJob = false,
  onReturnToJob,
  onGoHome,
  updateState = null,
  onCheckForUpdates,
  onInstallUpdate,
  onRefresh,
  onConnect,
  onToggleOn,
  onSignOut,
  onDownload,
  onSaveDefaultRoles,
  onSaveDefaultRoleModelConfigs,
  onToggleAutoEscalateReviewEffort,
  onConnectGitHub,
  onCancelGitHub,
  onDisconnectGitHub,
  onOpenGitHubVerification,
  onOpenGitHubInstall,
  onRefreshGitHubRepos,
}: ProvidersPanelProps) {
  const [copiedCode, setCopiedCode] = useState(false);
  const [previewState, setPreviewState] = useState<{
    target: CoreProviderId | "user";
    mood: "working" | "sleeping" | "idle" | "waiting";
  } | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const appearances = useAgentAppearances();
  const userAvatar = useUserAvatar();
  const soundPref = useApprovalSoundPreference();

  async function handleUserPhotoChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setPhotoError(null);
    try {
      const dataUrl = await resizeImageFileToDataUrl(file);
      updateUserAvatar({ mode: "photo", photoDataUrl: dataUrl });
    } catch (error) {
      setPhotoError(error instanceof Error ? error.message : "Erro ao carregar foto.");
    }
  }

  function copyUserCode(code: string) {
    void navigator.clipboard?.writeText(code).catch(() => undefined);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  }

  const privateCount = githubRepositories.filter((repo) => repo.private).length;
  const publicCount = githubRepositories.length - privateCount;
  return (
    <div className="flex h-full flex-col bg-[#111214]">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.07] px-7 py-5">
        <div className="flex items-start gap-4">
          {onGoHome && (
            <button
              type="button"
              onClick={onGoHome}
              title="Voltar para o início"
              className="mt-0.5 inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#1a1c20] px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-[#23262c]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Início
            </button>
          )}
          <div>
            <h1 className="text-lg font-medium tracking-tight text-zinc-100">Configuração dos agentes e franquias</h1>
            <p className="mt-1 text-sm text-zinc-400">
              Defina o agente padrão de cada etapa do fluxo e acompanhe a franquia restante e autenticação dos
              provedores.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {onInstallUpdate && <UpdateHeaderControl updateState={updateState} onInstallUpdate={onInstallUpdate} />}
          {hasActiveJob && onReturnToJob && (
            <button
              type="button"
              onClick={onReturnToJob}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#1a1b1f] px-3 py-2 text-xs font-medium text-zinc-200 transition hover:bg-[#23252a]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Voltar ao trabalho
            </button>
          )}
          <button
            type="button"
            onClick={onRefresh}
            disabled={busyProvider !== null}
            className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#1a1b1f] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:bg-[#23252a] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busyProvider === "refresh" ? "animate-spin" : ""}`} />
            Atualizar franquias
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-7 py-6">
        <div className="mx-auto max-w-5xl space-y-6">
          <SettingsSection
            storageKey="agents"
            title="Configuração dos agentes (padrão para novos trabalhos)"
            subtitle="Escolha provedor, modelo e nível de esforço padrão para cada papel. Você também pode sobrescrever por projeto ou dentro de cada trabalho."
          >
            <AgentRoleConfig
              hideTitle
              assignments={defaultRoleAssignments}
              modelConfigs={defaultRoleModelConfigs}
              providers={roleProviderAvailability}
              disabled={busyProvider === "roles"}
              idPrefix="default-role-select"
              onChange={onSaveDefaultRoles}
              onChangeModelConfigs={onSaveDefaultRoleModelConfigs}
            />
            {onToggleAutoEscalateReviewEffort && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-[#121316] px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-zinc-200">Escalonamento automático de esforço</div>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">
                    Vale para a revisão e para a implementação. Quando pede correções, a avaliação pode subir 1 nível de
                    esforço, sempre com um motivo. Na implementação, o aumento vale só para aquela rodada e depois volta
                    ao nível que você escolheu. Na revisão, vale até o fim do pedido. Alterações manuais na revisão têm
                    prioridade, e cada etapa ou pedido novo começa no nível que você escolheu.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoEscalateReviewEffort}
                  aria-label="Escalonamento automático de esforço"
                  disabled={busyProvider === "roles"}
                  onClick={() => onToggleAutoEscalateReviewEffort(!autoEscalateReviewEffort)}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition disabled:opacity-50 ${
                    autoEscalateReviewEffort
                      ? "border-blue-400/50 bg-blue-500/80"
                      : "border-white/[0.12] bg-white/[0.08]"
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                      autoEscalateReviewEffort ? "translate-x-5.5" : "translate-x-1"
                    }`}
                  />
                </button>
              </div>
            )}
          </SettingsSection>

          <SettingsSection
            storageKey="providers"
            collapsedSummary={<ProviderConnectionChips providers={providers} />}
            title="Provedores e franquias no OpenBot"
            subtitle="Conecte sua conta ou baixe o CLI para usar cada provedor no modo OpenBot real e monitorar a cota restante."
          >
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {providers.map((provider) => {
                const isBusy = busyProvider === provider.id;
                const highlighted = focusedProvider === provider.id;
                const stateText = providerStateLabel(provider);

                return (
                  <section
                    key={provider.id}
                    className={`flex flex-col rounded-2xl border bg-[#16171a] p-5 transition ${
                      highlighted ? "border-white/25" : "border-white/[0.08]"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <AgentAvatar agent={provider.id} size={40} />
                        <div className="min-w-0">
                          <h3 className="text-sm font-semibold text-zinc-100">{provider.name}</h3>
                          <p className="text-xs text-zinc-400">{provider.roleLabel}</p>
                        </div>
                      </div>

                      <ProviderQuotaRings
                        entries={provider.ringWindows.map((win) => ({
                          key: win.key,
                          remainingPercent: win.remainingPercent,
                          caption: windowRingCaption(win),
                          title: `${win.label}: ${win.remainingPercent}% livre${win.resetText ? ` · ${win.resetText}` : ""}`,
                          color: quotaToneColor(win.remainingPercent, provider.accentHex),
                        }))}
                        available={provider.available}
                        fallbackColor={provider.accentHex}
                        size={40}
                        strokeWidth={3}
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
                          {provider.ringWindows.length > 1
                            ? provider.ringWindows
                                .map((win) => `${windowRingCaption(win)} ${win.remainingPercent}%`)
                                .join(" · ")
                            : provider.remainingPercent !== null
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
                      {provider.state === "not-installed" &&
                        provider.downloadable &&
                        isDownloadableProvider(provider.id) && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              if (isDownloadableProvider(provider.id)) onDownload(provider.id);
                            }}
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
          </SettingsSection>

          <SettingsSection
            storageKey="appearance"
            icon={<Palette className="h-4 w-4 text-zinc-300" />}
            title="Personalizar rostinhos e cores dos agentes"
            subtitle="Escolha formato, cor e expressão de cada agente para identificar rápido quem está trabalhando em cada etapa."
          >
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  resetAgentAppearances();
                  resetUserAvatar();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#1c1e22] px-2.5 py-1.5 text-xs text-zinc-300 transition hover:bg-[#25282e]"
              >
                <RotateCcw className="h-3 w-3" />
                Restaurar padrão
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
              {providers.map((provider) => {
                const style = appearances[provider.id];
                const activeMood = previewState?.target === provider.id ? previewState.mood : "sleeping";
                const isPreviewWorking = activeMood === "working";
                const isPreviewAwake = activeMood === "idle";
                return (
                  <div key={provider.id} className="rounded-xl border border-white/[0.07] bg-[#111214] p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <AgentAvatar
                          agent={provider.id}
                          size={40}
                          mood={isPreviewWorking ? "working" : isPreviewAwake ? "idle" : "sleeping"}
                        />
                        <div>
                          <div className="text-xs font-semibold text-zinc-100">{provider.name}</div>
                          <div className="text-[11px] text-zinc-400">
                            {isPreviewWorking ? "Trabalhando agora..." : isPreviewAwake ? "Acordado" : "Dormindo (Zzz)"}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewState(
                            isPreviewWorking
                              ? { target: provider.id, mood: "sleeping" }
                              : { target: provider.id, mood: "working" },
                          )
                        }
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                          isPreviewWorking
                            ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                            : "border-white/[0.1] bg-[#1a1b1f] text-zinc-300 hover:bg-[#23252a]"
                        }`}
                      >
                        <Sparkles className="h-3 w-3" />
                        {isPreviewWorking ? "Ativo" : "Acordar"}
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
                              onClick={() => {
                                updateAgentAppearance(provider.id, { expression: expr.id });
                                setPreviewState({ target: provider.id, mood: "idle" });
                              }}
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

              <div className="rounded-xl border border-white/[0.07] bg-[#111214] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <AgentAvatar agent="user" size={38} mood={previewState?.target === "user" ? "waiting" : "idle"} />
                    <div>
                      <div className="text-xs font-semibold text-zinc-100">Você · Aprovação</div>
                      <div className="text-[11px] text-zinc-400">
                        {previewState?.target === "user" ? "Sua vez de aprovar!" : "Etapa final"}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewState(previewState?.target === "user" ? null : { target: "user", mood: "waiting" })
                    }
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                      previewState?.target === "user"
                        ? "border-teal-500/40 bg-teal-500/15 text-teal-200"
                        : "border-white/[0.1] bg-[#1a1b1f] text-zinc-300 hover:bg-[#23252a]"
                    }`}
                  >
                    <Sparkles className="h-3 w-3" />
                    {previewState?.target === "user" ? "Ativo" : "Testar"}
                  </button>
                </div>

                <div className="mt-3 space-y-2.5">
                  <div>
                    <span className="text-[10px] font-medium text-zinc-400">Estilo</span>
                    <div className="mt-1 flex flex-wrap gap-1">
                      <button
                        type="button"
                        onClick={() => updateUserAvatar({ mode: "mascot" })}
                        className={`rounded-md px-2 py-0.5 text-[11px] transition ${
                          userAvatar.mode === "mascot"
                            ? "bg-white/[0.14] font-medium text-white"
                            : "bg-white/[0.04] text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        Desenho
                      </button>
                      <button
                        type="button"
                        onClick={() => photoInputRef.current?.click()}
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] transition ${
                          userAvatar.mode === "photo"
                            ? "bg-white/[0.14] font-medium text-white"
                            : "bg-white/[0.04] text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        <ImagePlus className="h-3 w-3" />
                        {userAvatar.photoDataUrl ? "Trocar foto" : "Enviar foto"}
                      </button>
                      <button
                        type="button"
                        onClick={() => updateUserAvatar({ mode: "initial" })}
                        className={`rounded-md px-2 py-0.5 text-[11px] transition ${
                          userAvatar.mode === "initial"
                            ? "bg-white/[0.14] font-medium text-white"
                            : "bg-white/[0.04] text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        Inicial
                      </button>
                      <input
                        ref={photoInputRef}
                        type="file"
                        accept="image/*"
                        onChange={(event) => void handleUserPhotoChange(event)}
                        className="hidden"
                      />
                    </div>
                    {photoError && <p className="mt-1 text-[10px] text-rose-300">{photoError}</p>}
                  </div>

                  <div>
                    <span className="text-[10px] font-medium text-zinc-400">Cor</span>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {MASCOT_COLORS.map((swatch) => (
                        <button
                          key={swatch.hex}
                          type="button"
                          title={swatch.label}
                          aria-label={`Seu avatar: cor ${swatch.label}`}
                          onClick={() => updateUserAvatar({ color: swatch.hex })}
                          className={`h-5 w-5 rounded-full transition ${
                            userAvatar.color.toLowerCase() === swatch.hex.toLowerCase()
                              ? "ring-2 ring-white ring-offset-2 ring-offset-[#111214]"
                              : "opacity-80 hover:opacity-100"
                          }`}
                          style={{ backgroundColor: swatch.hex }}
                        />
                      ))}
                    </div>
                  </div>

                  {userAvatar.mode === "mascot" && (
                    <>
                      <div>
                        <span className="text-[10px] font-medium text-zinc-400">Formato</span>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {MASCOT_SHAPES.map((shape) => (
                            <button
                              key={shape.id}
                              type="button"
                              onClick={() => updateUserAvatar({ shape: shape.id })}
                              className={`rounded-md px-2 py-0.5 text-[11px] transition ${
                                userAvatar.shape === shape.id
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
                              onClick={() => updateUserAvatar({ expression: expr.id })}
                              className={`rounded-md px-2 py-0.5 text-[11px] transition ${
                                userAvatar.expression === expr.id
                                  ? "bg-white/[0.14] font-medium text-white"
                                  : "bg-white/[0.04] text-zinc-400 hover:text-zinc-200"
                              }`}
                            >
                              {expr.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-[#111214] px-4 py-3">
              <div className="flex items-center gap-2.5">
                {soundPref.enabled ? (
                  <Bell className="h-4 w-4 text-teal-300" />
                ) : (
                  <BellOff className="h-4 w-4 text-zinc-500" />
                )}
                <div>
                  <div className="text-xs font-medium text-zinc-100">Aviso sonoro quando chegar sua vez de aprovar</div>
                  <div className="text-[11px] text-zinc-400">
                    Toca um alerta suave quando um trabalho ficar aguardando sua aprovação e pode repetir no intervalo
                    escolhido.
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => updateApprovalSoundPreference({ enabled: !soundPref.enabled })}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                    soundPref.enabled
                      ? "border-teal-500/35 bg-teal-500/15 text-teal-200"
                      : "border-white/[0.1] bg-[#1c1e22] text-zinc-400"
                  }`}
                >
                  {soundPref.enabled ? "Ativado" : "Desativado"}
                </button>

                <select
                  aria-label="Intervalo de repetição do aviso sonoro"
                  disabled={!soundPref.enabled}
                  value={soundPref.repeatMinutes}
                  onChange={(event) =>
                    updateApprovalSoundPreference({
                      repeatMinutes:
                        APPROVAL_SOUND_INTERVALS.find((option) => option.value === Number(event.target.value))?.value ??
                        soundPref.repeatMinutes,
                    })
                  }
                  className="rounded-lg border border-white/[0.1] bg-[#18191d] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-white/25 disabled:opacity-50"
                >
                  {APPROVAL_SOUND_INTERVALS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => playApprovalChime()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#1c1e22] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-[#25282e]"
                >
                  <Volume2 className="h-3.5 w-3.5" />
                  Testar som
                </button>
              </div>
            </div>
          </SettingsSection>

          <SettingsSection
            storageKey="reader-voice"
            icon={<AudioLines className="h-4 w-4 text-zinc-300" />}
            title="Leitura em voz"
            subtitle="Voz usada no botão Ouvir das respostas. Tudo roda no seu computador, sem internet depois de baixar."
          >
            <ReaderVoiceSettings />
          </SettingsSection>

          <SettingsSection
            storageKey="remote-control"
            icon={<Smartphone className="h-4 w-4 text-zinc-300" />}
            title="Remote Control"
            subtitle="Acompanhe e comande os trabalhos pelo celular enquanto este computador estiver ligado."
            collapsedSummary={<RemoteQuotaSummary />}
          >
            <RemoteControlSettings />
          </SettingsSection>

          <SettingsSection
            storageKey="job-view"
            icon={<LayoutList className="h-4 w-4 text-zinc-300" />}
            title="Tela do trabalho"
            subtitle="Escolha quanto aparece na tela de cada trabalho. Muda na hora, sem reiniciar."
          >
            <JobViewSettings />
          </SettingsSection>

          <SettingsSection
            storageKey="dictation"
            icon={<Mic className="h-4 w-4 text-zinc-300" />}
            title="Ditado por voz"
            subtitle="O que acontece quando você termina de falar pelo microfone da caixa de texto."
          >
            <DictationSettings />
          </SettingsSection>

          <SettingsSection
            storageKey="github"
            icon={
              <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.1] bg-[#111214] text-zinc-100">
                <GitHubMark className="h-5 w-5" />
              </span>
            }
            title="GitHub e repositórios"
            badge={
              <span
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
            }
            subtitle="Conecte seu GitHub para selecionar repositórios públicos ou privados em cada projeto/trabalho e permitir que o agente suba as atualizações da forma mais segura após sua aprovação."
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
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
                    onClick={() => copyUserCode(githubStatus.userCode ?? "")}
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
                    Nenhum repositório liberado ainda. Clique em{" "}
                    <strong className="text-zinc-300">Liberar repositórios</strong> para escolher quais repositórios
                    públicos ou privados o TunaBot pode acessar.
                  </p>
                )}
              </div>
            )}
          </SettingsSection>

          <SettingsSection
            storageKey="updates"
            title="Atualizações automáticas do TunaBot"
            badge={
              updateState && (
                <span className="rounded-md bg-white/[0.05] px-2 py-0.5 font-mono text-[11px] text-zinc-300">
                  v{updateState.currentVersion}
                </span>
              )
            }
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-xs leading-relaxed text-zinc-400">
                  {updateState?.phase === "ready-to-install"
                    ? `Atualização v${updateState.latestVersion} já baixada em segundo plano e pronta para instalar (preservando o ícone na barra de tarefas).`
                    : updateState?.phase === "available"
                      ? `Nova versão v${updateState.latestVersion} encontrada no GitHub. Você escolhe se quer baixar e instalar agora.`
                      : updateState?.phase === "downloading"
                        ? `Baixando atualização v${updateState.latestVersion} em segundo plano${updateState.downloadPercent !== null ? ` (${updateState.downloadPercent}%)` : "..."}`
                        : updateState?.phase === "installing"
                          ? `Aplicando atualização v${updateState.latestVersion} e reiniciando...`
                          : updateState?.phase === "up-to-date"
                            ? `Você já está na versão mais recente (v${updateState.latestVersion ?? updateState.currentVersion}).`
                            : updateState?.phase === "checking"
                              ? "Consultando lançamentos no GitHub..."
                              : updateState?.phase === "error"
                                ? (updateState.error ?? "Não foi possível verificar atualizações.")
                                : "O TunaBot verifica automaticamente novas versões no GitHub, baixa em segundo plano e avisa quando estiver pronto para instalar."}
                </p>
                {(updateState?.phase === "downloading" || updateState?.phase === "installing") && (
                  <div className="mt-2.5 h-1.5 w-full max-w-sm overflow-hidden rounded-full bg-white/10">
                    <div
                      className={`h-full rounded-full bg-blue-400 transition-all ${updateState.phase === "installing" ? "animate-pulse" : ""}`}
                      style={{
                        width: `${updateState.phase === "installing" ? 100 : Math.max(4, updateState.downloadPercent ?? 0)}%`,
                      }}
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {(updateState?.phase === "available" || updateState?.phase === "ready-to-install") &&
                  onInstallUpdate && (
                    <button
                      type="button"
                      onClick={onInstallUpdate}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#f3f4f6] px-3.5 py-2 text-xs font-semibold text-[#111214] transition hover:bg-white"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {updateState.phase === "ready-to-install"
                        ? `Instalar atualização v${updateState.latestVersion}`
                        : `Baixar e instalar v${updateState.latestVersion}`}
                    </button>
                  )}
                {onCheckForUpdates && (
                  <button
                    type="button"
                    disabled={
                      updateState?.phase === "checking" ||
                      updateState?.phase === "downloading" ||
                      updateState?.phase === "installing"
                    }
                    onClick={onCheckForUpdates}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#1c1e22] px-3 py-2 text-xs font-medium text-zinc-200 transition hover:bg-[#25282e] disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${updateState?.phase === "checking" ? "animate-spin" : ""}`} />
                    Verificar atualizações
                  </button>
                )}
              </div>
            </div>
          </SettingsSection>

          <SettingsSection
            storageKey="release-notes"
            icon={<Sparkles className="h-4 w-4 text-zinc-300" />}
            title="Novidades"
            subtitle="O que mudou em cada versão do TunaBot, em poucas palavras."
          >
            <ReleaseNotesSettings currentVersion={updateState?.currentVersion ?? null} />
          </SettingsSection>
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

function ProviderConnectionChips({ providers }: { providers: ProviderQuotaSummary[] }) {
  return providers.map((provider) => {
    const pending = provider.state === "checking" || provider.state === "not-started";
    const label = provider.off
      ? "desativado"
      : provider.available
        ? "conectado"
        : pending
          ? "verificando"
          : provider.state === "sign-in-required"
            ? "precisa entrar"
            : "não conectado";
    return (
      <span
        key={provider.id}
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
          provider.available
            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
            : provider.state === "sign-in-required"
              ? "border-amber-500/30 bg-amber-500/10 text-amber-200"
              : "border-white/[0.1] bg-white/[0.04] text-zinc-400"
        }`}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            provider.available
              ? "bg-emerald-400"
              : provider.state === "sign-in-required"
                ? "bg-amber-400"
                : "bg-zinc-500"
          }`}
        />
        {provider.name} · {label}
      </span>
    );
  });
}
