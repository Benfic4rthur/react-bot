import { Check } from "lucide-react";
import {
  DICTATION_SILENCE_SECONDS,
  type DictationSendMode,
  setDictationSendMode,
  useDictationSendMode,
} from "../lib/dictation-preference";

const OPTIONS: readonly { mode: DictationSendMode; title: string; note: string }[] = [
  {
    mode: "manual",
    title: "Eu envio",
    note: "O texto fica na caixa. Você revisa e envia com Enter ou no botão Enviar.",
  },
  {
    mode: "silence",
    title: `Enviar sozinho após ${DICTATION_SILENCE_SECONDS} segundos de silêncio`,
    note: "Quando você parar de falar, o ditado termina e o pedido é enviado.",
  },
];

export function DictationSettings() {
  const mode = useDictationSendMode();
  return (
    <fieldset className="space-y-2">
      <legend className="sr-only">Quando enviar o ditado</legend>
      {OPTIONS.map((option) => {
        const selected = option.mode === mode;
        return (
          <label
            key={option.mode}
            className={`flex w-full cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition ${selected ? "border-sky-400/50 bg-sky-500/10" : "border-white/[0.08] bg-white/[0.02] hover:bg-white/[0.05]"}`}
          >
            <input
              type="radio"
              name="dictation-send-mode"
              value={option.mode}
              checked={selected}
              onChange={() => setDictationSendMode(option.mode)}
              className="sr-only"
            />
            <span
              className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${selected ? "border-sky-400 bg-sky-500 text-white" : "border-zinc-500"}`}
            >
              {selected && <Check className="h-3 w-3" />}
            </span>
            <span className="min-w-0">
              <span className="block text-sm text-zinc-100">{option.title}</span>
              <span className="block text-xs text-zinc-400">{option.note}</span>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}
