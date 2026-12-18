import {
  JOB_ATTACHMENT_EXTENSIONS,
  JOB_ATTACHMENT_LIMITS,
  type JobMessageAttachment,
  jobAttachmentExtension,
} from "@openbot/contracts/ipc-jobs";
import { FileText, ImageIcon, X } from "lucide-react";
import { useState } from "react";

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
        setError(`${name} passa de 25 MB.`);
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
  if (attachments.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 px-1 pb-2">
      {attachments.map((attachment) =>
        attachment.previewUrl ? (
          <span key={attachment.id} className="relative" title={attachment.name}>
            <img
              src={attachment.previewUrl}
              alt={attachment.name}
              className="h-12 w-16 rounded-lg border border-white/[0.12] object-cover"
            />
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
    </div>
  );
}

export function SentAttachmentList({ paths }: { paths: readonly string[] }) {
  if (paths.length === 0) return null;
  return (
    <div className="mb-1.5 flex flex-wrap justify-end gap-1.5">
      {paths.map((path) => {
        const name = displayName(path);
        const Icon = isImageName(name) ? ImageIcon : FileText;
        return (
          <span
            key={path}
            title={path}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#1c1e22] px-2 py-1 text-xs text-zinc-200"
          >
            <Icon className={`h-3.5 w-3.5 ${fileTone(name)}`} />
            <span className="max-w-[220px] truncate">{name}</span>
          </span>
        );
      })}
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
