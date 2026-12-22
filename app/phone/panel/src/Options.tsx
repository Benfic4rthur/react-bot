import { useState } from "react";
import type { LinkView, PhoneLink } from "./link";
import { clock, LinkState, Meter } from "./parts";
import { pushSupport, turnPushOff, turnPushOn } from "./push";

const SUPPORT_NOTES = {
  blocked: "Os avisos estão bloqueados. Libere nos Ajustes do celular, em Notificações, TunaBot.",
  "needs-install": "No iPhone, os avisos só funcionam pelo ícone na Tela de Início.",
  unsupported: "Este navegador não recebe avisos.",
} as const;

export function Options({
  link,
  view,
  onClose,
  onForget,
}: {
  link: PhoneLink;
  view: LinkView;
  onClose: () => void;
  onForget: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const support = pushSupport();
  const online = view.status === "online";

  async function change(on: boolean) {
    if (!view.pushKey) return;
    setBusy(true);
    setProblem(null);
    try {
      if (on) link.savePush(await turnPushOn(view.pushKey));
      else {
        link.savePush(null);
        await turnPushOff();
      }
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Não foi possível mudar os avisos.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="safe-bottom mx-auto min-h-dvh max-w-xl space-y-5 px-4">
      <header className="safe-top flex items-center gap-1 pb-1">
        <button
          type="button"
          onClick={onClose}
          aria-label="Voltar"
          className="-ml-2 flex h-11 w-11 items-center justify-center rounded-xl text-2xl text-zinc-300 active:bg-white/10"
        >
          ‹
        </button>
        <h1 className="text-base font-semibold">Opções</h1>
      </header>
      <section className="card space-y-3 p-4">
        <h2 className="font-medium">Avisos no celular</h2>
        <p className="text-sm leading-relaxed text-zinc-400">
          Plano pronto, entrega para aprovar, franquia que acabou ou renovou, trabalho concluído e erro.
        </p>
        {support === "ready" ? (
          <>
            <button
              type="button"
              disabled={busy || !online}
              onClick={() => void change(!view.pushOn)}
              className={view.pushOn ? "btn-quiet w-full" : "btn w-full"}
            >
              {view.pushOn ? "Desligar avisos" : "Ligar avisos"}
            </button>
            {view.pushOn && (
              <button type="button" disabled={!online} onClick={() => link.testPush()} className="btn-quiet w-full">
                Mandar um aviso de teste
              </button>
            )}
          </>
        ) : (
          <p className="text-sm text-amber-200">{SUPPORT_NOTES[support]}</p>
        )}
        {view.pushTest !== null && (
          <p role="status" className={`text-sm ${view.pushTest ? "text-emerald-300" : "text-rose-300"}`}>
            {view.pushTest ? "Aviso enviado. Ele chega em alguns segundos." : "O aviso não pôde ser enviado."}
          </p>
        )}
        {problem && (
          <p role="alert" className="text-sm text-rose-300">
            {problem}
          </p>
        )}
      </section>
      {view.quota && (
        <section className="card space-y-3 p-4" aria-label="Franquia diária do painel">
          <h2 className="font-medium">Franquia diária do painel</h2>
          {view.quota.used === null ? (
            <p className="text-sm text-zinc-400">{view.quota.problem ?? "Consultando…"}</p>
          ) : (
            <Meter
              label="Usado hoje"
              percent={Math.min(100, Math.round((view.quota.used / view.quota.limit) * 100))}
              note={`Cerca de ${view.quota.used.toLocaleString("pt-BR")} de ${view.quota.limit.toLocaleString("pt-BR")}. Restam ${Math.max(0, view.quota.limit - view.quota.used).toLocaleString("pt-BR")}. Renova às ${clock(view.quota.resetsAt)}.`}
              bar="bg-sky-400"
            />
          )}
        </section>
      )}
      <section className="card space-y-3 p-4">
        <h2 className="font-medium">{view.computer}</h2>
        <LinkState status={view.status} />
        {asking ? (
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={onForget} className="btn bg-rose-500 active:bg-rose-600">
              Esquecer
            </button>
            <button type="button" onClick={() => setAsking(false)} className="btn-quiet">
              Manter
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => setAsking(true)} className="btn-quiet w-full text-rose-200">
            Esquecer este computador
          </button>
        )}
        <p className="text-xs text-zinc-500">
          Para voltar será preciso ler um QR Code novo. O celular só sai da lista quando for desconectado no TunaBot.
        </p>
      </section>
    </main>
  );
}
