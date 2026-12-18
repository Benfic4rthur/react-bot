import {
  JOB_ATTACHMENT_EXTENSIONS,
  JOB_ATTACHMENT_LIMITS,
  type JobFilePreview,
  type JobMessageAttachment,
  jobAttachmentExtension,
  type OpenJobLinkResult,
} from "@openbot/contracts/ipc-jobs";
import { ExternalLink, FileText, ImageIcon, Loader2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { MarkdownMessage } from "./MarkdownMessage";

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"]);

export const JOB_ATTACHMENT_ACCEPT = JOB_ATTACHMENT_EXTENSIONS.map((extension) => `.${extension}`).join(",");

export interface DraftAttachment extends JobMessageAttachment {
  id: string;
  size: number;
  previewUrl: string | null;
}

export interface ReadingAttachment {
  id: string;
  name: string;
  size: number;
  loaded: number;
}

export const PROGRESS_MIN_BYTES = 5 * 1024 * 1024;

export function useJobAttachmentDraft() {
  const [attachments, setAttachments] = useState<DraftAttachment[]>([]);
  const [reading, setReading] = useState<ReadingAttachment[]>([]);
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
      const id = crypto.randomUUID();
      const tracked = file.size >= PROGRESS_MIN_BYTES;
      if (tracked) setReading((current) => [...current, { id, name, size: file.size, loaded: 0 }]);
      const dataUrl = await readAsDataUrl(file, (loaded) => {
        if (tracked) setReading((current) => current.map((item) => (item.id === id ? { ...item, loaded } : item)));
      }).finally(() => {
        if (tracked) setReading((current) => current.filter((item) => item.id !== id));
      });
      const dataBase64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
      accepted.push({
        id,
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
    reading,
    error,
    addFiles,
    remove: (id: string) => setAttachments((current) => current.filter((item) => item.id !== id)),
    clear: () => {
      setAttachments([]);
      setError(null);
    },
  };
}

export type FilePreviewSource = { target: string } | { name: string; dataBase64: string };

export interface FilePreviewApi {
  load(source: FilePreviewSource): Promise<JobFilePreview>;
  openExternally(source: FilePreviewSource): Promise<OpenJobLinkResult>;
  release(pageUrl: string): void;
}

interface OpenPreview {
  name: string;
  source: FilePreviewSource;
  localImageUrl: string | null;
}

export function DraftAttachmentList({
  attachments,
  reading = [],
  onRemove,
  preview,
}: {
  attachments: readonly DraftAttachment[];
  reading?: readonly ReadingAttachment[];
  onRemove: (id: string) => void;
  preview?: FilePreviewApi;
}) {
  const [open, setOpen] = useState<OpenPreview | null>(null);
  if (attachments.length === 0 && reading.length === 0) return null;
  const show = (attachment: DraftAttachment) =>
    setOpen({
      name: attachment.name,
      source: { name: attachment.name, dataBase64: attachment.dataBase64 },
      localImageUrl: attachment.previewUrl,
    });
  return (
    <div className="flex flex-wrap items-center gap-2 px-1 pb-2">
      {attachments.map((attachment) =>
        attachment.previewUrl ? (
          <span key={attachment.id} className="relative" title={attachment.name}>
            <button
              type="button"
              onClick={() => show(attachment)}
              aria-label={`Ver ${attachment.name}`}
              className="block cursor-zoom-in rounded-lg focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-300/60"
            >
              <img
                src={attachment.previewUrl}
                alt={attachment.name}
                className="h-12 w-16 rounded-lg border border-white/[0.12] object-cover"
              />
            </button>
            <RemoveButton name={attachment.name} onClick={() => onRemove(attachment.id)} floating />
          </span>
        ) : (
          <span
            key={attachment.id}
            className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-[#25272c] py-1 pl-2 pr-1 text-xs text-zinc-200"
          >
            <button
              type="button"
              disabled={!preview}
              onClick={() => show(attachment)}
              title={`Ver ${attachment.name}`}
              className="inline-flex items-center gap-1.5 rounded enabled:cursor-pointer enabled:hover:text-white"
            >
              <FileText className={`h-3.5 w-3.5 ${fileTone(attachment.name)}`} />
              <span className="max-w-[180px] truncate">{attachment.name}</span>
              <span className="text-zinc-500">{formatSize(attachment.size)}</span>
            </button>
            <RemoveButton name={attachment.name} onClick={() => onRemove(attachment.id)} />
          </span>
        ),
      )}
      {reading.map((item) => (
        <ProgressChip key={item.id} name={item.name} loaded={item.loaded} size={item.size} label="Lendo" />
      ))}
      {open && <FilePreviewDialog preview={open} api={preview} onClose={() => setOpen(null)} />}
    </div>
  );
}

export function ProgressChip({
  name,
  loaded,
  size,
  label,
}: {
  name: string;
  loaded: number | null;
  size: number;
  label: string;
}) {
  const percent = loaded === null || size === 0 ? null : Math.min(100, Math.round((loaded / size) * 100));
  return (
    <span
      role="progressbar"
      aria-label={`${label} ${name}`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent ?? undefined}
      className="inline-flex w-[260px] flex-col gap-1 rounded-lg border border-sky-300/25 bg-[#1c2128] px-2 py-1.5 text-xs text-zinc-200"
    >
      <span className="flex items-center gap-1.5">
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-300" />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <span className="shrink-0 tabular-nums text-zinc-400">
          {percent === null ? `${label}…` : `${formatSize(loaded ?? 0)} de ${formatSize(size)}`}
        </span>
      </span>
      <span className="relative h-1 overflow-hidden rounded-full bg-white/[0.08]">
        {percent === null ? (
          <span className="absolute inset-y-0 left-0 w-1/3 animate-pulse rounded-full bg-sky-300/70" />
        ) : (
          <span
            className="absolute inset-y-0 left-0 rounded-full bg-sky-300 transition-[width]"
            style={{ width: `${percent}%` }}
          />
        )}
      </span>
    </span>
  );
}

export function SentAttachmentList({ paths, preview }: { paths: readonly string[]; preview?: FilePreviewApi }) {
  const [open, setOpen] = useState<OpenPreview | null>(null);
  if (paths.length === 0) return null;
  return (
    <div className="mb-1.5 flex flex-wrap justify-end gap-1.5">
      {paths.map((path) => {
        const name = displayName(path);
        const Icon = isImageName(name) ? ImageIcon : FileText;
        return (
          <button
            key={path}
            type="button"
            title={preview ? `Ver ${name}` : path}
            disabled={!preview}
            onClick={() => setOpen({ name, source: { target: path }, localImageUrl: null })}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#1c1e22] px-2 py-1 text-xs text-zinc-200 transition enabled:cursor-pointer enabled:hover:border-white/[0.2] enabled:hover:bg-[#25272c]"
          >
            <Icon className={`h-3.5 w-3.5 ${fileTone(name)}`} />
            <span className="max-w-[220px] truncate">{name}</span>
          </button>
        );
      })}
      {open && <FilePreviewDialog preview={open} api={preview} onClose={() => setOpen(null)} />}
    </div>
  );
}

function FilePreviewDialog({
  preview,
  api,
  onClose,
}: {
  preview: OpenPreview;
  api: FilePreviewApi | undefined;
  onClose: () => void;
}) {
  const [loaded, setLoaded] = useState<JobFilePreview | null | undefined>(
    preview.localImageUrl
      ? {
          name: preview.name,
          kind: "image",
          dataUrl: preview.localImageUrl,
          pageUrl: null,
          text: null,
          truncated: false,
        }
      : undefined,
  );
  const [externalNote, setExternalNote] = useState<string | null>(null);

  useEffect(() => {
    if (preview.localImageUrl || !api) return;
    let active = true;
    let pageUrl: string | null = null;
    void api
      .load(preview.source)
      .then((result) => {
        pageUrl = result.pageUrl;
        if (active) setLoaded(result);
        else if (pageUrl) api.release(pageUrl);
      })
      .catch(() => {
        if (active) setLoaded(null);
      });
    return () => {
      active = false;
      if (pageUrl) api.release(pageUrl);
    };
  }, [api, preview]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const openExternally = async () => {
    if (!api) return;
    const result = await api.openExternally(preview.source).catch((): OpenJobLinkResult => "blocked");
    setExternalNote(
      result === "opened"
        ? "Aberto no programa padrão do Windows."
        : result === "missing"
          ? "O arquivo não foi encontrado. Ele pode ter sido apagado ou movido."
          : "Não foi possível abrir este arquivo.",
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={preview.name}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/80 p-8 backdrop-blur-sm"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <div className="flex w-full max-w-5xl items-center justify-between gap-3 text-sm text-zinc-200">
        <span className="truncate">{preview.name}</span>
        <div className="flex items-center gap-2">
          {api && (
            <button
              type="button"
              onClick={() => void openExternally()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.15] bg-[#1c1e22] px-2.5 py-1.5 text-xs text-zinc-200 hover:text-white"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Abrir no programa padrão
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar prévia"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.15] bg-[#1c1e22] text-zinc-200 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
      {externalNote && <p className="text-xs text-zinc-400">{externalNote}</p>}
      <PreviewBody preview={loaded} name={preview.name} />
    </div>
  );
}

function PreviewBody({ preview, name }: { preview: JobFilePreview | null | undefined; name: string }) {
  if (preview === undefined) return <Loader2 className="h-6 w-6 animate-spin text-zinc-300" />;
  if (preview === null || preview.kind === "missing") {
    return (
      <p className="text-sm text-zinc-400">Não foi possível abrir o arquivo. Ele pode ter sido apagado ou movido.</p>
    );
  }
  if (preview.kind === "blocked") {
    return <p className="text-sm text-zinc-400">Este arquivo não pode ser mostrado aqui.</p>;
  }
  if (preview.kind === "image" && preview.dataUrl) {
    return (
      <img
        src={preview.dataUrl}
        alt={name}
        className="max-h-[80vh] max-w-full rounded-lg border border-white/[0.12] object-contain shadow-2xl"
      />
    );
  }
  if (preview.kind === "pdf" && preview.pageUrl) {
    return (
      <iframe
        src={preview.pageUrl}
        title={name}
        className="h-[80vh] w-full max-w-5xl rounded-lg border border-white/[0.12] bg-white"
      />
    );
  }
  if (preview.kind === "text" && preview.text !== null) {
    return <TextPreview name={name} text={preview.text} truncated={preview.truncated} />;
  }
  return (
    <p className="max-w-md text-center text-sm text-zinc-300">
      Este tipo de arquivo não tem prévia dentro do app. Use "Abrir no programa padrão" para ver no Word, Excel ou outro
      programa do Windows.
    </p>
  );
}

const CSV_PREVIEW_ROWS = 300;

function TextPreview({ name, text, truncated }: { name: string; text: string; truncated: boolean }) {
  const extension = jobAttachmentExtension(name);
  const separator = extension === "csv" ? csvSeparator(text) : extension === "tsv" ? "\t" : null;
  return (
    <div className="max-h-[80vh] w-full max-w-5xl overflow-auto rounded-lg border border-white/[0.12] bg-[#16171b] p-4">
      {separator !== null ? (
        <CsvTable text={text} separator={separator} />
      ) : extension === "md" ? (
        <MarkdownMessage text={text} />
      ) : (
        <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-5 text-zinc-200">{text}</pre>
      )}
      {truncated && <p className="mt-3 text-xs text-zinc-500">Mostrando só o começo do arquivo.</p>}
    </div>
  );
}

function CsvTable({ text, separator }: { text: string; separator: string }) {
  const rows = text
    .split(/\r?\n/u)
    .filter((line) => line.trim().length > 0)
    .slice(0, CSV_PREVIEW_ROWS + 1)
    .map((line) => keyed(line.split(separator)));
  const [header, ...body] = keyed(rows);
  if (!header) return null;
  return (
    <table className="w-full border-collapse text-left text-xs text-zinc-200">
      <thead>
        <tr>
          {header.value.map((cell) => (
            <th key={cell.key} className="border-b border-white/[0.12] px-2 py-1.5 font-semibold">
              {cell.value}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {body.map((row) => (
          <tr key={row.key} className="odd:bg-white/[0.02]">
            {row.value.map((cell) => (
              <td key={cell.key} className="border-b border-white/[0.05] px-2 py-1">
                {cell.value}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function keyed<T>(items: readonly T[]): Array<{ key: string; value: T }> {
  let counter = 0;
  return items.map((value) => {
    counter += 1;
    return { key: `k${counter}`, value };
  });
}

function csvSeparator(text: string): string {
  const firstLine = text.slice(0, text.indexOf("\n") < 0 ? text.length : text.indexOf("\n"));
  return firstLine.split(";").length > firstLine.split(",").length ? ";" : ",";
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

function readAsDataUrl(file: File, onProgress: (loaded: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onprogress = (event) => onProgress(event.loaded);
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
