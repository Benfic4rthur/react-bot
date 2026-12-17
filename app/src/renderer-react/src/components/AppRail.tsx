import { FolderKanban, Plus, Settings } from "lucide-react";
import {
  type CoreProviderId,
  type ProviderQuotaSummary,
  providerStateLabel,
  quotaToneColor,
} from "../lib/providers-api";
import { AgentAvatar, ProviderBrandLogo, QuotaRing } from "./AgentAvatar";

interface AppRailProps {
  activeSection: "workspace" | "providers";
  providers: ProviderQuotaSummary[];
  onOpenWorkspace: () => void;
  onOpenProviders: (focus?: CoreProviderId) => void;
  onCreateJob: () => void;
}

export function AppRail({ activeSection, providers, onOpenWorkspace, onOpenProviders, onCreateJob }: AppRailProps) {
  return (
    <nav
      aria-label="Navegação principal"
      className="flex w-14 shrink-0 flex-col items-center justify-between border-r border-white/[0.07] bg-[#0e0f11] py-3"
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
          data-testid="rail-workspace-button"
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
          data-testid="rail-new-job-button"
          className="flex h-9 w-9 items-center justify-center rounded-xl text-zinc-400 transition hover:bg-white/[0.06] hover:text-white"
        >
          <Plus className="h-[18px] w-[18px]" strokeWidth={1.75} />
        </button>

        <button
          type="button"
          onClick={() => onOpenProviders()}
          title="Configurações (GitHub, GPT, Claude, Antigravity, Avatares e Som)"
          data-testid="rail-providers-button"
          className={`flex h-9 w-9 items-center justify-center rounded-xl transition ${
            activeSection === "providers"
              ? "bg-white/[0.11] text-white"
              : "text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200"
          }`}
        >
          <Settings className="h-[18px] w-[18px]" strokeWidth={1.6} />
        </button>
      </div>

      <div className="flex flex-col items-center gap-2.5 pb-1" data-testid="rail-quota-rings">
        {providers.map((provider) => {
          const firstWin = provider.ringWindows[0] ?? null;
          const secondWin = provider.ringWindows[1] ?? null;
          const tooltipLines =
            provider.windows.length > 0
              ? provider.windows
                  .slice(0, 3)
                  .map(
                    (win) =>
                      `${win.shortLabel}: ${win.remainingPercent}% livre${win.resetText ? ` (${win.resetText})` : ""}`,
                  )
                  .join(" · ")
              : providerStateLabel(provider);
          return (
            <button
              key={provider.id}
              type="button"
              onClick={() => onOpenProviders(provider.id)}
              title={`${provider.name} · ${tooltipLines}`}
              data-testid={`quota-ring-${provider.id}`}
              className="group relative flex h-10 w-10 items-center justify-center rounded-xl transition hover:bg-white/[0.07]"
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
            </button>
          );
        })}
      </div>
    </nav>
  );
}
