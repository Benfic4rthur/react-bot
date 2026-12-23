import { Check, Copy, ExternalLink, Loader2, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { resolveDesktopJobsApi } from "../lib/jobs-api";
import {
  agentRequest,
  CHECK_MESSAGES,
  deliveryCode,
  readPrivateUpdates,
  savePrivateUpdates,
} from "../lib/private-updates";
import type { LinkOpener } from "./MarkdownMessage";

interface PrivateUpdatesDialogProps {
  repoFullName: string;
  onOpenLink: LinkOpener;
  onUseRequest: ((text: string) => void) | null;
  onClose: () => void;
}

const SMALL_BUTTON =
  "inline-flex items-center gap-1.5 rounded-lg border border-white/[0.14] bg-[#1d1f24] px-3 py-1.5 text-xs font-medium text-zinc-100 transition hover:bg-[#262930]";
const MAIN_BUTTON =
  "inline-flex items-center gap-1.5 rounded-lg bg-sky-300 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-sky-200 disabled:opacity-50";

export function PrivateUpdatesDialog({ repoFullName, onOpenLink, onUseRequest, onClose }: PrivateUpdatesDialogProps) {
  const [progress, setProgress] = useState(() => readPrivateUpdates(repoFullName));
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const repo = repoFullName.split("/")[1] ?? repoFullName;

  const update = (change: Partial<typeof progress>) => {
    const next = { ...progress, ...change };
    setProgress(next);
    savePrivateUpdates(repoFullName, next);
  };

  async function check() {
    const api = resolveDesktopJobsApi();
    if (!api?.checkUpdateFeed) return;
    setChecking(true);
    setProblem(null);
    try {
      const answer = await api.checkUpdateFeed({ address: progress.address.trim(), code: progress.code, repoFullName });
      if (answer.result === "ready") update({ feedUrl: answer.feedUrl, step: 5 });
      else setProblem(CHECK_MESSAGES[answer.result]);
    } catch {
      setProblem(CHECK_MESSAGES.unreachable);
    } finally {
      setChecking(false);
    }
  }

  const steps: { title: string; body: ReactNode; next?: ReactNode }[] = [
    {
      title: "Criar uma conta grátis no Cloudflare",
      body: (
        <>
          <p>
            É ele que vai entregar as versões, sem abrir o código para ninguém. O plano grátis basta. Se já tem conta,
            só entre nela.
          </p>
          <LinkButton label="Abrir o Cloudflare" url="https://dash.cloudflare.com/sign-up" onOpen={onOpenLink} />
        </>
      ),
    },
    {
      title: "Colar o código no Cloudflare",
      body: (
        <>
          <Clicks>
            <li>
              Abra os Workers, clique em <Name>Create application</Name> e escolha <Name>Hello World</Name>.
            </li>
            <li>
              Clique em <Name>Deploy</Name> e depois em <Name>Edit code</Name>.
            </li>
            <li>
              Copie o código abaixo, apague tudo o que estiver lá e cole. Clique em <Name>Deploy</Name> de novo.
            </li>
          </Clicks>
          <div className="mt-3 flex flex-wrap gap-2">
            <LinkButton
              label="Abrir os Workers"
              url="https://dash.cloudflare.com/?to=/:account/workers-and-pages"
              onOpen={onOpenLink}
            />
            <CopyButton label="Copiar o código" text={deliveryCode(progress.code, repoFullName)} />
          </div>
        </>
      ),
    },
    {
      title: "Criar a chave no GitHub",
      body: (
        <>
          <p>Ela só permite ler este repositório.</p>
          <Clicks>
            <li>
              Em <Name>Token name</Name>, escreva <Name>atualizacoes</Name>.
            </li>
            <li>
              Em <Name>Expiration</Name>, escolha <Name>No expiration</Name>. Com prazo, a atualização para quando a
              chave vencer.
            </li>
            <li>
              Em <Name>Repository access</Name>, marque <Name>Only select repositories</Name> e escolha{" "}
              <Name>{repo}</Name>.
            </li>
            <li>
              Em <Name>Permissions</Name>, adicione <Name>Contents</Name> e deixe em <Name>Read-only</Name>.
            </li>
            <li>
              Clique em <Name>Generate token</Name> e copie a chave. Ela só aparece uma vez.
            </li>
          </Clicks>
          <LinkButton
            label="Abrir o GitHub"
            url="https://github.com/settings/personal-access-tokens/new"
            onOpen={onOpenLink}
          />
        </>
      ),
    },
    {
      title: "Guardar a chave no Cloudflare",
      body: (
        <>
          <Clicks>
            <li>
              No Worker que você criou, abra <Name>Settings</Name> e procure <Name>Variables and Secrets</Name>.
            </li>
            <li>
              Clique em <Name>Add</Name> e escolha o tipo <Name>Secret</Name>.
            </li>
            <li>
              No nome, escreva <Name>GITHUB_TOKEN</Name>. No valor, cole a chave.
            </li>
            <li>
              Clique em <Name>Deploy</Name>.
            </li>
          </Clicks>
          <p className="mt-2 text-amber-200">
            Cole a chave só no Cloudflare. Não mande para ninguém nem cole aqui no TunaBot.
          </p>
        </>
      ),
    },
    {
      title: "Testar o endereço",
      body: (
        <>
          <p>No Cloudflare, copie o endereço do Worker, que termina com workers.dev, e cole aqui.</p>
          <input
            type="url"
            aria-label="Endereço do Worker"
            value={progress.address}
            onChange={(event) => update({ address: event.target.value })}
            placeholder="https://nome.sua-conta.workers.dev"
            className="mt-2 h-10 w-full rounded-xl border border-white/[0.1] bg-[#111214] px-3.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-white/25 focus:outline-none"
          />
          {problem && (
            <p role="alert" className="mt-2 text-amber-200">
              {problem}
            </p>
          )}
        </>
      ),
      next: (
        <button
          type="button"
          disabled={checking || !progress.address.trim()}
          onClick={() => void check()}
          className={MAIN_BUTTON}
        >
          {checking && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {checking ? "Testando" : "Testar"}
        </button>
      ),
    },
    {
      title: "Colocar no programa",
      body: (
        <>
          <p className="text-emerald-300">{CHECK_MESSAGES.ready}</p>
          <p className="mt-1.5">
            Falta o agente colocar esse endereço no programa. O pedido já está escrito: é só conferir e enviar.
          </p>
          <p className="mt-1.5">
            A primeira versão com isso precisa ser instalada à mão. Das próximas em diante, quem já tem o programa
            recebe sozinho.
          </p>
        </>
      ),
      next: progress.feedUrl ? (
        <>
          <CopyButton label="Copiar o pedido" text={agentRequest(progress.feedUrl)} />
          {onUseRequest && (
            <button
              type="button"
              onClick={() => progress.feedUrl && onUseRequest(agentRequest(progress.feedUrl))}
              className={MAIN_BUTTON}
            >
              Colocar o pedido na conversa
            </button>
          )}
        </>
      ) : null,
    },
  ];
  const current = Math.min(progress.step, progress.feedUrl ? 5 : 4);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        tabIndex={-1}
        aria-label="Fechar o passo a passo"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/70 backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="private-updates-title"
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
        }}
        className="relative flex max-h-full w-full max-w-xl flex-col rounded-2xl border border-white/[0.12] bg-[#16171b] shadow-2xl"
      >
        <header className="flex items-start justify-between gap-3 border-b border-white/[0.07] p-5">
          <div>
            <h2 id="private-updates-title" className="text-sm font-semibold text-zinc-100">
              Atualização automática com repositório privado
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-zinc-400">
              Você faz isso uma vez neste projeto. Pode fechar no meio e continuar depois.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="rounded-lg p-1 text-zinc-500 transition hover:bg-white/[0.06] hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </header>
        <ol className="min-h-0 space-y-1 overflow-y-auto p-3">
          {steps.map((step, index) => {
            const done = index < current;
            const reachable = index <= current;
            return (
              <li key={step.title} className={`rounded-xl p-2.5 ${index === current ? "bg-white/[0.04]" : ""}`}>
                <button
                  type="button"
                  disabled={!reachable}
                  aria-current={index === current ? "step" : undefined}
                  onClick={() => update({ step: index })}
                  className="flex w-full items-center gap-2.5 text-left disabled:opacity-50"
                >
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${done ? "bg-emerald-400 text-zinc-950" : index === current ? "bg-sky-300 text-zinc-950" : "bg-white/[0.08] text-zinc-300"}`}
                  >
                    {done ? <Check className="h-3.5 w-3.5" /> : index + 1}
                  </span>
                  <span className="text-sm font-medium text-zinc-100">{step.title}</span>
                </button>
                {index === current && (
                  <div className="mt-2 pl-[34px] text-xs leading-relaxed text-zinc-300">
                    {step.body}
                    <div className="mt-3 flex flex-wrap justify-end gap-2">
                      {"next" in step ? (
                        step.next
                      ) : (
                        <button type="button" onClick={() => update({ step: index + 1 })} className={MAIN_BUTTON}>
                          Já fiz, próximo passo
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}

function Name({ children }: { children: ReactNode }) {
  return <strong className="font-semibold text-zinc-100">{children}</strong>;
}

function Clicks({ children }: { children: ReactNode }) {
  return <ul className="mt-1 list-disc space-y-1 pl-4">{children}</ul>;
}

function LinkButton({ label, url, onOpen }: { label: string; url: string; onOpen: LinkOpener }) {
  return (
    <button type="button" onClick={() => void onOpen(url)} className={`${SMALL_BUTTON} mt-3 first:mt-0`}>
      <ExternalLink className="h-3.5 w-3.5" />
      {label}
    </button>
  );
}

function CopyButton({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard.writeText(text).then(
          () => setCopied(true),
          () => setCopied(false),
        );
      }}
      className={SMALL_BUTTON}
    >
      {copied ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? "Copiado" : label}
    </button>
  );
}
