import { type PairingCode, readPairingLink } from "@openbot/contracts/phone-link";
import jsQR from "jsqr";
import { useEffect, useRef, useState } from "react";

const SCAN_EVERY_MS = 150;
const LOOKS = [
  { width: 640, share: 1 },
  { width: 560, share: 0.7 },
  { width: 900, share: 1 },
] as const;

export function Scanner({ onCode, onClose }: { onCode: (code: PairingCode) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [wrong, setWrong] = useState(false);

  useEffect(() => {
    const element = video.current;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });
    let stream: MediaStream | null = null;
    let timer: number | undefined;
    let closed = false;
    let turn = 0;

    function look() {
      if (closed || !element) return;
      const text = element.videoWidth > 0 ? readFrame(element, LOOKS[turn % LOOKS.length] ?? LOOKS[0]) : null;
      turn += 1;
      const code = text ? readPairingLink(text) : null;
      if (code) {
        onCode(code);
        return;
      }
      if (text) setWrong(true);
      timer = window.setTimeout(look, SCAN_EVERY_MS);
    }

    function readFrame(source: HTMLVideoElement, { width, share }: (typeof LOOKS)[number]): string | null {
      if (!context) return null;
      const cropWidth = source.videoWidth * share;
      const cropHeight = source.videoHeight * share;
      canvas.width = width;
      canvas.height = Math.round((cropHeight / cropWidth) * width);
      context.drawImage(
        source,
        (source.videoWidth - cropWidth) / 2,
        (source.videoHeight - cropHeight) / 2,
        cropWidth,
        cropHeight,
        0,
        0,
        canvas.width,
        canvas.height,
      );
      const { data, height } = context.getImageData(0, 0, canvas.width, canvas.height);
      try {
        return jsQR(data, width, height, { inversionAttempts: "dontInvert" })?.data || null;
      } catch {
        return null;
      }
    }

    async function open() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: "environment", width: { ideal: 1280 } },
        });
        if (closed || !element) return stop();
        element.srcObject = stream;
        element.play().catch(() => undefined);
        look();
      } catch {
        if (!closed) setProblem("Sem acesso à câmera. Permita a câmera para este site e tente de novo.");
      }
    }

    function stop() {
      for (const track of stream?.getTracks() ?? []) track.stop();
    }

    void open();
    return () => {
      closed = true;
      clearTimeout(timer);
      stop();
    };
  }, [onCode]);

  return (
    <div className="fixed inset-0 z-20 bg-black" role="dialog" aria-label="Ler QR Code">
      <video ref={video} playsInline muted className="h-full w-full object-cover" />
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <div className="h-64 w-64 rounded-3xl border-4 border-white/90 shadow-[0_0_0_100vmax_rgba(0,0,0,0.55)]" />
      </div>
      <div className="safe-bottom absolute inset-x-0 bottom-0 space-y-4 px-6 text-center">
        <p className="text-sm text-white" role="status">
          {problem ??
            (wrong
              ? "Este QR Code não é do TunaBot. Abra Configurações, Remote Control no computador."
              : "Aponte para o QR Code no TunaBot, em Configurações, Remote Control.")}
        </p>
        <button type="button" onClick={onClose} className="btn-quiet w-full bg-black/60">
          Cancelar
        </button>
      </div>
    </div>
  );
}
