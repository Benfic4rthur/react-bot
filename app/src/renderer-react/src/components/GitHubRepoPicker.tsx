import { Check, ChevronDown, ExternalLink, Globe, Lock, RefreshCw, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { GitHubConnectorRepository, GitHubConnectorStatus } from "../lib/github-api";

interface GitHubRepoPickerProps {
  value: string | null;
  valuePrivate: boolean | null;
  githubStatus: GitHubConnectorStatus;
  repositories: GitHubConnectorRepository[];
  loadingRepos?: boolean;
  disabled?: boolean;
  compact?: boolean;
  onSelect: (repoFullName: string | null, repoPrivate: boolean | null) => void;
  onRefreshRepos?: () => void;
  onOpenGitHubSettings?: () => void;
  onOpenRepo?: (repoFullName: string) => void;
  locked?: boolean;
}

export function GitHubRepoPicker({
  value,
  valuePrivate,
  githubStatus,
  repositories,
  loadingRepos = false,
  disabled = false,
  compact = false,
  onSelect,
  onRefreshRepos,
  onOpenGitHubSettings,
  onOpenRepo,
  locked = false,
}: GitHubRepoPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handleOutsideClick(event: MouseEvent) {
      const target = event.target instanceof Node ? event.target : null;
      if (containerRef.current && !containerRef.current.contains(target)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [open]);

  const matchedRepo = useMemo(
    () => (value ? (repositories.find((repo) => repo.fullName.toLowerCase() === value.toLowerCase()) ?? null) : null),
    [value, repositories],
  );
  const effectivePrivate = matchedRepo ? matchedRepo.private : valuePrivate;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return repositories;
    return repositories.filter((repo) => repo.fullName.toLowerCase().includes(q));
  }, [repositories, query]);

  const isConnected = githubStatus.state === "connected";

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next && isConnected && repositories.length === 0) {
            onRefreshRepos?.();
          }
        }}
        className={`inline-flex items-center justify-between gap-2 rounded-lg border border-white/[0.1] bg-[#16171a] text-left text-xs text-zinc-200 transition hover:border-white/20 hover:bg-[#1e2025] disabled:opacity-50 ${
          compact ? "px-2.5 py-1.5" : "w-full px-3 py-2"
        }`}
      >
        <span className="flex min-w-0 items-center gap-2">
          <GitHubMark className="h-3.5 w-3.5 shrink-0 text-zinc-300" />
          {value ? (
            <>
              <span className="truncate font-mono text-[11px] text-zinc-100">{value}</span>
              {effectivePrivate !== null && (
                <span
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                    effectivePrivate
                      ? "border border-amber-500/30 bg-amber-500/10 text-amber-200"
                      : "border border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                  }`}
                >
                  {effectivePrivate ? <Lock className="h-2.5 w-2.5" /> : <Globe className="h-2.5 w-2.5" />}
                  {effectivePrivate ? "Privado" : "Público"}
                </span>
              )}
            </>
          ) : (
            <span className="truncate text-zinc-400">
              {isConnected ? "Selecionar repositório GitHub (opcional)" : "GitHub não conectado"}
            </span>
          )}
        </span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
      </button>

      {open && (
        <div className="absolute left-0 z-40 mt-1.5 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-white/[0.12] bg-[#16171b] p-2.5 shadow-2xl">
          {value && onOpenRepo && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenRepo(value);
              }}
              className="mb-2 flex w-full items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-200 transition hover:bg-white/[0.05]"
            >
              <ExternalLink className="h-3.5 w-3.5 text-zinc-400" />
              Abrir no navegador
            </button>
          )}
          {locked ? (
            <p className="px-2.5 pb-1.5 text-xs leading-relaxed text-zinc-400">
              Dá para trocar o repositório quando os agentes pararem.
            </p>
          ) : !isConnected ? (
            <div className="space-y-2.5 p-1.5">
              <p className="text-xs leading-relaxed text-zinc-300">
                Conecte sua conta do GitHub para listar todos os seus repositórios públicos e privados e permitir que o
                agente envie as atualizações após sua aprovação.
              </p>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenGitHubSettings?.();
                }}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#f3f4f6] px-3 py-1.5 text-xs font-medium text-[#111214] transition hover:bg-white"
              >
                <GitHubMark className="h-3.5 w-3.5" />
                Conectar GitHub nas configurações
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                  <input
                    type="text"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Buscar repositório público ou privado..."
                    className="w-full rounded-lg border border-white/[0.08] bg-[#111214] py-1.5 pr-2.5 pl-8 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-white/25"
                  />
                </div>
                {onRefreshRepos && (
                  <button
                    type="button"
                    onClick={onRefreshRepos}
                    disabled={loadingRepos}
                    title="Atualizar lista de repositórios"
                    className="rounded-lg border border-white/[0.08] bg-[#111214] p-1.5 text-zinc-400 transition hover:text-zinc-100 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loadingRepos ? "animate-spin" : ""}`} />
                  </button>
                )}
              </div>

              <div className="max-h-56 space-y-0.5 overflow-y-auto pr-0.5">
                <button
                  type="button"
                  onClick={() => {
                    onSelect(null, null);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                    value === null
                      ? "bg-white/[0.08] text-zinc-100"
                      : "text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-200"
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <X className="h-3 w-3" />
                    Sem repositório GitHub (apenas local)
                  </span>
                  {value === null && <Check className="h-3.5 w-3.5 text-emerald-400" />}
                </button>

                {filtered.length === 0 ? (
                  <div className="px-2.5 py-3 text-center text-[11px] text-zinc-500">
                    {loadingRepos
                      ? "Carregando repositórios do GitHub..."
                      : repositories.length === 0
                        ? "Nenhum repositório liberado ainda. Clique em Gerenciar repositórios nas configurações do GitHub."
                        : "Nenhum repositório encontrado para essa busca."}
                  </div>
                ) : (
                  filtered.map((repo) => {
                    const selected = value?.toLowerCase() === repo.fullName.toLowerCase();
                    return (
                      <button
                        key={repo.fullName}
                        type="button"
                        onClick={() => {
                          onSelect(repo.fullName, repo.private);
                          setOpen(false);
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                          selected ? "bg-white/[0.1] text-white" : "text-zinc-200 hover:bg-white/[0.05]"
                        }`}
                      >
                        <span className="min-w-0 truncate font-mono text-[11px]">{repo.fullName}</span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                              repo.private
                                ? "border border-amber-500/30 bg-amber-500/10 text-amber-200"
                                : "border border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                            }`}
                          >
                            {repo.private ? <Lock className="h-2.5 w-2.5" /> : <Globe className="h-2.5 w-2.5" />}
                            {repo.private ? "Privado" : "Público"}
                          </span>
                          {selected && <Check className="h-3.5 w-3.5 text-emerald-400" />}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>

              {onOpenGitHubSettings && (
                <div className="border-t border-white/[0.07] pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onOpenGitHubSettings();
                    }}
                    className="w-full rounded-lg px-2 py-1 text-left text-[11px] text-zinc-400 transition hover:bg-white/[0.05] hover:text-zinc-200"
                  >
                    Gerenciar conta e permissões de repositórios no GitHub →
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function GitHubMark({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.68-1.28-1.68-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.71 1.26 3.37.96.1-.75.4-1.26.73-1.55-2.56-.29-5.25-1.28-5.25-5.7 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11.1 11.1 0 0 1 5.79 0c2.21-1.49 3.18-1.18 3.18-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.43-2.69 5.41-5.26 5.69.41.36.78 1.06.78 2.14 0 1.55-.01 2.8-.01 3.18 0 .31.21.68.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
    </svg>
  );
}
