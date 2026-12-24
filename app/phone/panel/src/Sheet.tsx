import type { LucideIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";

function fitAboveKeyboard(dialog: HTMLElement): () => void {
  const screen = window.visualViewport;
  if (!screen) return () => {};
  const place = () => {
    dialog.style.setProperty("--seen-top", `${Math.max(0, screen.offsetTop)}px`);
    dialog.style.setProperty("--seen-height", `${screen.height}px`);
  };
  place();
  screen.addEventListener("resize", place);
  screen.addEventListener("scroll", place);
  return () => {
    screen.removeEventListener("resize", place);
    screen.removeEventListener("scroll", place);
  };
}

export function Sheet({
  label,
  tall = false,
  onClose,
  children,
}: {
  label: string;
  tall?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const outside = (event: MouseEvent) => {
      if (event.target === dialog) onClose();
    };
    const cancel = (event: Event) => {
      event.preventDefault();
      onClose();
    };
    const release = tall ? fitAboveKeyboard(dialog) : null;
    if (!dialog.open) dialog.showModal();
    dialog.addEventListener("click", outside);
    dialog.addEventListener("cancel", cancel);
    return () => {
      release?.();
      dialog.removeEventListener("click", outside);
      dialog.removeEventListener("cancel", cancel);
    };
  }, [onClose, tall]);
  return (
    <dialog ref={ref} aria-label={label} className={`sheet ${tall ? "sheet-tall" : ""}`}>
      <div className={tall ? "safe-top safe-bottom flex h-full flex-col px-4" : "safe-bottom px-4 pt-3"}>
        {!tall && <div aria-hidden="true" className="mx-auto mb-4 h-1 w-9 rounded-full bg-white/20" />}
        {children}
      </div>
    </dialog>
  );
}

export function SheetRow({
  icon: Icon,
  label,
  note,
  danger = false,
  disabled = false,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  note?: string | undefined;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`flex min-h-14 w-full items-center gap-4 rounded-2xl px-3 py-2 text-left transition active:bg-white/[0.08] disabled:opacity-40 ${danger ? "text-rose-300" : "text-zinc-100"}`}
    >
      <Icon className={`h-5 w-5 shrink-0 ${danger ? "" : "text-zinc-400"}`} strokeWidth={1.8} />
      <span className="min-w-0">
        <span className="block text-base">{label}</span>
        {note && <span className="block text-xs leading-snug text-zinc-500">{note}</span>}
      </span>
    </button>
  );
}
