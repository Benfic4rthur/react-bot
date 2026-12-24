import {
  PHONE_FORCE_RESUME,
  PHONE_TEXT_LIMIT,
  type PhoneApproval,
  type PhoneJobAction,
  type PhoneJobView,
  type PhoneWriteMode,
} from "@openbot/contracts/phone-link";
import {
  Check,
  CircleCheck,
  type LucideIcon,
  MessageCircle,
  Pause,
  PencilLine,
  Play,
  Send,
  ShieldQuestion,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useState } from "react";
import type { LinkView, PhoneLink } from "./link";
import { CommandsOff, Compose, Confirm, type SheetTools, useSend } from "./Menus";
import { Sheet, SheetRow } from "./Sheet";

const WRITING: Record<PhoneWriteMode, { short: string; title: string; label: string; hint: string; sent: string }> = {
  plan: {
    short: "Responder",
    title: "Responder ao plano",
    label: "O que mudar ou explicar?",
    hint: "O plano volta ajustado, sem mexer nos arquivos.",
    sent: "Resposta enviada.",
  },
  adjust: {
    short: "Pedir ajustes",
    title: "Pedir ajustes",
    label: "O que precisa mudar?",
    hint: "Os agentes voltam a trabalhar na entrega.",
    sent: "Ajustes pedidos.",
  },
  question: {
    short: "Perguntar",
    title: "Perguntar",
    label: "Sua pergunta",
    hint: "Outro agente responde. Quem está trabalhando não recebe.",
    sent: "Mensagem enviada. A resposta aparece na conversa.",
  },
  change: {
    short: "Alterar",
    title: "Solicitar alteração",
    label: "O que precisa mudar?",
    hint: "Vai direto para quem está trabalhando, sem pausar.",
    sent: "Alteração enviada.",
  },
  request: {
    short: "Novo pedido",
    title: "Novo pedido",
    label: "O que mais precisa ser feito?",
    hint: "Começa um pedido novo nesta mesma conversa.",
    sent: "Pedido enviado.",
  },
  note: {
    short: "Observação",
    title: "Observação",
    label: "O que os agentes precisam saber?",
    hint: "Eles recebem quando o trabalho for retomado.",
    sent: "Observação guardada.",
  },
};

const MOVES: Partial<Record<PhoneJobAction, string>> = {
  pause: "Ele pausa assim que terminar o passo atual.",
  "keep-going": "O trabalho continua.",
  resume: "Trabalho retomado.",
  "next-stage": "A próxima etapa começou.",
  "send-again": "Enviando de novo ao GitHub.",
};

export function JobBar({
  link,
  view,
  job,
  onDone,
}: {
  link: PhoneLink;
  view: LinkView;
  job: PhoneJobView;
  onDone: (text: string) => void;
}) {
  const [sheet, setSheet] = useState<"write" | "change" | "approve" | "force" | "off" | null>(null);
  const close = useCallback(() => setSheet(null), []);
  const tools: SheetTools = {
    link,
    view,
    onClose: close,
    onDone: (text) => {
      close();
      onDone(text);
    },
  };
  const { send, status, disabled } = useSend(tools);
  const { controls } = job;
  if (!controls) return null;
  const { approval, write, permission } = controls;
  if (permission) {
    const answer = (allow: boolean) =>
      view.commands
        ? send(
            { type: "permission", jobId: job.id, seen: permission.id, allow },
            allow ? "Permitido. O trabalho continua." : "Recusado. O trabalho continua sem isso.",
          )
        : setSheet("off");
    return (
      <section className="bar" aria-label="Pedido de permissão">
        <div className="mx-auto max-w-xl px-4 py-4">
          {!sheet && status && <div className="-mt-3 pb-3">{status}</div>}
          <div className="flex items-start gap-3">
            <ShieldQuestion className="mt-0.5 h-6 w-6 shrink-0 text-amber-300" strokeWidth={2} />
            <h2 className="text-base font-semibold text-zinc-50">{permission.title}</h2>
          </div>
          {permission.detail && (
            <pre className="mt-3 max-h-32 overflow-auto rounded-xl bg-black/30 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-zinc-300">
              {permission.detail}
            </pre>
          )}
          <div className="mt-4 flex gap-3">
            <button type="button" disabled={disabled} onClick={() => answer(false)} className="btn-quiet flex-1 px-3">
              <X className="h-5 w-5 shrink-0" strokeWidth={2} />
              Recusar
            </button>
            <button type="button" disabled={disabled} onClick={() => answer(true)} className="btn flex-1 px-3">
              <Check className="h-5 w-5 shrink-0" strokeWidth={2} />
              Permitir
            </button>
          </div>
        </div>
        {sheet === "off" && (
          <Sheet label="Comandos desligados" onClose={close}>
            <CommandsOff />
          </Sheet>
        )}
      </section>
    );
  }
  const writing = sheet === "change" ? "change" : sheet === "write" ? write : null;
  const move = (type: PhoneJobAction, label: string, icon: LucideIcon, main: boolean) => ({
    label,
    icon,
    main,
    onClick: () => (view.commands ? send({ type, jobId: job.id }, MOVES[type] ?? "Feito.") : setSheet("off")),
  });
  const buttons = [
    approval && {
      label: approval.kind === "plan" ? "Aprovar plano" : "Aprovar",
      icon: CircleCheck,
      main: true,
      onClick: () => setSheet(view.commands ? "approve" : "off"),
    },
    controls.nextStage && move("next-stage", controls.nextStage.replace("Continuar para a", "Ir para a"), Play, true),
    controls.resume === PHONE_FORCE_RESUME && {
      label: "Continuar",
      icon: Play,
      main: true,
      onClick: () => setSheet(view.commands ? "force" : "off"),
    },
    controls.resume &&
      controls.resume !== PHONE_FORCE_RESUME &&
      move("resume", controls.resume.replace(" trabalho", ""), Play, true),
    controls.sendAgain && move("send-again", "Enviar de novo", Upload, true),
    controls.forward && {
      label: controls.forward.label,
      icon: Send,
      main: true,
      onClick: () =>
        view.commands && controls.forward
          ? send({ type: "forward", jobId: job.id, seen: controls.forward.id }, "Alteração enviada.")
          : setSheet("off"),
    },
    controls.pause === "ready" && move("pause", "Pausar", Pause, false),
    controls.pause === "asked" && move("keep-going", "Não pausar", Play, false),
    write && {
      label: WRITING[write].short,
      icon: MessageCircle,
      main: false,
      onClick: () => setSheet(view.commands ? "write" : "off"),
    },
    controls.change && {
      label: "Alterar",
      icon: PencilLine,
      main: false,
      onClick: () => setSheet(view.commands ? "change" : "off"),
    },
  ].filter((button) => typeof button === "object" && button !== null);
  if (buttons.length === 0) return null;
  return (
    <section className="bar" aria-label="Comandos">
      <div className="mx-auto max-w-xl px-4 py-3">
        {!sheet && status && <div className="-mt-3 pb-3">{status}</div>}
        <div className="flex gap-3">
          {buttons.map(({ label, icon: Icon, main, onClick }) => (
            <button
              key={label}
              type="button"
              disabled={disabled}
              onClick={onClick}
              className={`min-w-0 flex-1 px-3 ${main ? "btn" : "btn-quiet"}`}
            >
              <Icon className="h-5 w-5 shrink-0" strokeWidth={2} />
              <span className="truncate">{label}</span>
            </button>
          ))}
        </div>
      </div>
      {sheet === "off" && (
        <Sheet label="Comandos desligados" onClose={close}>
          <CommandsOff />
        </Sheet>
      )}
      {sheet === "approve" && approval && <Approve jobId={job.id} approval={approval} tools={tools} />}
      {sheet === "force" && (
        <Sheet label="Continuar com a franquia no fim" onClose={close}>
          <Confirm
            title="Continuar com a franquia no fim?"
            text="Ela pode acabar no meio de uma alteração e deixar algo pela metade. Se isso acontecer, o trabalho pausa e continua sozinho quando a franquia renovar."
            action="Continuar"
            safe
            disabled={disabled}
            status={status}
            onBack={close}
            onConfirm={() => send({ type: "resume", jobId: job.id }, MOVES.resume ?? "Feito.")}
          />
        </Sheet>
      )}
      {writing && (
        <Compose
          title={WRITING[writing].title}
          send="Enviar"
          limit={PHONE_TEXT_LIMIT}
          rows={8}
          label={WRITING[writing].label}
          hint={WRITING[writing].hint}
          disabled={disabled}
          status={status}
          onClose={close}
          onSend={(text) =>
            send(
              { type: "write", jobId: job.id, mode: writing, seen: approval?.id ?? null, text },
              WRITING[writing].sent,
            )
          }
        />
      )}
    </section>
  );
}

function Approve({ jobId, approval: latest, tools }: { jobId: string; approval: PhoneApproval; tools: SheetTools }) {
  const [approval] = useState(latest);
  const only = approval.choices.length === 1 ? (approval.choices[0] ?? null) : null;
  const [chosen, setChosen] = useState(only);
  const { send, status, disabled } = useSend(tools);
  const plan = approval.kind === "plan";
  return (
    <Sheet label={plan ? "Aprovar plano" : "Aprovar entrega"} onClose={tools.onClose}>
      {chosen ? (
        <Confirm
          title={`${chosen.label}?`}
          text={chosen.warning}
          action="Confirmar"
          safe
          disabled={disabled}
          status={status}
          onBack={() => (only ? tools.onClose() : setChosen(null))}
          onConfirm={() =>
            send(
              { type: "approve", jobId, seen: approval.id, publish: chosen.publish },
              plan ? "Plano aprovado." : "Entrega aprovada.",
            )
          }
        />
      ) : (
        <>
          <h2 className="px-3 pb-3 text-lg font-semibold">Aprovar a entrega</h2>
          {approval.choices.map((choice) => (
            <SheetRow
              key={choice.label}
              icon={choice.publish ? Upload : CircleCheck}
              label={choice.label}
              note={choice.warning}
              onClick={() => setChosen(choice)}
            />
          ))}
        </>
      )}
    </Sheet>
  );
}
