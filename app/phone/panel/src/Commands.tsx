import {
  PHONE_TEXT_LIMIT,
  type PhoneAction,
  type PhoneApproval,
  type PhoneJobAction,
  type PhoneJobControls,
  type PhoneJobView,
  type PhoneWriteMode,
} from "@openbot/contracts/phone-link";
import { useState } from "react";
import type { LinkView, PhoneLink } from "./link";

const WRITING: Record<PhoneWriteMode, { label: string; hint: string; send: string; sent: string }> = {
  plan: {
    label: "Responder ao plano",
    hint: "Peça uma mudança ou tire uma dúvida. O plano volta ajustado, sem mexer nos arquivos.",
    send: "Enviar resposta",
    sent: "Resposta enviada.",
  },
  adjust: {
    label: "Pedir ajustes",
    hint: "Descreva o que precisa mudar. Os agentes voltam a trabalhar na entrega.",
    send: "Pedir ajustes",
    sent: "Ajustes pedidos.",
  },
  question: {
    label: "Perguntar ou observar",
    hint: "O trabalho continua enquanto outro agente responde aqui.",
    send: "Enviar",
    sent: "Mensagem enviada. A resposta aparece na conversa.",
  },
  request: {
    label: "Novo pedido",
    hint: "Começa um pedido novo nesta mesma conversa.",
    send: "Enviar pedido",
    sent: "Pedido enviado.",
  },
  note: {
    label: "Deixar uma observação",
    hint: "Os agentes recebem quando o trabalho for retomado.",
    send: "Guardar",
    sent: "Observação guardada.",
  },
};

const SENT_NOTE_MS = 8_000;

type Run = (action: PhoneAction, sent: string) => Promise<boolean>;

export function Commands({ link, view, job }: { link: PhoneLink; view: LinkView; job: PhoneJobView }) {
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<{ ok: boolean; text: string } | null>(null);
  const { controls } = job;
  if (!controls) return null;
  if (!view.commands)
    return (
      <p className="card p-4 text-sm text-zinc-400">
        Os comandos estão desligados. Para usar, abra Configurações, Remote Control, no TunaBot do computador.
      </p>
    );
  const disabled = busy || view.status !== "online";
  const run: Run = async (action, sent) => {
    setBusy(true);
    setAnswer(null);
    const problem = await link.act(action);
    setBusy(false);
    const next = problem === null ? { ok: true, text: sent } : { ok: false, text: problem };
    setAnswer(next);
    if (next.ok) setTimeout(() => setAnswer((current) => (current === next ? null : current)), SENT_NOTE_MS);
    return problem === null;
  };
  return (
    <section className="space-y-4" aria-label="Comandos">
      {controls.approval && (
        <Approval
          key={controls.approval.id}
          jobId={job.id}
          approval={controls.approval}
          disabled={disabled}
          run={run}
        />
      )}
      <Buttons jobId={job.id} controls={controls} disabled={disabled} run={run} />
      {(busy || answer) && (
        <p
          role="status"
          className={`px-1 text-sm ${busy ? "text-zinc-400" : answer?.ok ? "text-emerald-300" : "text-rose-300"}`}
        >
          {busy ? "Enviando ao computador…" : answer?.text}
        </p>
      )}
      {controls.write && (
        <Writer
          key={controls.write}
          jobId={job.id}
          mode={controls.write}
          seen={controls.approval?.id ?? null}
          disabled={disabled}
          run={run}
        />
      )}
      <Archive job={job} disabled={disabled} run={run} />
    </section>
  );
}

function Approval({
  jobId,
  approval,
  disabled,
  run,
}: {
  jobId: string;
  approval: PhoneApproval;
  disabled: boolean;
  run: Run;
}) {
  const [chosen, setChosen] = useState<PhoneApproval["choices"][number] | null>(null);
  const plan = approval.kind === "plan";
  return (
    <div className="card space-y-3 border-teal-400/30 p-4">
      <h2 className="font-medium text-teal-100">{plan ? "Plano pronto" : "Entrega pronta"}</h2>
      {chosen ? (
        <>
          <p className="text-sm leading-relaxed text-zinc-200">{chosen.warning}</p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={disabled} onClick={() => setChosen(null)} className="btn-quiet">
              Voltar
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                void run(
                  { type: "approve", jobId, seen: approval.id, publish: chosen.publish },
                  plan ? "Plano aprovado." : "Entrega aprovada.",
                ).then(() => setChosen(null))
              }
              className="btn"
            >
              Confirmar
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="text-sm text-zinc-400">
            {plan ? "Leia o plano na conversa abaixo antes de aprovar." : "Leia o resumo na conversa abaixo."}
          </p>
          {approval.choices.map((choice, index) => (
            <button
              key={choice.label}
              type="button"
              disabled={disabled}
              onClick={() => setChosen(choice)}
              className={`w-full py-2 leading-snug ${index === 0 ? "btn" : "btn-quiet"}`}
            >
              {choice.label}
            </button>
          ))}
        </>
      )}
    </div>
  );
}

function Buttons({
  jobId,
  controls,
  disabled,
  run,
}: {
  jobId: string;
  controls: PhoneJobControls;
  disabled: boolean;
  run: Run;
}) {
  const act = (type: PhoneJobAction, sent: string) => () => void run({ type, jobId }, sent);
  if (!controls.nextStage && !controls.resume && !controls.sendAgain && !controls.pause) return null;
  return (
    <div className="space-y-2">
      {controls.nextStage && (
        <button
          type="button"
          disabled={disabled}
          onClick={act("next-stage", "A próxima etapa começou.")}
          className="btn w-full"
        >
          {controls.nextStage}
        </button>
      )}
      {controls.resume && (
        <button type="button" disabled={disabled} onClick={act("resume", "Trabalho retomado.")} className="btn w-full">
          {controls.resume}
        </button>
      )}
      {controls.sendAgain && (
        <button
          type="button"
          disabled={disabled}
          onClick={act("send-again", "Enviando de novo ao GitHub.")}
          className="btn w-full"
        >
          Enviar de novo ao GitHub
        </button>
      )}
      {controls.pause === "ready" && (
        <button
          type="button"
          disabled={disabled}
          onClick={act("pause", "Ele pausa assim que terminar o passo atual.")}
          className="btn-quiet w-full"
        >
          Pausar com segurança
        </button>
      )}
      {controls.pause === "asked" && (
        <button
          type="button"
          disabled={disabled}
          onClick={act("keep-going", "O trabalho continua.")}
          className="btn-quiet w-full"
        >
          Pausando. Toque para continuar
        </button>
      )}
    </div>
  );
}

function Archive({ job, disabled, run }: { job: PhoneJobView; disabled: boolean; run: Run }) {
  const [archiving, setArchiving] = useState(false);
  const act = (type: PhoneJobAction, sent: string) => () => {
    setArchiving(false);
    void run({ type, jobId: job.id }, sent);
  };
  return (
    <div>
      {job.archived ? (
        <button
          type="button"
          disabled={disabled}
          onClick={act(job.archived === "project" ? "restore-project" : "restore-job", "Voltou para a lista.")}
          className="btn-quiet w-full"
        >
          {job.archived === "project" ? "Desarquivar projeto" : "Desarquivar trabalho"}
        </button>
      ) : archiving ? (
        <div className="card space-y-2 p-4">
          <p className="text-sm text-zinc-300">Arquivar só tira da lista. Nada é apagado.</p>
          <button
            type="button"
            disabled={disabled}
            onClick={act("archive-job", "Trabalho arquivado.")}
            className="btn-quiet w-full"
          >
            Arquivar este trabalho
          </button>
          {job.project && (
            <button
              type="button"
              disabled={disabled}
              onClick={act("archive-project", "Projeto arquivado.")}
              className="btn-quiet w-full"
            >
              <span className="truncate">Arquivar o projeto {job.project}</span>
            </button>
          )}
          <button type="button" onClick={() => setArchiving(false)} className="min-h-11 w-full text-sm text-zinc-400">
            Cancelar
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={disabled}
          onClick={() => setArchiving(true)}
          className="min-h-11 w-full text-sm text-zinc-400 active:text-zinc-200"
        >
          Arquivar…
        </button>
      )}
    </div>
  );
}

function Writer({
  jobId,
  mode,
  seen,
  disabled,
  run,
}: {
  jobId: string;
  mode: PhoneWriteMode;
  seen: string | null;
  disabled: boolean;
  run: Run;
}) {
  const [text, setText] = useState("");
  const { label, hint, send, sent } = WRITING[mode];
  return (
    <form
      className="card space-y-3 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run({ type: "write", jobId, mode, seen, text }, sent).then((ok) => ok && setText(""));
      }}
    >
      <label htmlFor="phone-writer" className="block font-medium">
        {label}
      </label>
      <textarea
        id="phone-writer"
        rows={3}
        maxLength={PHONE_TEXT_LIMIT}
        value={text}
        onChange={(event) => setText(event.target.value)}
        className="w-full resize-y rounded-xl border border-white/10 bg-[#0e0f11] px-3 py-2.5 text-base text-zinc-100 focus:border-sky-400 focus:outline-none"
      />
      <p className="text-xs leading-relaxed text-zinc-500">{hint}</p>
      <button type="submit" disabled={disabled || !text.trim()} className="btn-quiet w-full">
        {send}
      </button>
    </form>
  );
}
