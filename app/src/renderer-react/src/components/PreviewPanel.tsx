import { ExternalLink, Globe, Loader2, RotateCw, X } from "lucide-react";
import { useState } from "react";

export function PreviewPanel({
  url,
  onOpenExternally,
  onClose,
}: {
  url: string;
  onOpenExternally: (url: string) => void;
  onClose: () => void;
}) {
  const [reloads, setReloads] = useState(0);
  const [loadedKey, setLoadedKey] = useState("");
  const frameKey = `${url}#${reloads}`;
  const loading = loadedKey !== frameKey;

  return (
    <section aria-label="Prévia" className="hidden min-h-0 flex-col border-l border-white/[0.07] bg-[#131417] md:flex">
      <div className="flex items-center gap-1 border-b border-white/[0.07] px-2 py-1.5">
        <ToolbarButton label="Recarregar" onClick={() => setReloads((count) => count + 1)}>
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCw className="h-3.5 w-3.5" />}
        </ToolbarButton>
        <span
          title={url}
          className="mx-1 flex min-w-0 flex-1 items-center gap-1.5 rounded-lg bg-[#1c1e22] px-2 py-1 text-xs text-zinc-300"
        >
          <Globe className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
          <span className="truncate">{url}</span>
        </span>
        <ToolbarButton label="Abrir no navegador externo" onClick={() => onOpenExternally(url)}>
          <ExternalLink className="h-3.5 w-3.5" />
        </ToolbarButton>
        <ToolbarButton label="Fechar prévia" onClick={onClose}>
          <X className="h-3.5 w-3.5" />
        </ToolbarButton>
      </div>
      <iframe
        key={frameKey}
        title="Prévia do projeto"
        src={url}
        sandbox="allow-scripts allow-same-origin allow-forms allow-modals"
        onLoad={() => setLoadedKey(frameKey)}
        className="min-h-0 w-full flex-1 border-0 bg-white"
      />
      <p className="border-t border-white/[0.07] px-3 py-1.5 text-[11px] text-zinc-500">
        Se a página não abrir, confira se o servidor do projeto está rodando e clique em Recarregar.
      </p>
    </section>
  );
}

function ToolbarButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-zinc-300 transition hover:bg-white/[0.08] hover:text-white"
    >
      {children}
    </button>
  );
}
