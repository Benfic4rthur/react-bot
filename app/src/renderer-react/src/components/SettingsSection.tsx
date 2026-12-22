import { ChevronDown } from "lucide-react";
import { type ReactNode, useId, useState } from "react";

const STORAGE_PREFIX = "reactbot.settingsSection.";

export function SettingsSection({
  storageKey,
  title,
  subtitle,
  icon,
  badge,
  collapsedSummary,
  framed = true,
  children,
}: {
  storageKey: string;
  title: string;
  subtitle?: ReactNode;
  icon?: ReactNode;
  badge?: ReactNode;
  collapsedSummary?: ReactNode;
  framed?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(() => readOpen(storageKey));
  const bodyId = useId();

  function toggle() {
    setOpen((current) => {
      writeOpen(storageKey, !current);
      return !current;
    });
  }

  return (
    <section
      className={framed ? "rounded-2xl border border-white/[0.08] bg-[#16171a] p-5" : "rounded-2xl"}
      aria-label={title}
    >
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={bodyId}
        className="group flex w-full items-start gap-3 rounded-lg text-left"
      >
        {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-zinc-100">{title}</span>
            {badge}
          </span>
          {subtitle && <span className="mt-0.5 block text-xs leading-relaxed text-zinc-400">{subtitle}</span>}
          {!open && collapsedSummary && (
            <span className="mt-2.5 flex flex-wrap gap-1.5 empty:hidden">{collapsedSummary}</span>
          )}
        </span>
        <ChevronDown
          className={`mt-0.5 h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-300 group-hover:text-zinc-100 ${open ? "" : "-rotate-90"}`}
        />
      </button>
      <div
        id={bodyId}
        aria-hidden={!open}
        inert={!open}
        className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="pt-4">{children}</div>
        </div>
      </div>
    </section>
  );
}

function readOpen(key: string): boolean {
  try {
    return window.localStorage.getItem(`${STORAGE_PREFIX}${key}`) !== "false";
  } catch {
    return true;
  }
}

function writeOpen(key: string, value: boolean): void {
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${key}`, String(value));
  } catch {}
}
