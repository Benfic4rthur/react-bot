import type { PairingCode } from "@openbot/contracts/phone-link";
import { useCallback, useEffect, useRef, useState } from "react";
import { pairPhone, type SavedLink } from "./link";
import { isApplePhone, isStandalone } from "./push";
import { Scanner } from "./Scanner";

export function Welcome({ code, onPaired }: { code: PairingCode | null; onPaired: (link: SavedLink) => void }) {
  const [install, setInstall] = useState(() => isApplePhone() && !isStandalone() && !code);
  const [name, setName] = useState(() => (isApplePhone() ? "iPhone" : "Celular"));
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const typedName = useRef(name);
  const first = useRef(code);

  const pair = useCallback(
    async (found: PairingCode) => {
      setScanning(false);
      setBusy(true);
      setProblem(null);
      try {
        onPaired(await pairPhone(found, typedName.current.trim()));
      } catch (error) {
        setProblem(error instanceof Error ? error.message : "Não foi possível conectar.");
        setBusy(false);
      }
    },
    [onPaired],
  );
  const scanned = useCallback((found: PairingCode) => void pair(found), [pair]);

  useEffect(() => {
    const found = first.current;
    first.current = null;
    if (found) void pair(found);
  }, [pair]);

  if (scanning) return <Scanner onCode={scanned} onClose={() => setScanning(false)} />;
  return (
    <main className="safe-top safe-bottom mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 px-6">
      <div className="space-y-3 text-center">
        <img src="/icon-192.png" alt="" width={88} height={88} className="mx-auto rounded-[24%]" />
        <h1 className="text-2xl font-semibold">Remote Control do TunaBot</h1>
        <p className="text-sm leading-relaxed text-zinc-400">
          Acompanhe daqui os trabalhos do seu computador. Só entra quem lê o QR Code que aparece no TunaBot.
        </p>
      </div>
      {install ? (
        <section className="card space-y-4 p-5">
          <h2 className="font-semibold">Primeiro, instale na Tela de Início</h2>
          <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-zinc-300">
            <li>No Safari, toque em Compartilhar.</li>
            <li>Escolha Adicionar à Tela de Início.</li>
            <li>Abra o TunaBot pelo ícone novo e leia o QR Code por lá.</li>
          </ol>
          <p className="text-xs text-zinc-500">
            Pelo ícone funcionam os avisos. O que for conectado aqui no Safari não passa para o ícone.
          </p>
          <button type="button" className="btn-quiet w-full" onClick={() => setInstall(false)}>
            Usar só no navegador
          </button>
        </section>
      ) : (
        <section className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-sm text-zinc-300">Nome deste celular</span>
            <input
              value={name}
              maxLength={40}
              disabled={busy}
              onChange={(event) => {
                typedName.current = event.target.value;
                setName(event.target.value);
              }}
              className="card w-full px-4 py-3 text-base outline-none focus:border-sky-400/60"
            />
            <span className="block text-xs text-zinc-500">É assim que ele aparece no TunaBot.</span>
          </label>
          <button type="button" className="btn w-full" disabled={busy} onClick={() => setScanning(true)}>
            {busy ? "Conectando…" : "Ler QR Code"}
          </button>
        </section>
      )}
      {problem && (
        <p role="alert" className="text-center text-sm text-rose-300">
          {problem}
        </p>
      )}
    </main>
  );
}
