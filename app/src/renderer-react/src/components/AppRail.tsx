import { FolderKanban, Plus, Settings } from "lucide-react";
import {
  type CoreProviderId,
  type ProviderQuotaSummary,
  providerStateLabel,
  quotaToneColor,
  windowRingCaption,
} from "../lib/providers-api";
import { AgentAvatar, ProviderBrandLogo, QuotaRing } from "./AgentAvatar";

interface AppRailProps {
  activeSection: "workspace" | "providers";
  providers: ProviderQuotaSummary[];
  onOpenWorkspace: () => void;
  onOpenProviders: (focus?: CoreProviderId) => void;
  onCreateJob: () => void;
  onHoverProviderRing?: () => void;
}

export function AppRail({
  activeSection,
  providers,
  onOpenWorkspace,
  onOpenProviders,
  onCreateJob,
  onHoverProviderRing,
}: AppRailProps) {
  return (
    <nav
      aria-label="Navegação principal"
      className="relative z-30 flex w-14 shrink-0 flex-col items-center justify-between border-r border-white/[0.07] bg-[#0e0f11] py-3"
    >
      <div className="flex flex-col items-center gap-2">
        <button
          type="button"
          onClick={onOpenWorkspace}
          title="ReactBot — Projetos e Trabalhos"
          className="rounded-xl p-1 transition hover:bg-white/[0.06]"
        >
          <AgentAvatar agent="reactbot" size={32} />
        </button>

        <div className="my-1 h-px w-6 bg-white/[0.08]" />

        <button
          type="button"
          onClick={onOpenWorkspace}
          title="Projetos e Trabalhos"
          className={`flex h-9 w-9 items-center justify-center rounded-xl transition ${
            activeSection === "workspace"
              ? "bg-white/[0.11] text-white"
              : "text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200"
          }`}
        >
          <FolderKanban className="h-[18px] w-[18px]" strokeWidth={1.6} />
        </button>

        <button
          type="button"
          onClick={onCreateJob}
          title="Novo trabalho"
          className="flex h-9 w-9 items-center justify-center rounded-xl text-zinc-400 transition hover:bg-white/[0.06] hover:text-white"
        >
          <Plus className="h-[18px] w-[18px]" strokeWidth={1.75} />
        </button>

        <button
          type="button"
          onClick={() => onOpenProviders()}
          title="Configurações (GitHub, GPT, Claude, Antigravity, Avatares e Som)"
          className={`flex h-9 w-9 items-center justify-center rounded-xl transition ${
            activeSection === "providers"
              ? "bg-white/[0.11] text-white"
              : "text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200"
          }`}
        >
          <Settings className="h-[18px] w-[18px]" strokeWidth={1.6} />
        </button>
      </div>

      <div className="flex flex-col items-center gap-2.5 pb-1">
        {providers.map((provider) => {
          const firstWin = provider.ringWindows[0] ?? null;
          const secondWin = provider.ringWindows[1] ?? null;
          const hasExhausted = provider.windows.some((win) => win.remainingPercent <= 0);
          const statusBadge = hasExhausted
            ? { label: "Sem franquia", className: "border-rose-500/35 bg-rose-500/15 text-rose-200" }
            : provider.available
              ? { label: "Conectado", className: "border-emerald-500/30 bg-emerald-500/12 text-emerald-200" }
              : provider.state === "sign-in-required"
                ? { label: "Fazer login", className: "border-amber-500/35 bg-amber-500/12 text-amber-200" }
                : {
                    label: providerStateLabel(provider),
                    className: "border-white/[0.12] bg-white/[0.05] text-zinc-300",
                  };
          const summaryText =
            provider.windows.length > 0
              ? provider.windows
                  .map(
                    (win) =>
                      `${win.shortLabel}: ${win.remainingPercent}% restante${win.resetText ? ` (renova ${win.resetText})` : ""}`,
                  )
                  .join(" · ")
              : providerStateLabel(provider);
          return (
            <button
              key={provider.id}
              type="button"
              onClick={() => onOpenProviders(provider.id)}
              onMouseEnter={() => onHoverProviderRing?.()}
              onFocus={() => onHoverProviderRing?.()}
              aria-label={`${provider.name} · ${summaryText}`}
              className="group relative flex h-10 w-10 items-center justify-center rounded-xl transition hover:bg-white/[0.07] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
            >
              <QuotaRing
                percentRemaining={firstWin ? firstWin.remainingPercent : provider.remainingPercent}
                secondaryPercentRemaining={secondWin ? secondWin.remainingPercent : null}
                color={firstWin ? quotaToneColor(firstWin.remainingPercent, provider.accentHex) : provider.accentHex}
                secondaryColor={
                  secondWin ? quotaToneColor(secondWin.remainingPercent, provider.accentHex) : provider.accentHex
                }
                available={provider.available}
                size={36}
                strokeWidth={2.25}
                center={
                  <ProviderBrandLogo
                    provider={provider.id}
                    size={13}
                    className={provider.available ? "text-zinc-100" : "text-zinc-500"}
                  />
                }
              />

              <div
                role="tooltip"
                className="pointer-events-none invisible absolute bottom-0 left-[calc(100%+10px)] z-50 w-64 -translate-x-1 rounded-2xl border border-white/[0.12] bg-[#16181d]/95 p-3 text-left opacity-0 shadow-2xl shadow-black/70 backdrop-blur-md transition-all duration-150 group-hover:visible group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:visible group-focus-visible:translate-x-0 group-focus-visible:opacity-100"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.05]"
                      style={{ color: provider.accentHex }}
                    >
                      <ProviderBrandLogo provider={provider.id} size={13} className="text-current" />
                    </span>
                    <span className="truncate text-xs font-semibold text-zinc-100">{provider.name}</span>
                  </div>
                  <span
                    className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusBadge.className}`}
                  >
                    {statusBadge.label}
                  </span>
                </div>

                {firstWin && secondWin && (
                  <p className="mt-1.5 text-[10px] text-zinc-400">
                    Anel interno: <span className="text-zinc-200">{windowRingCaption(firstWin)}</span> · externo:{" "}
                    <span className="text-zinc-200">{windowRingCaption(secondWin)}</span>
                  </p>
                )}

                <div className="mt-2.5 border-t border-white/[0.07] pt-2.5">
                  {provider.windows.length > 0 ? (
                    <div className="space-y-2.5">
                      {provider.windows.map((win) => {
                        const tone = quotaToneColor(win.remainingPercent, provider.accentHex);
                        const depleted = win.remainingPercent <= 0;
                        return (
                          <div key={win.key}>
                            <div className="flex items-baseline justify-between gap-2 text-[11px]">
                              <span className="truncate font-medium text-zinc-200">{win.label}</span>
                              <span
                                className={`shrink-0 font-mono text-[11px] font-semibold ${
                                  depleted ? "text-rose-300" : "text-zinc-100"
                                }`}
                              >
                                {depleted ? "0% · esgotada" : `${win.remainingPercent}% livre`}
                              </span>
                            </div>
                            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                              <div
                                className="h-full rounded-full transition-all"
                                style={{ width: `${win.remainingPercent}%`, backgroundColor: tone }}
                              />
                            </div>
                            {win.resetText && <p className="mt-1 text-[10px] text-zinc-400">Renova {win.resetText}</p>}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-[11px] leading-relaxed text-zinc-400">
                      {provider.available
                        ? "Conectado, aguardando a leitura das janelas de franquia."
                        : provider.state === "checking" || provider.state === "not-started"
                          ? "Verificando conexão e consultando franquia..."
                          : "Clique para conectar sua conta e acompanhar a franquia."}
                    </p>
                  )}
                </div>

                <p className="mt-2.5 border-t border-white/[0.06] pt-2 text-[10px] text-zinc-500">
                  Clique para abrir configurações e atualizar
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
