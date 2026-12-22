import type { PhoneQuota, RemoteControlPhone, RemoteControlState } from "@openbot/contracts/phone-link";
import { Bell, BellOff, QrCode, Smartphone, X } from "lucide-react";
import { useEffect, useState } from "react";
import { type JobsApi, resolveDesktopJobsApi } from "../lib/jobs-api";
import { formatShortTime } from "../lib/stage-meta";
import { RemoteHeatCard } from "./RemoteHeatCard";

const CONNECTION: Record<RemoteControlState["connection"], { label: string; dot: string }> = {
  off: { label: "Desligado", dot: "bg-zinc-500" },
  connecting: { label: "Conectando…", dot: "bg-amber-400" },
  online: { label: "Pronto para o celular", dot: "bg-emerald-400" },
  offline: { label: "Sem conexão, tentando de novo", dot: "bg-rose-400" },
};

const QUOTA_CHECK_MS = 60_000;

export function RemoteQuotaSummary() {
  const [api] = useState(resolveDesktopJobsApi);
  const [quota, setQuota] = useState<PhoneQuota | null>(null);

  useEffect(() => {
    let current = true;
    const read = () =>
      void api
        ?.getRemoteControl?.()
        .then((next) => current && setQuota(next.quota))
        .catch(() => undefined);
    const stop = api?.onRemoteControlEvent?.((next) => setQuota(next.quota));
    const timer = window.setInterval(read, QUOTA_CHECK_MS);
    read();
    return () => {
      current = false;
      window.clearInterval(timer);
      stop?.();
    };
  }, [api]);

  if (!quota) return null;
  return (
    <span className="block w-full space-y-1.5">
      <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs">
        <span className="text-zinc-300">Franquia diária do painel</span>
        <span className="tabular-nums text-zinc-300">{quotaText(quota)}</span>
      </span>
      <QuotaBar quota={quota} />
    </span>
  );
}

function quotaText(quota: PhoneQuota): string {
  if (quota.used !== null) return `${quota.used.toLocaleString("pt-BR")} de ${quota.limit.toLocaleString("pt-BR")}`;
  return quota.problem ? "Sem leitura" : "Consultando…";
}

function QuotaBar({ quota }: { quota: PhoneQuota }) {
  const percent = Math.min(100, Math.round(((quota.used ?? 0) / quota.limit) * 100));
  return (
    <span className="block h-1.5 overflow-hidden rounded-full bg-white/[0.08]">
      <span className="block h-full rounded-full bg-sky-400" style={{ width: `${percent}%` }} />
    </span>
  );
}

export function RemoteControlSettings() {
  const [api] = useState(resolveDesktopJobsApi);
  const [state, setState] = useState<RemoteControlState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    const stop = api?.onRemoteControlEvent?.((next) => setState(next));
    void api
      ?.getRemoteControl?.()
      .then((next) => current && setState(next))
      .catch(() => current && setError("Não foi possível ler o Remote Control."));
    return () => {
      current = false;
      stop?.();
    };
  }, [api]);

  async function run(action: (api: JobsApi) => Promise<RemoteControlState> | undefined) {
    if (!api) return;
    setBusy(true);
    setError(null);
    try {
      const next = await action(api);
      if (next) setState(next);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message.replace(/^Error invoking.*?: (?:Error: )?/u, "") : "";
      setError(message || "Algo deu errado. Tente de novo.");
    } finally {
      setBusy(false);
    }
  }

  if (!state) return <p className="text-xs text-zinc-400">{error ?? "Carregando…"}</p>;
  if (!state.available)
    return <p className="text-xs text-zinc-400">O Remote Control chega em uma próxima atualização.</p>;

  const connected = state.phones.filter((phone) => phone.connected).length;
  const { label, dot } = CONNECTION[state.connection];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-xs text-zinc-300" role="status">
          <span className={`h-2 w-2 rounded-full ${dot}`} />
          {label}
          <span className="text-zinc-500">·</span>
          {phoneCount(state.phones.length, connected)}
        </p>
        {!state.pairing && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void run((target) => target.startPhonePairing?.())}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-400 disabled:opacity-50"
          >
            <QrCode className="h-3.5 w-3.5" />
            Conectar celular
          </button>
        )}
      </div>

      {state.pairing && (
        <PairingCard
          pairing={state.pairing}
          panelUrl={state.panelUrl}
          online={state.connection === "online"}
          onCancel={() => void run((target) => target.cancelPhonePairing?.())}
        />
      )}

      {error && (
        <p role="alert" className="text-xs text-rose-300">
          {error}
        </p>
      )}

      {state.phones.length > 0 && (
        <ul className="space-y-2" aria-label="Celulares liberados">
          {state.phones.map((phone) => (
            <PhoneRow
              key={phone.id}
              phone={phone}
              confirming={removing === phone.id}
              busy={busy}
              onAsk={() => setRemoving(phone.id)}
              onKeep={() => setRemoving(null)}
              onRemove={() => {
                setRemoving(null);
                void run((target) => target.removePhone?.(phone.id));
              }}
            />
          ))}
        </ul>
      )}

      <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-white/[0.08] bg-white/[0.02] px-3 py-2.5">
        <input
          type="checkbox"
          checked={state.keepAwake}
          disabled={busy}
          onChange={(event) => {
            const enabled = event.target.checked;
            void run((target) => target.setRemoteKeepAwake?.(enabled));
          }}
          className="mt-0.5 h-4 w-4 accent-sky-500"
        />
        <span>
          <span className="block text-sm text-zinc-100">Não deixar o computador suspender</span>
          <span className="block text-xs text-zinc-400">
            Vale enquanto houver um celular liberado e o TunaBot estiver aberto. A tela ainda pode apagar.
          </span>
        </span>
      </label>

      <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-white/[0.08] bg-white/[0.02] px-3 py-2.5">
        <input
          type="checkbox"
          checked={state.commands}
          disabled={busy}
          onChange={(event) => {
            const enabled = event.target.checked;
            void run((target) => target.setRemoteCommands?.(enabled));
          }}
          className="mt-0.5 h-4 w-4 accent-sky-500"
        />
        <span>
          <span className="block text-sm text-zinc-100">Permitir comandos pelo celular</span>
          <span className="block text-xs text-zinc-400">
            Aprovar, mandar pedidos, tirar dúvidas, pausar, retomar, arquivar e desligar o computador. Desligado, o
            celular só acompanha.
          </span>
        </span>
      </label>

      <RemoteHeatCard heat={state.heat} busy={busy} onRun={(action) => void run(action)} />

      <QuotaCard
        quota={state.quota}
        busy={busy}
        onSave={(key) => void run((target) => target.setRemoteQuotaKey?.(key))}
      />
    </div>
  );
}

function QuotaCard({
  quota,
  busy,
  onSave,
}: {
  quota: PhoneQuota | null;
  busy: boolean;
  onSave: (key: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  if (quota) {
    return (
      <section
        aria-label="Franquia diária do painel"
        className="space-y-2 rounded-xl border border-white/[0.08] bg-white/[0.02] px-3 py-2.5"
      >
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="text-sm text-zinc-100">Franquia diária do painel</h3>
          <span className="text-xs tabular-nums text-zinc-300">{quotaText(quota)}</span>
        </div>
        <QuotaBar quota={quota} />
        <p className="text-xs text-zinc-400">
          {quota.problem ??
            `Soma aproximada de todos que usam o painel. Renova em ${formatShortTime(quota.resetsAt)}. Só aparece para você.`}
        </p>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setOpen(false);
            onSave("");
          }}
          className="text-xs text-zinc-400 transition hover:text-zinc-200 disabled:opacity-50"
        >
          Remover a chave
        </button>
      </section>
    );
  }
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-xs text-zinc-500 transition hover:text-zinc-300"
      >
        Sou o administrador do painel
      </button>
    );
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (key.trim()) onSave(key);
        setKey("");
      }}
      className="space-y-2 rounded-xl border border-white/[0.08] bg-white/[0.02] px-3 py-2.5"
    >
      <label htmlFor="remote-quota-key" className="block text-sm text-zinc-100">
        Chave de leitura do Cloudflare
      </label>
      <p className="text-xs leading-relaxed text-zinc-400">
        Crie no Cloudflare uma chave só com as permissões Account Analytics: Read e Account Settings: Read. Ela fica
        criptografada neste computador e serve apenas para ver o consumo do painel.
      </p>
      <div className="flex flex-wrap gap-2">
        <input
          id="remote-quota-key"
          type="password"
          autoComplete="off"
          value={key}
          onChange={(event) => setKey(event.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-white/[0.1] bg-[#111214] px-3 py-1.5 text-xs text-zinc-100 focus:border-sky-400 focus:outline-none"
        />
        <button
          type="submit"
          disabled={busy || !key.trim()}
          className="rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-400 disabled:opacity-50"
        >
          Salvar
        </button>
        <button
          type="button"
          onClick={() => {
            setKey("");
            setOpen(false);
          }}
          className="rounded-lg px-2 py-1.5 text-xs text-zinc-300 transition hover:bg-white/[0.06]"
        >
          Cancelar
        </button>
      </div>
    </form>
  );
}

function phoneCount(allowed: number, connected: number): string {
  if (allowed === 0) return "Nenhum celular liberado";
  const first = allowed === 1 ? "1 celular liberado" : `${allowed} celulares liberados`;
  return `${first}, ${connected === 0 ? "nenhum conectado agora" : `${connected} ${connected === 1 ? "conectado" : "conectados"} agora`}`;
}

function PairingCard({
  pairing,
  panelUrl,
  online,
  onCancel,
}: {
  pairing: NonNullable<RemoteControlState["pairing"]>;
  panelUrl: string;
  online: boolean;
  onCancel: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((Date.parse(pairing.expiresAt) - now) / 1_000));
  return (
    <div className="flex flex-col gap-4 rounded-xl border border-sky-400/25 bg-sky-500/[0.05] p-4 sm:flex-row">
      <div className="relative h-44 w-44 shrink-0 self-center overflow-hidden rounded-xl bg-white">
        <img
          src={pairing.qr}
          alt="QR Code para conectar o celular"
          className={`h-full w-full transition ${online ? "" : "opacity-10 blur-sm"}`}
        />
        {!online && (
          <span className="absolute inset-0 flex items-center justify-center text-xs font-medium text-zinc-700">
            Preparando…
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-2">
        <ol className="list-decimal space-y-1 pl-4 text-xs leading-relaxed text-zinc-200">
          <li>
            No Safari do iPhone, abra{" "}
            <span className="select-text font-medium text-sky-200">{panelUrl.replace(/^https?:\/\//u, "")}</span>
          </li>
          <li>Adicione à Tela de Início e abra pelo ícone.</li>
          <li>Toque em Ler QR Code e aponte para cá.</li>
        </ol>
        <p className="text-xs text-zinc-400">
          Serve para um celular só e vence em {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}. Não
          mostre este código para ninguém.
        </p>
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] px-3 py-1.5 text-xs text-zinc-200 transition hover:bg-white/[0.06]"
        >
          <X className="h-3.5 w-3.5" />
          Cancelar
        </button>
      </div>
    </div>
  );
}

function PhoneRow({
  phone,
  confirming,
  busy,
  onAsk,
  onKeep,
  onRemove,
}: {
  phone: RemoteControlPhone;
  confirming: boolean;
  busy: boolean;
  onAsk: () => void;
  onKeep: () => void;
  onRemove: () => void;
}) {
  const BellIcon = phone.notifications ? Bell : BellOff;
  return (
    <li className="flex flex-wrap items-center gap-3 rounded-xl border border-white/[0.08] bg-white/[0.02] px-3 py-2.5">
      <Smartphone className={`h-4 w-4 shrink-0 ${phone.connected ? "text-emerald-300" : "text-zinc-500"}`} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm text-zinc-100">{phone.name}</p>
        <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-zinc-400">
          <span className={phone.connected ? "text-emerald-300" : ""}>
            {phone.connected
              ? "Conectado agora"
              : phone.lastSeenAt
                ? `Visto por último em ${formatShortTime(phone.lastSeenAt)}`
                : "Ainda não abriu o painel"}
          </span>
          <span className="text-zinc-600">·</span>
          <span>Liberado em {formatShortTime(phone.pairedAt)}</span>
          <span className="text-zinc-600">·</span>
          <span className="inline-flex items-center gap-1">
            <BellIcon className="h-3 w-3" />
            {phone.notifications ? "Avisos ligados" : "Avisos desligados"}
          </span>
        </p>
      </div>
      {confirming ? (
        <span className="flex items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onRemove}
            className="rounded-lg bg-rose-500/90 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
          >
            Desconectar mesmo
          </button>
          <button
            type="button"
            onClick={onKeep}
            className="rounded-lg px-2 py-1.5 text-xs text-zinc-300 transition hover:bg-white/[0.06]"
          >
            Manter
          </button>
        </span>
      ) : (
        <button
          type="button"
          onClick={onAsk}
          className="rounded-lg border border-white/[0.1] px-3 py-1.5 text-xs text-zinc-200 transition hover:bg-white/[0.06]"
        >
          Desconectar
        </button>
      )}
    </li>
  );
}
