import type { DownloadableProviderId } from "@openbot/contracts/ipc";
import type { JobProviderAvailability, JobRoleAssignments } from "@openbot/contracts/ipc-jobs";
import { Download, LogIn, LogOut, Power, RefreshCw } from "lucide-react";
import {
  type CoreProviderId,
  type ProviderQuotaSummary,
  providerStateLabel,
  quotaToneColor,
} from "../lib/providers-api";
import { AgentAvatar, QuotaRing } from "./AgentAvatar";
import { AgentRoleConfig } from "./AgentRoleConfig";

interface ProvidersPanelProps {
  providers: ProviderQuotaSummary[];
  roleProviderAvailability: JobProviderAvailability[];
  defaultRoleAssignments: JobRoleAssignments;
  focusedProvider: CoreProviderId | null;
  busyProvider: CoreProviderId | "refresh" | "roles" | null;
  onRefresh: () => void;
  onConnect: (provider: CoreProviderId) => void;
  onToggleOn: (provider: CoreProviderId, on: boolean) => void;
  onSignOut: (provider: CoreProviderId) => void;
  onDownload: (provider: DownloadableProviderId) => void;
  onSaveDefaultRoles: (next: JobRoleAssignments) => void;
}

export function ProvidersPanel({
  providers,
  roleProviderAvailability,
  defaultRoleAssignments,
  focusedProvider,
  busyProvider,
  onRefresh,
  onConnect,
  onToggleOn,
  onSignOut,
  onDownload,
  onSaveDefaultRoles,
}: ProvidersPanelProps) {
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
