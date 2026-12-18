import { useState } from "react";
import { RELEASE_NOTES } from "../lib/release-notes";

const FIRST_VISIBLE = 3;

export function ReleaseNotesSettings({ currentVersion }: { currentVersion: string | null }) {
  const [showAll, setShowAll] = useState(false);
  const notes = showAll ? RELEASE_NOTES : RELEASE_NOTES.slice(0, FIRST_VISIBLE);
  return (
    <div className="flex flex-col gap-4">
      {notes.map((note) => (
        <section key={note.version} className="flex flex-col gap-1.5">
          <h3 className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
            Versão {note.version}
            <span className="font-normal text-zinc-500">{note.date}</span>
            {note.version === currentVersion && (
              <span className="rounded-md bg-teal-400/15 px-1.5 py-0.5 text-[10px] font-medium text-teal-200">
                instalada
              </span>
            )}
          </h3>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-xs leading-5 text-zinc-300">
            {note.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      ))}
      {RELEASE_NOTES.length > FIRST_VISIBLE && (
        <button
          type="button"
          onClick={() => setShowAll((current) => !current)}
          className="self-start rounded-lg border border-white/[0.1] bg-[#1c1e22] px-2.5 py-1.5 text-xs text-zinc-200 hover:bg-[#25272c]"
        >
          {showAll ? "Mostrar só as últimas" : `Ver versões anteriores (${RELEASE_NOTES.length - FIRST_VISIBLE})`}
        </button>
      )}
    </div>
  );
}
