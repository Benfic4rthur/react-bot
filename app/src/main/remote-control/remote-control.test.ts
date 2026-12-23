import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  hashToken,
  helloFrame,
  type PairingCode,
  type PhoneAction,
  type PhoneJobCard,
  type PhoneJobView,
  type PhoneRequest,
  type RemoteHeatInput,
  randomBytes,
  readPairingLink,
  readPhoneAction,
  readPhoneFrame,
  readPushSubscription,
  readRecord,
  toBase64Url,
} from "@openbot/contracts/phone-link";
import {
  agreePhoneKey,
  createAgreementKeys,
  openPairing,
  PhoneSession,
  phoneToken,
  sealPairing,
} from "@openbot/contracts/phone-link-crypto";
import { type DynamicRecord, isDynamicRecord, isString, isValueArray } from "@openbot/contracts/runtime-values";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentQuotas } from "./agent-quotas";
import { billedRequests, readCloudflareUsage } from "./cloudflare-quota";
import { parseCoreTemp } from "./core-temp";
import { HeatMonitor, type HeatReading } from "./heat-monitor";
import { RemoteControl, type RemoteSocketEvents } from "./remote-control-service";
import {
  createRemoteControlStore,
  freshRemoteControl,
  type SavedPhone,
  type SavedRemoteControl,
} from "./remote-control-store";
import { encryptPush } from "./web-push";

const CARD: PhoneJobCard = {
  id: "job-1",
  title: "Página de vendas",
  project: "Loja",
  statusLabel: "Em execução",
  tone: "work",
  needsYou: false,
  percent: 40,
  updatedAt: "2026-12-22T12:00:00.000Z",
};

const VIEW: PhoneJobView = {
  ...CARD,
  agent: null,
  stageLabel: null,
  whole: null,
  stage: null,
  startedAt: null,
  steps: [],
  tasks: [],
  action: null,
  summary: null,
  waitingFor: null,
  retryAt: null,
  roadmap: null,
  changedFiles: 0,
  tests: { passed: 0, failed: 0 },
};

const SUBSCRIPTION = {
  endpoint: "https://web.push.apple.com/abc",
  p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
};

class Bench {
  saved: SavedRemoteControl = freshRemoteControl();
  readonly sent: DynamicRecord[] = [];
  readonly added: string[] = [];
  readonly pushed: { phone: string; text: string }[] = [];
  readonly acted: PhoneAction[] = [];
  events: RemoteSocketEvents | null = null;
  reading: { celsius: number; max: number | null } | null = null;
  readonly power: string[] = [];
  readonly remote = new RemoteControl({
    panelUrl: "https://painel.example",
    computerName: "PC",
    store: {
      read: () => this.saved,
      write: (value) => {
        this.saved = value;
      },
    },
    jobs: {
      cards: () => [CARD],
      projects: () => [],
      job: (jobId) => {
        if (jobId !== CARD.id) throw new Error("missing");
        return { view: VIEW, messages: [] };
      },
    },
    act: async (action) => {
      this.acted.push(action);
      if (action.type === "resume") throw new Error("Sem franquia.");
    },
    heat: {
      read: () => this.reading,
      find: async () => null,
      install: async () => undefined,
      open: async () => undefined,
    },
    power: {
      announce: () => undefined,
      stopJobs: async () => void this.power.push("stop"),
      turnOff: async () => void this.power.push("off"),
    },
    preparePush: () => ({ endpoint: SUBSCRIPTION.endpoint, authorization: "vapid t=a, k=b", body: "AAAA" }),
    readUsage: async (key) => {
      if (key !== "boa") throw new Error("O Cloudflare recusou esta chave.");
      return 1_234;
    },
    connect: (_url, _protocols, events) => {
      this.events = events;
      queueMicrotask(events.opened);
      return {
        send: (text) => {
          const value = readRecord(text);
          if (value) this.sent.push(value);
        },
        close: () => undefined,
      };
    },
    push: async (_saved, phone: SavedPhone, text) => {
      this.pushed.push({ phone: phone.id, text });
      return "sent";
    },
    drawCode: async () => "data:image/png;base64,",
    phoneAdded: (name) => this.added.push(name),
    keepAwake: () => undefined,
    warn: () => undefined,
  });

  from(role: "pair" | "phone", id: string, data: string): void {
    this.events?.message(JSON.stringify({ t: "from", role, id, data }));
  }

  lastTo(id: string): string | null {
    const message = this.sent.findLast((entry) => entry.t === "to" && entry.id === id);
    return isString(message?.data) ? message.data : null;
  }

  allowed(): { ids: string[]; pairing: boolean } {
    const access = this.sent.findLast((entry) => entry.t === "allow");
    const phones = isValueArray(access?.phones) ? access.phones.filter(isDynamicRecord) : [];
    return { ids: phones.map((phone) => String(phone.id)), pairing: Boolean(access?.pair) };
  }
}

const benches: Bench[] = [];

function bench(): Bench {
  const created = new Bench();
  benches.push(created);
  return created;
}

afterEach(() => {
  vi.useRealTimers();
  for (const created of benches.splice(0)) created.remote.dispose();
});

async function pairingCode(target: Bench): Promise<PairingCode> {
  const { pairing } = await target.remote.startPairing();
  const code = readPairingLink(pairing?.link ?? "");
  if (!code) throw new Error("Missing pairing code.");
  await expect.poll(() => target.allowed().pairing).toBe(true);
  return code;
}

async function pair(target: Bench, name = "iPhone") {
  const code = await pairingCode(target);
  const keys = await createAgreementKeys();
  target.from("pair", "connection", await sealPairing(code.secret, { name, publicKey: keys.publicKey }));
  await expect.poll(() => target.lastTo("connection")).not.toBeNull();
  const answer = await openPairing(code.secret, target.lastTo("connection") ?? "");
  if (!answer || !isString(answer.id) || !isString(answer.publicKey)) throw new Error("Invalid pairing answer.");
  return { code, id: answer.id, key: await agreePhoneKey(keys.privateKey, answer.publicKey, code.secret) };
}

async function openPhone(target: Bench, id: string, key: string) {
  const nonce = toBase64Url(randomBytes(16));
  const before = target.sent.length;
  target.from("phone", id, helloFrame(nonce));
  await expect.poll(() => target.sent.length).toBeGreaterThan(before);
  const frame = readPhoneFrame(target.lastTo(id) ?? "");
  if (frame?.type !== "hello") throw new Error("Missing hello.");
  const session = await PhoneSession.open("phone", key, nonce, frame.nonce);
  return {
    session,
    ask: async (request: PhoneRequest) => {
      const sealed = await session.seal(request);
      target.from("phone", id, sealed);
      return sealed;
    },
    read: async () => {
      const update = readPhoneFrame(target.lastTo(id) ?? "");
      return update?.type === "sealed" ? session.open(update.count, update.body) : null;
    },
  };
}

describe("RemoteControl", () => {
  it("pairs one phone per code and keeps the key out of the relay", async () => {
    const target = bench();
    const { code, id, key } = await pair(target, "iPhone\u202e do\n Arthur");
    expect(target.added).toEqual(["iPhone do Arthur"]);
    expect(target.remote.state().pairing).toBeNull();
    await expect.poll(() => target.allowed()).toEqual({ ids: [id], pairing: false });
    expect(target.saved.phones[0]?.key).toBe(key);
    const wire = JSON.stringify(target.sent);
    expect(wire).toContain(await hashToken(await phoneToken(key)));
    for (const secret of [key, code.secret, await phoneToken(key)]) expect(wire).not.toContain(secret);

    const intruder = await createAgreementKeys();
    target.from("pair", "second", await sealPairing(code.secret, { name: "X", publicKey: intruder.publicKey }));
    const phone = await openPhone(target, id, key);
    await phone.ask({ k: "watch", jobId: null });
    await expect.poll(() => target.remote.state().phones[0]?.connected).toBe(true);
    expect(target.lastTo("second")).toBeNull();
    expect(target.saved.phones).toHaveLength(1);
  });

  it("stops offering the code after repeated wrong answers", async () => {
    const target = bench();
    await pairingCode(target);
    const wrong = toBase64Url(randomBytes(32));
    for (let attempt = 0; attempt < 5; attempt += 1)
      target.from("pair", "guess", await sealPairing(wrong, { name: "X", publicKey: "x" }));
    await expect.poll(() => target.remote.state().pairing).toBeNull();
    expect(target.saved.phones).toHaveLength(0);
  });

  it("shows jobs only after the phone proves its key and refuses repeated messages", async () => {
    const target = bench();
    const { id, key } = await pair(target);
    const stranger = await openPhone(target, id, toBase64Url(randomBytes(32)));
    await stranger.ask({ k: "watch", jobId: null });
    const phone = await openPhone(target, id, key);
    expect(target.remote.state().phones[0]?.connected).toBe(false);

    const first = await phone.ask({ k: "watch", jobId: null });
    await expect.poll(() => target.remote.state().phones[0]?.connected).toBe(true);
    await expect.poll(() => readPhoneFrame(target.lastTo(id) ?? "")?.type).toBe("sealed");
    expect(await phone.read()).toMatchObject({ k: "state", computer: "PC", jobs: [CARD] });
    expect(JSON.stringify(target.sent)).not.toContain(CARD.title);

    await phone.ask({ k: "push", subscription: SUBSCRIPTION });
    await expect.poll(() => target.remote.state().phones[0]?.notifications).toBe(true);
    await phone.ask({ k: "push", subscription: null });
    await expect.poll(() => target.remote.state().phones[0]?.notifications).toBe(false);
    target.from("phone", id, first);
    await phone.ask({ k: "push", subscription: SUBSCRIPTION });
    await expect.poll(() => target.remote.state().phones[0]?.notifications).toBe(true);
  });

  it("alerts a phone only while its panel is closed", async () => {
    const target = bench();
    const { id, key } = await pair(target);
    const phone = await openPhone(target, id, key);
    await phone.ask({ k: "push", subscription: SUBSCRIPTION });
    await expect.poll(() => target.remote.state().phones[0]?.notifications).toBe(true);
    const notice = { title: "Loja", body: "O plano está pronto para sua aprovação.", jobId: "job-1" };
    target.remote.notify(notice);
    expect(target.pushed).toHaveLength(0);
    target.events?.message(JSON.stringify({ t: "gone", id }));
    await expect.poll(() => target.remote.state().phones[0]?.connected).toBe(false);
    target.remote.notify(notice);
    await expect.poll(() => target.pushed).toEqual([{ phone: id, text: JSON.stringify(notice) }]);
  });

  it("tells the relay that the last phone was removed before disconnecting", async () => {
    const target = bench();
    const { id } = await pair(target);
    await expect.poll(() => target.allowed().ids).toEqual([id]);
    expect(target.remote.removePhone(id).phones).toEqual([]);
    await expect.poll(() => target.remote.state().connection).toBe("off");
    expect(target.allowed()).toEqual({ ids: [], pairing: false });
    expect(target.saved.removalPending).toBe(false);
  });
});

describe("commands from the phone", () => {
  it("sends the job again when the phone opens it a second time", async () => {
    const target = bench();
    const { id, key } = await pair(target);
    const phone = await openPhone(target, id, key);
    const sent = () => target.sent.filter((entry) => entry.t === "to" && entry.id === id).length;
    await phone.ask({ k: "watch", jobId: CARD.id });
    await expect.poll(sent).toBe(4);
    await phone.ask({ k: "watch", jobId: null });
    await phone.ask({ k: "watch", jobId: CARD.id });
    await expect.poll(sent).toBe(6);
  });

  it("runs each command once and only while they are allowed", async () => {
    const target = bench();
    const { id, key } = await pair(target);
    const phone = await openPhone(target, id, key);
    const results: DynamicRecord[] = [];
    let readUntil = 0;
    const collect = async () => {
      for (; readUntil < target.sent.length; readUntil += 1) {
        const message = target.sent[readUntil];
        const frame = message?.t === "to" && isString(message.data) ? readPhoneFrame(message.data) : null;
        if (message?.id !== id || frame?.type !== "sealed") continue;
        const update = await phone.session.open(frame.count, frame.body);
        if (update?.k === "done") results.push(update);
      }
      return results;
    };
    const pause: PhoneRequest = { k: "act", id: "a1", action: { type: "pause", jobId: "job-1" } };
    await phone.ask(pause);
    await phone.ask(pause);
    await expect.poll(async () => (await collect()).length).toBe(2);
    expect(target.acted).toEqual([{ type: "pause", jobId: "job-1" }]);
    await phone.ask({ k: "act", id: "a2", action: { type: "resume", jobId: "job-1" } });
    await expect.poll(async () => (await collect()).at(-1)).toEqual({ k: "done", id: "a2", problem: "Sem franquia." });
    target.remote.setCommands(false);
    await phone.ask({ k: "act", id: "a3", action: { type: "pause", jobId: "job-1" } });
    await expect.poll(async () => String((await collect()).at(-1)?.problem)).toContain("desligados");
    expect(target.acted).toHaveLength(2);
  });

  it("refuses malformed commands", () => {
    const write = { type: "write", jobId: "a", mode: "plan", seen: null, text: "oi" };
    expect(readPhoneAction(write)).toEqual(write);
    for (const wrong of [
      { ...write, text: "  " },
      { ...write, text: "x".repeat(8_001) },
      { ...write, mode: "delete" },
      { type: "delete", jobId: "a" },
      { type: "approve", jobId: "a", seen: null, publish: true },
      { type: "approve", jobId: "a", seen: "b" },
      { type: "pause", jobId: "" },
    ])
      expect(readPhoneAction(wrong)).toBeNull();
  });
});

describe("daily quota of the panel", () => {
  it("shows the usage only where a valid key was saved", async () => {
    const target = bench();
    expect(target.remote.state().quota).toBeNull();
    await expect(target.remote.setQuotaKey("ruim")).rejects.toThrow("recusou");
    expect(target.saved.quotaKey).toBeNull();
    expect((await target.remote.setQuotaKey(" boa ")).quota).toMatchObject({ used: 1_234, limit: 100_000 });
    expect(JSON.stringify(target.remote.state())).not.toContain("boa");
    expect((await target.remote.setQuotaKey("")).quota).toBeNull();
  });

  it("adds pages and phone messages the way Cloudflare charges them", async () => {
    expect(billedRequests(100, 2_100)).toBe(200);
    expect(billedRequests(500, 40)).toBe(500);
    const answers = [
      { result: [{ id: "conta" }] },
      {
        data: {
          viewer: {
            accounts: [
              { pages: [{ sum: { requests: 60 } }, { sum: { requests: 40 } }], rooms: [{ sum: { requests: 2_100 } }] },
            ],
          },
        },
      },
    ];
    expect(await readCloudflareUsage(async () => Response.json(answers.shift()), "boa", Date.now())).toBe(200);
    const noAccount = async () => Response.json({ result: [] });
    await expect(readCloudflareUsage(noAccount, "curta", Date.now())).rejects.toThrow("Account Settings");
    const refused = async () => new Response("{}", { status: 403 });
    await expect(readCloudflareUsage(refused, "ruim", Date.now())).rejects.toThrow("recusou");
    const noPermission = [{ result: [{ id: "conta" }] }, { data: null, errors: [{ message: "authz" }] }];
    await expect(
      readCloudflareUsage(async () => Response.json(noPermission.shift()), "outra", Date.now()),
    ).rejects.toThrow("Account Analytics");
  });
});

describe("several phones", () => {
  it("removes one phone without touching the other and drops a cancelled code", async () => {
    const target = bench();
    const first = await pair(target, "iPhone");
    target.sent.length = 0;
    const second = await pair(target, "iPad");
    expect(
      target.remote
        .state()
        .phones.map((phone) => phone.name)
        .sort(),
    ).toEqual(["iPad", "iPhone"]);
    target.remote.removePhone(first.id);
    await expect.poll(() => target.allowed().ids).toEqual([second.id]);
    const phone = await openPhone(target, second.id, second.key);
    await phone.ask({ k: "watch", jobId: null });
    await expect.poll(() => target.remote.state().phones[0]?.connected).toBe(true);
    await pairingCode(target);
    expect(target.remote.cancelPairing().pairing).toBeNull();
    await expect.poll(() => target.allowed()).toEqual({ ids: [second.id], pairing: false });
  });
});

describe("saved phones", () => {
  it("starts without phones when the saved file cannot be opened", () => {
    const folder = mkdtempSync(join(tmpdir(), "tunabot-remote-"));
    try {
      const cipher = {
        canPersist: () => true,
        encrypt: (text: string) => Buffer.from(text),
        decrypt: (data: Buffer) => data.toString(),
      };
      const file = join(folder, "remote.bin");
      const phone: SavedPhone = { id: "a", name: "iPhone", key: "k", pairedAt: "x", lastSeenAt: null, push: null };
      createRemoteControlStore(file, () => cipher).write({ ...freshRemoteControl(), phones: [phone] });
      expect(createRemoteControlStore(file, () => cipher).read().phones).toEqual([phone]);
      const { commands: _commands, ...older } = { ...freshRemoteControl(), phones: [phone] };
      writeFileSync(file, JSON.stringify(older));
      expect(createRemoteControlStore(file, () => cipher).read().commands).toBe(false);
      const broken = {
        ...cipher,
        decrypt: () => {
          throw new Error("wrong key");
        },
      };
      expect(createRemoteControlStore(file, () => broken).read().phones).toEqual([]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe("phone notifications", () => {
  it("encrypts like the RFC 8291 example", () => {
    const body = encryptPush(SUBSCRIPTION, "When I grow up, I want to be a watermelon", {
      privateKey: Buffer.from("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", "base64url"),
      salt: Buffer.from("DGv6ra1nlYgDCS1FRnbzlw", "base64url"),
    });
    expect(body.toString("base64url")).toBe(
      "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
    );
  });

  it("only accepts the notification services of the browsers", () => {
    expect(readPushSubscription(SUBSCRIPTION)).toEqual(SUBSCRIPTION);
    for (const endpoint of [
      "http://web.push.apple.com/a",
      "https://127.0.0.1/a",
      "https://push.apple.com.evil.example/a",
      "https://web.push.apple.com:8443/a",
    ])
      expect(readPushSubscription({ ...SUBSCRIPTION, endpoint })).toBeNull();
  });
});

function heatBench(settings: RemoteHeatInput) {
  const events: string[] = [];
  let reading: HeatReading | null = null;
  const monitor = new HeatMonitor(
    { read: () => reading, find: async () => null, install: async () => undefined, open: async () => undefined },
    {
      changed: () => undefined,
      hot: () => events.push("hot"),
      overheated: () => events.push("overheated"),
      cooled: (why) => events.push(why),
      warn: () => undefined,
    },
  );
  monitor.configure(settings);
  let now = Date.now() + 60_000;
  const spend = (seconds: number, celsius: number | null) => {
    reading = celsius === null ? null : { celsius, max: 105 };
    for (let second = 0; second < seconds; second += 1) {
      now += 1_000;
      monitor.tick(now);
    }
    return events.splice(0);
  };
  const sleep = (ms: number) => {
    now += ms;
  };
  return { monitor, spend, sleep };
}

describe("computer temperature", () => {
  it("reads the hottest core from Core Temp", () => {
    const bytes = new Uint8Array(2_686);
    const data = new DataView(bytes.buffer);
    data.setUint32(1_024, 105, true);
    data.setUint32(1_536, 3, true);
    data.setUint32(1_540, 1, true);
    [61, 72, 64, 140].forEach((value, core) => void data.setFloat32(1_544 + core * 4, value, true));
    expect(parseCoreTemp(bytes)).toEqual({ celsius: 72, max: 105 });
    bytes[2_685] = 1;
    expect(parseCoreTemp(bytes)).toEqual({ celsius: 44, max: 105 });
    expect(parseCoreTemp(new Uint8Array(2_686))).toBeNull();
  });

  it("asks to turn off only after a full minute above the limit and gives up when it cools", () => {
    const { monitor, spend, sleep } = heatBench({ on: true, alertAt: 95, autoOff: true });
    expect(spend(40, 97)).toEqual([]);
    expect(spend(10, 80)).toEqual([]);
    expect(spend(55, 97)).toEqual([]);
    expect(spend(10, 97)).toEqual(["overheated"]);
    expect(spend(10, 80)).toEqual(["cooler"]);
    expect(spend(30, 97)).toEqual([]);
    sleep(3_600_000);
    expect(spend(30, 97)).toEqual([]);
    expect(spend(40, 97)).toEqual(["overheated"]);
    expect(spend(3, null)).toEqual([]);
    expect(spend(10, null)).toEqual(["unknown"]);
    monitor.dispose();
  });

  it("never asks to turn off while the option is unchecked", () => {
    const { monitor, spend } = heatBench({ on: true, alertAt: 103, autoOff: false });
    expect(spend(55, 104)).toEqual([]);
    expect(spend(300, 104)).toEqual(["hot"]);
    monitor.dispose();
  });
});

describe("turning the computer off", () => {
  async function connected() {
    const target = bench();
    const { id, key } = await pair(target);
    const phone = await openPhone(target, id, key);
    await phone.ask({ k: "push", subscription: SUBSCRIPTION });
    await expect.poll(() => target.remote.state().phones[0]?.notifications).toBe(true);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    const farewells = () => target.sent.filter((entry) => entry.t === "farewell").map((entry) => entry.pushes);
    const titles = () => target.pushed.map((entry) => String(readRecord(entry.text)?.title));
    return { target, phone, farewells, titles };
  }

  it("stops the jobs, leaves the notice with the relay and only then turns off", async () => {
    const { target, phone, farewells, titles } = await connected();
    await phone.ask({ k: "act", id: "off", action: { type: "shut-down" } });
    await expect.poll(() => vi.getTimerCount()).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(19_000);
    expect(target.power).toEqual([]);
    await vi.advanceTimersByTimeAsync(2_000);
    await expect.poll(() => target.power).toEqual(["stop", "off"]);
    expect(farewells()).toEqual([[{ endpoint: SUBSCRIPTION.endpoint, authorization: "vapid t=a, k=b", body: "AAAA" }]]);
    await vi.advanceTimersByTimeAsync(61_000);
    await expect.poll(() => farewells().at(-1)).toEqual([]);
    expect(titles()).toEqual(["O computador não desligou"]);
  });

  it("keeps the computer on when the phone cancels or commands are off", async () => {
    const { target, phone } = await connected();
    await phone.ask({ k: "act", id: "off", action: { type: "shut-down" } });
    await phone.ask({ k: "act", id: "on", action: { type: "keep-on" } });
    await expect.poll(async () => await phone.read()).toMatchObject({ k: "done", id: "on", problem: null });
    target.remote.setCommands(false);
    await phone.ask({ k: "act", id: "off2", action: { type: "shut-down" } });
    await expect.poll(async () => await phone.read()).toMatchObject({ k: "done", id: "off2" });
    await vi.advanceTimersByTimeAsync(40_000);
    expect(target.power).toEqual([]);
  });

  it("does not turn off when the computer slept during the countdown", async () => {
    const { target, phone, titles } = await connected();
    await phone.ask({ k: "act", id: "off", action: { type: "shut-down" } });
    await expect.poll(() => vi.getTimerCount()).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(5_000);
    vi.setSystemTime(Date.now() + 3 * 60 * 60_000);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(target.power).toEqual([]);
    expect(titles()).toEqual(["O computador continua ligado"]);
  });

  it("turns off by itself when the processor stays too hot and not when it cools in time", async () => {
    const { target, titles } = await connected();
    target.reading = { celsius: 99, max: 105 };
    await target.remote.setHeat({ on: true, alertAt: 95, autoOff: true });
    await vi.advanceTimersByTimeAsync(70_000);
    expect(titles()).toEqual(["O computador vai desligar"]);
    target.reading = { celsius: 70, max: 105 };
    await vi.advanceTimersByTimeAsync(60_000);
    expect(titles()).toEqual(["O computador vai desligar", "O computador esfriou"]);
    expect(target.power).toEqual([]);
    target.reading = { celsius: 99, max: 105 };
    await vi.advanceTimersByTimeAsync(110_000);
    expect(target.power).toEqual([]);
    await vi.advanceTimersByTimeAsync(20_000);
    await expect.poll(() => target.power).toEqual(["stop", "off"]);
  });
});

describe("quota of the working agent", () => {
  it("reads each agent once a minute and keeps the last number when a reading fails", async () => {
    const asked: string[] = [];
    let left = 40;
    let changes = 0;
    const quotas = new AgentQuotas(
      async (providerId) => {
        asked.push(providerId);
        if (left < 0) throw new Error("offline");
        return { fiveHours: { left, renewsAt: null }, week: null };
      },
      () => {
        changes += 1;
      },
    );
    expect(quotas.latest("claude", null, 0)).toBeNull();
    await expect.poll(() => quotas.latest("claude", null, 1_000)?.fiveHours?.left).toBe(40);
    left = -1;
    expect(quotas.latest("claude", null, 61_000)?.fiveHours?.left).toBe(40);
    expect(quotas.latest("claude", null, 62_000)?.fiveHours?.left).toBe(40);
    expect(quotas.latest("codex", null, 62_000)).toBeNull();
    expect(asked).toEqual(["claude", "claude", "codex"]);
    expect(changes).toBe(1);
  });
});
