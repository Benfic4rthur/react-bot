import {
  JOB_ATTACHMENT_EXTENSIONS,
  JOB_ATTACHMENT_LIMITS,
  type JobMessageAttachment,
  jobAttachmentExtension,
} from "@openbot/contracts/ipc-jobs";
import { FileText, ImageIcon, Loader2, X } from "lucide-react";
import { useEffect, useState } from "react";

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"]);

export const JOB_ATTACHMENT_ACCEPT = JOB_ATTACHMENT_EXTENSIONS.map((extension) => `.${extension}`).join(",");

export interface DraftAttachment extends JobMessageAttachment {
  id: string;
  size: number;
  previewUrl: string | null;
}

export function useJobAttachmentDraft() {
  const [attachments, setAttachments] = useState<DraftAttachment[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function addFiles(files: readonly File[]) {
    setError(null);
    const accepted: DraftAttachment[] = [];
    for (const file of files) {
      const name = attachmentName(file);
      if (!JOB_ATTACHMENT_EXTENSIONS.includes(jobAttachmentExtension(name))) {
        setError(`Tipo de arquivo não suportado: ${name}`);
        continue;
      }
      if (file.size > JOB_ATTACHMENT_LIMITS.bytesPerFile) {
        setError(`${name} passa de 60 MB.`);
        continue;
      }
      const dataUrl = await readAsDataUrl(file);
      const dataBase64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
      accepted.push({
        id: crypto.randomUUID(),
        name,
        dataBase64,
        size: file.size,
        previewUrl: isImageName(name) ? dataUrl : null,
      });
    }
    setAttachments((current) => {
      const next = [...current, ...accepted];
      if (next.length > JOB_ATTACHMENT_LIMITS.files) {
        setError(`Envie no máximo ${JOB_ATTACHMENT_LIMITS.files} anexos por mensagem.`);
        return next.slice(0, JOB_ATTACHMENT_LIMITS.files);
      }
      return next;
    });
  }

  return {
    attachments,
    error,
    addFiles,
    remove: (id: string) => setAttachments((current) => current.filter((item) => item.id !== id)),
    clear: () => {
      setAttachments([]);
      setError(null);
    },
  };
}

export function DraftAttachmentList({
  attachments,
  onRemove,
}: {
  attachments: readonly DraftAttachment[];
  onRemove: (id: string) => void;
}) {
  const [preview, setPreview] = useState<{ name: string; url: string | null } | null>(null);
  const onPreview = (name: string, url: string | null) => setPreview({ name, url });
  if (attachments.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 px-1 pb-2">
      {attachments.map((attachment) =>
        attachment.previewUrl ? (
          <span key={attachment.id} className="relative" title={attachment.name}>
            <button
              type="button"
              onClick={() => onPreview(attachment.name, attachment.previewUrl)}
              aria-label={`Ver ${attachment.name}`}
              className="block cursor-zoom-in rounded-lg focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-300/60"
            >
              <img
                src={attachment.previewUrl ?? undefined}
                alt={attachment.name}
                className="h-12 w-16 rounded-lg border border-white/[0.12] object-cover"
              />
            </button>
            <RemoveButton name={attachment.name} onClick={() => onRemove(attachment.id)} floating />
          </span>
        ) : (
          <span
            key={attachment.id}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#25272c] py-1 pl-2 pr-1 text-xs text-zinc-200"
          >
            <FileText className={`h-3.5 w-3.5 ${fileTone(attachment.name)}`} />
            <span className="max-w-[180px] truncate">{attachment.name}</span>
            <span className="text-zinc-500">{formatSize(attachment.size)}</span>
            <RemoveButton name={attachment.name} onClick={() => onRemove(attachment.id)} />
          </span>
        ),
      )}
      {preview && <ImagePreviewDialog name={preview.name} url={preview.url} onClose={() => setPreview(null)} />}
    </div>
  );
}

export function SentAttachmentList({
  paths,
  onOpenFile,
  onLoadImage,
}: {
  paths: readonly string[];
  onOpenFile?: (path: string) => void;
  onLoadImage?: (path: string) => Promise<string | null>;
}) {
  const [preview, setPreview] = useState<{ name: string; path: string } | null>(null);
  if (paths.length === 0) return null;
  return (
    <div className="mb-1.5 flex flex-wrap justify-end gap-1.5">
      {paths.map((path) => {
        const name = displayName(path);
        const image = isImageName(name) && name.split(".").pop()?.toLowerCase() !== "svg";
        const Icon = image ? ImageIcon : FileText;
        const clickable = image ? Boolean(onLoadImage) : Boolean(onOpenFile);
        return (
          <button
            key={path}
            type="button"
            title={clickable ? (image ? `Ver ${name}` : `Abrir ${name}`) : path}
            disabled={!clickable}
            onClick={() => (image ? setPreview({ name, path }) : onOpenFile?.(path))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#1c1e22] px-2 py-1 text-xs text-zinc-200 transition enabled:cursor-pointer enabled:hover:border-white/[0.2] enabled:hover:bg-[#25272c]"
          >
            <Icon className={`h-3.5 w-3.5 ${fileTone(name)}`} />
            <span className="max-w-[220px] truncate">{name}</span>
          </button>
        );
      })}
      {preview && onLoadImage && (
        <LoadedImagePreview
          name={preview.name}
          path={preview.path}
          load={onLoadImage}
          onClose={() => setPreview(null)}
        />
      )}
    </div>
  );
}

function LoadedImagePreview({
  name,
  path,
  load,
  onClose,
}: {
  name: string;
  path: string;
  load: (path: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let active = true;
    void load(path)
      .then((loaded) => {
        if (active) setUrl(loaded);
      })
      .catch(() => {
        if (active) setUrl(null);
      });
    return () => {
      active = false;
    };
  }, [load, path]);
  return <ImagePreviewDialog name={name} url={url} onClose={onClose} />;
}

function ImagePreviewDialog({
  name,
  url,
  onClose,
}: {
  name: string;
  url: string | null | undefined;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={name}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/80 p-8 backdrop-blur-sm"
      onClick={onClose}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <div className="flex w-full max-w-5xl items-center justify-between gap-3 text-sm text-zinc-200">
        <span className="truncate">{name}</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar prévia"
          className="flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.15] bg-[#1c1e22] text-zinc-200 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {url === undefined ? (
        <Loader2 className="h-6 w-6 animate-spin text-zinc-300" />
      ) : url === null ? (
        <p className="text-sm text-zinc-400">Não foi possível abrir a imagem. Ela pode ter sido apagada ou movida.</p>
      ) : (
        <img
          src={url}
          alt={name}
          className="max-h-[80vh] max-w-full rounded-lg border border-white/[0.12] object-contain shadow-2xl"
        />
      )}
    </div>
  );
}

export function filesFromClipboard(data: DataTransfer): File[] {
  return Array.from(data.files);
}

function RemoveButton({ name, onClick, floating = false }: { name: string; onClick: () => void; floating?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Remover ${name}`}
      className={
        floating
          ? "absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full border border-white/[0.15] bg-[#1c1e22] text-zinc-300 hover:text-white"
          : "flex h-4 w-4 items-center justify-center rounded text-zinc-400 hover:bg-white/[0.08] hover:text-white"
      }
    >
      <X className="h-3 w-3" />
    </button>
  );
}

function attachmentName(file: File): string {
  const trimmed = file.name.trim().replace(/[\\/:*?"<>|]/gu, "_");
  if (trimmed && !trimmed.startsWith(".")) return trimmed;
  const extension = file.type.startsWith("image/") ? file.type.slice(6).replace("jpeg", "jpg") : "bin";
  return `imagem-colada.${extension}`;
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error ?? new Error(`Não foi possível ler ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

function isImageName(name: string): boolean {
  return IMAGE_EXTENSIONS.has(jobAttachmentExtension(name));
}

function displayName(path: string): string {
  const fileName = path.split(/[\\/]/u).pop() ?? path;
  return fileName.replace(/^\d{8}-\d{6}-/u, "");
}

function fileTone(name: string): string {
  const extension = jobAttachmentExtension(name);
  if (extension === "pdf") return "text-red-300";
  if (["doc", "docx", "odt", "rtf"].includes(extension)) return "text-sky-300";
  if (["xls", "xlsx", "ods", "csv", "tsv"].includes(extension)) return "text-emerald-300";
  if (IMAGE_EXTENSIONS.has(extension)) return "text-violet-300";
  return "text-zinc-300";
}

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}
