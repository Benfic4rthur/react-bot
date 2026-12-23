import type {
  JobDeliverableAction,
  JobDeliverableStatus,
  LaunchJobDeliverableResult,
} from "@openbot/contracts/ipc-jobs";
import { ChevronDown, Download, ExternalLink, Globe, Loader2, Monitor, Play, RefreshCw } from "lucide-react";

interface JobDeliverableCardProps {
  status: JobDeliverableStatus | null;
  loading: boolean;
  launchingAction: JobDeliverableAction | null;
  feedback: LaunchJobDeliverableResult | null;
  open?: boolean;
  onToggle?: () => void;
  onRefresh: () => void;
  onLaunch: (action: JobDeliverableAction) => void;
  onConfigureUpdates?: () => void;
}

export function JobDeliverableCard({
  status,
  loading,
  launchingAction,
  feedback,
  open = true,
  onToggle,
  onRefresh,
  onLaunch,
  onConfigureUpdates,
}: JobDeliverableCardProps) {
  if (!status || status.kind === "unknown") return null;

  const isDesktop = status.kind === "desktop_app";
  const isBusy = launchingAction !== null;

  return (
    <section aria-label="Aplicação entregue" className="rounded-2xl border border-white/[0.07] bg-[#17181c] p-3.5">
      <div className="flex items-center justify-between gap-2">
        {onToggle ? (
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            aria-controls="details-deliverable-panel"
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
          >
            {isDesktop ? (
              <Monitor className="h-3.5 w-3.5 shrink-0 text-sky-300" />
            ) : (
              <Globe className="h-3.5 w-3.5 shrink-0 text-teal-300" />
            )}
            <span className="truncate text-xs font-medium text-zinc-200">
              {isDesktop ? "Aplicativo Windows" : "Site / Aplicação Web"}
            </span>
            {!open && (
              <span
                className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${
                  isDesktop
                    ? status.installed
                      ? "border-emerald-400/30 bg-emerald-500/15 text-emerald-200"
                      : "border-amber-400/30 bg-amber-500/15 text-amber-200"
                    : "border-emerald-400/30 bg-emerald-500/15 text-emerald-200"
                }`}
              >
                {isDesktop ? (status.installed ? "Instalado" : "Não instalado") : "Web"}
              </span>
            )}
          </button>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {isDesktop ? (
              <Monitor className="h-3.5 w-3.5 shrink-0 text-sky-300" />
            ) : (
              <Globe className="h-3.5 w-3.5 shrink-0 text-teal-300" />
            )}
            <h3 className="truncate text-xs font-medium text-zinc-200">
              {isDesktop ? "Aplicativo Windows" : "Site / Aplicação Web"}
            </h3>
          </div>
        )}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading || isBusy}
            aria-label="Atualizar status da aplicação"
            title="Verificar novamente se o aplicativo está instalado ou pronto"
            className="rounded-md p-1 text-zinc-400 transition hover:bg-white/[0.06] hover:text-zinc-100 disabled:opacity-40"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
          </button>
          {onToggle && (
            <button
              type="button"
              onClick={onToggle}
              aria-expanded={open}
              aria-label={open ? "Recolher aplicação entregue" : "Expandir aplicação entregue"}
              className="rounded-md p-1 text-zinc-400 transition hover:bg-white/[0.06] hover:text-zinc-100"
            >
              <ChevronDown className={`h-3.5 w-3.5 transition-transform duration-150 ${open ? "rotate-180" : ""}`} />
            </button>
          )}
        </div>
      </div>

      {open && (
        <div id="details-deliverable-panel" className="mt-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-xs font-semibold text-zinc-100">{status.name}</span>
            {isDesktop ? (
              status.installed ? (
                <span className="rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-200">
                  Instalado no Windows
                </span>
              ) : (
                <span className="rounded-full border border-amber-400/30 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-200">
                  Não instalado
                </span>
              )
            ) : status.githubPagesUrl || status.webUrl ? (
              <span className="rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-200">
                Pronto para abrir
              </span>
            ) : (
              <span className="rounded-full border border-sky-400/30 bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-200">
                Prévia local
              </span>
            )}
          </div>

          <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-400">{status.summary}</p>

          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {isDesktop && status.installed && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onLaunch("open_installed")}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-400 px-2.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-sky-300 disabled:opacity-50"
              >
                {launchingAction === "open_installed" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                Abrir aplicativo
              </button>
            )}

            {isDesktop && status.installerPath && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onLaunch("run_installer")}
                className={
                  status.installed && !status.updateVersion
                    ? "inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#202228] px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-[#2a2d35] disabled:opacity-50"
                    : "inline-flex items-center gap-1.5 rounded-lg bg-amber-300 px-2.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-amber-200 disabled:opacity-50"
                }
              >
                {launchingAction === "run_installer" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                {status.updateVersion
                  ? `Atualizar programa (${status.updateVersion})`
                  : status.installed
                    ? "Reinstalar (.exe)"
                    : "Instalar (.exe)"}
              </button>
            )}

            {isDesktop && !status.installed && status.unpackedExecutablePath && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onLaunch("open_unpacked")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#202228] px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-[#2a2d35] disabled:opacity-50"
              >
                {launchingAction === "open_unpacked" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                Testar compilado
              </button>
            )}

            {!isDesktop && (status.githubPagesUrl || status.webUrl) && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onLaunch("open_web")}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-300 px-2.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-teal-200 disabled:opacity-50"
              >
                {launchingAction === "open_web" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ExternalLink className="h-3.5 w-3.5" />
                )}
                {status.githubPagesUrl ? "Abrir no GitHub Pages" : "Abrir site"}
              </button>
            )}

            {!isDesktop && status.canStartLocalDev && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onLaunch("start_local_web")}
                className={
                  status.githubPagesUrl || status.webUrl
                    ? "inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#202228] px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-[#2a2d35] disabled:opacity-50"
                    : "inline-flex items-center gap-1.5 rounded-lg bg-teal-300 px-2.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-teal-200 disabled:opacity-50"
                }
              >
                {launchingAction === "start_local_web" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                Abrir prévia local
              </button>
            )}
          </div>

          {status.privateUpdatesRepo && onConfigureUpdates && (
            <div className="mt-3 border-t border-white/[0.07] pt-3">
              <p className="text-[11px] leading-relaxed text-zinc-300">
                O repositório é privado, então quem instalar este programa não recebe as versões novas sozinho.
              </p>
              <button
                type="button"
                onClick={onConfigureUpdates}
                className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#202228] px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-[#2a2d35]"
              >
                Ver o passo a passo
              </button>
            </div>
          )}

          {feedback && (
            <p
              className={`mt-2 text-[11px] leading-snug ${
                feedback.outcome === "failed" || feedback.outcome === "missing" ? "text-amber-300" : "text-emerald-300"
              }`}
            >
              {feedback.message}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
