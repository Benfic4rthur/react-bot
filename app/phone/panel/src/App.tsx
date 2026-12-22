import { type PairingCode, readPairingLink } from "@openbot/contracts/phone-link";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { JobList } from "./JobList";
import { JobScreen } from "./JobScreen";
import { forgetLink, PhoneLink, readSavedLink, type SavedLink } from "./link";
import { Options } from "./Options";
import { turnPushOff } from "./push";
import { Welcome } from "./Welcome";

function takeAddress(): { code: PairingCode | null; jobId: string | null } {
  const { hash } = location;
  const code = hash.startsWith("#c=") ? readPairingLink(hash) : null;
  const jobId = hash.startsWith("#job=") ? decodeURIComponent(hash.slice(5)) : null;
  if (hash) history.replaceState(null, "", "/");
  return { code, jobId };
}

const opened = takeAddress();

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
  const [options, setOptions] = useState(false);
  const show = useCallback((id: string) => {
    if (history.state?.job) history.replaceState({ job: id }, "");
    else history.pushState({ job: id }, "");
    setOptions(false);
    setJobId(id);
    scrollTo(0, 0);
  }, []);

  useEffect(() => {
    link.start();
    return () => link.stop();
  }, [link]);

  useEffect(() => link.watch(jobId), [link, jobId]);

  useEffect(() => {
    const back = () => setJobId(null);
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
  if (options) return <Options link={link} view={view} onClose={() => setOptions(false)} onForget={onForget} />;
  if (jobId) return <JobScreen link={link} view={view} jobId={jobId} onBack={leave} onRetry={link.retry} />;
  return <JobList view={view} onOpen={show} onOptions={() => setOptions(true)} onRetry={link.retry} />;
}
