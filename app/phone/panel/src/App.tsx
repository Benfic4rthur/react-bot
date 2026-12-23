import { type PairingCode, readPairingLink } from "@openbot/contracts/phone-link";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { refreshPage } from "./fresh-page";
import { Home, type Tab, TabBar } from "./Home";
import { JobScreen } from "./JobScreen";
import { forgetLink, PhoneLink, readSavedLink, type SavedLink } from "./link";
import { type Menu, MenuSheet } from "./Menus";
import { Options } from "./Options";
import { clearUnread, turnPushOff } from "./push";
import { Welcome } from "./Welcome";

function takeAddress(): { code: PairingCode | null; jobId: string | null } {
  const { hash } = location;
  const code = hash.startsWith("#c=") ? readPairingLink(hash) : null;
  const jobId = hash.startsWith("#job=") ? decodeURIComponent(hash.slice(5)) : null;
  if (hash) history.replaceState(null, "", "/");
  return { code, jobId };
}

const opened = takeAddress();

const NOTE_MS = 6_000;

export function App() {
  const [saved, setSaved] = useState<SavedLink | null>(readSavedLink);
  const forget = useCallback(() => {
    forgetLink();
    turnPushOff().catch(() => undefined);
    setSaved(null);
  }, []);
  if (!saved || opened.code)
    return (
      <Welcome
        code={opened.code}
        onPaired={(link) => {
          opened.code = null;
          setSaved(link);
        }}
      />
    );
  return <Connected key={saved.id} saved={saved} onForget={forget} />;
}

function Connected({ saved, onForget }: { saved: SavedLink; onForget: () => void }) {
  const [link] = useState(() => new PhoneLink(saved));
  const view = useSyncExternalStore(link.subscribe, link.snapshot);
  const [jobId, setJobId] = useState<string | null>(opened.jobId);
  const [tab, setTab] = useState<Tab>("jobs");
  const [menu, setMenu] = useState<Menu | null>(null);
  const [note, setNote] = useState<{ text: string } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const show = useCallback((id: string) => {
    if (history.state?.job) history.replaceState({ job: id }, "");
    else history.pushState({ job: id }, "");
    setMenu(null);
    setJobId(id);
    scrollTo(0, 0);
  }, []);

  useEffect(() => {
    link.start();
    return () => link.stop();
  }, [link]);

  useEffect(() => link.watch(jobId), [link, jobId]);

  useEffect(() => {
    const seen = () => void clearUnread().catch(() => undefined);
    seen();
    document.addEventListener("visibilitychange", seen);
    return () => document.removeEventListener("visibilitychange", seen);
  }, []);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") void refreshPage(jobId).catch(() => undefined);
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [jobId]);

  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => setNote(null), NOTE_MS);
    return () => clearTimeout(timer);
  }, [note]);

  useEffect(() => {
    const back = () => {
      setMenu(null);
      setJobId(null);
    };
    const asked = (event: MessageEvent) => {
      if (typeof event.data?.jobId === "string" && event.data.jobId) show(event.data.jobId);
    };
    window.addEventListener("popstate", back);
    navigator.serviceWorker?.addEventListener("message", asked);
    return () => {
      window.removeEventListener("popstate", back);
      navigator.serviceWorker?.removeEventListener("message", asked);
    };
  }, [show]);

  function leave() {
    if (history.state?.job) history.back();
    else setJobId(null);
  }

  if (view.status === "revoked")
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-6 text-center">
        <h1 className="text-xl font-semibold">Este celular foi desconectado</h1>
        <p className="text-sm text-zinc-400">
          Ele não está mais liberado no TunaBot. Para voltar, gere um QR Code novo no computador.
        </p>
        <button type="button" className="btn" onClick={onForget}>
          Conectar de novo
        </button>
      </main>
    );
  const done = (text: string) => {
    setMenu(null);
    setNote({ text });
  };
  const pickTab = (next: Tab) => {
    setTab(next);
    scrollTo(0, 0);
  };
  const waiting = (view.jobs ?? []).filter((job) => job.needsYou && !job.archived).length;
  return (
    <>
      {jobId ? (
        <JobScreen
          link={link}
          view={view}
          jobId={jobId}
          onBack={leave}
          onRetry={link.retry}
          onMenu={setMenu}
          onDone={done}
        />
      ) : (
        <>
          {tab === "options" ? (
            <Options link={link} view={view} onForget={onForget} onMenu={setMenu} />
          ) : (
            <Home
              link={link}
              tab={tab}
              view={view}
              onOpen={show}
              onMenu={setMenu}
              onOptions={() => pickTab("options")}
              onRetry={link.retry}
            />
          )}
          <TabBar tab={tab} waiting={waiting} onTab={pickTab} />
        </>
      )}
      {menu && (
        <MenuSheet
          key={menu.type}
          menu={menu}
          tools={{ link, view, onDone: done, onClose: closeMenu }}
          onOpen={jobId ? null : show}
          onDeleted={(id) => id === jobId && leave()}
          onNew={(project) => setMenu({ type: "new", project })}
        />
      )}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-24 z-30 flex justify-center">
        {note && (
          <p className="mb-[env(safe-area-inset-bottom)] rounded-2xl bg-zinc-100 px-4 py-3 text-sm font-medium text-[#111214] shadow-xl">
            {note.text}
          </p>
        )}
      </div>
    </>
  );
}
