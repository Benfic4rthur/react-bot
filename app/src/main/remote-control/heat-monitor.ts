import type { ComputerHeat, PhoneHeat, RemoteHeatInput } from "@openbot/contracts/phone-link";

const READ_MS = 1_000;
const SMOOTH_READINGS = 5;
const HOT_MS = 15_000;
const OVERHEATED_MS = 60_000;
const READING_GAP_MS = 5_000;
const ALERT_GAP_MS = 10 * 60_000;

export interface HeatReading {
  celsius: number;
  max: number | null;
}

export interface HeatEvents {
  changed(): void;
  hot(celsius: number): void;
  overheated(celsius: number): void;
  cooled(why: "cooler" | "unknown"): void;
  warn(error: unknown): void;
}

export interface HeatSource {
  read(): HeatReading | null;
  find(): Promise<string | null>;
  install(): Promise<void>;
  open(path: string): Promise<void>;
}

export class HeatMonitor {
  readonly #source: HeatSource;
  readonly #events: HeatEvents;
  #settings: RemoteHeatInput = { on: false, alertAt: null, autoOff: false };
  #timer: ReturnType<typeof setInterval> | null = null;
  #reading: HeatReading | null = null;
  #program: string | null = null;
  #seen = false;
  #looked = false;
  #installing = false;
  #problem: string | null = null;
  #recent: number[] = [];
  #alertedAt = Number.NEGATIVE_INFINITY;
  #hotSince: number | null = null;
  #overheated = false;
  #readAt = Number.NEGATIVE_INFINITY;

  constructor(source: HeatSource, events: HeatEvents) {
    this.#source = source;
    this.#events = events;
  }

  configure(settings: RemoteHeatInput): void {
    if (settings.alertAt !== this.#settings.alertAt || settings.autoOff !== this.#settings.autoOff) {
      this.#alertedAt = Number.NEGATIVE_INFINITY;
      this.#cool("unknown");
    }
    this.#settings = settings;
    if (settings.on && !this.#timer) {
      this.#timer = setInterval(() => this.tick(Date.now()), READ_MS);
      this.tick(Date.now());
    }
    if (!settings.on) this.#stop();
  }

  tick(now: number): void {
    const before = JSON.stringify(this.#reading);
    this.#reading = this.#read();
    if (now - this.#readAt > READING_GAP_MS) {
      this.#recent = [];
      this.#cool("unknown");
    }
    if (this.#reading) {
      this.#readAt = now;
      this.#seen = true;
      this.#problem = null;
      this.#watchLimit(this.#reading.celsius, now);
    } else if (!this.#looked) void this.#look();
    if (JSON.stringify(this.#reading) !== before) this.#events.changed();
  }

  state(): ComputerHeat {
    const { on, alertAt, autoOff } = this.#settings;
    return {
      status: this.#status(),
      canOpen: this.#program !== null,
      celsius: this.#reading?.celsius ?? null,
      max: this.#reading?.max ?? null,
      alertAt,
      autoOff,
      problem: on ? this.#problem : null,
    };
  }

  forPhone(): PhoneHeat | null {
    return this.#settings.on
      ? { celsius: this.#reading?.celsius ?? null, alertAt: this.#settings.alertAt, autoOff: this.#settings.autoOff }
      : null;
  }

  async openProgram(): Promise<void> {
    await this.#look();
    if (this.#reading || !this.#program) return;
    await this.#source.open(this.#program);
  }

  async install(): Promise<void> {
    if (this.#installing) return;
    this.#installing = true;
    this.#problem = null;
    this.#events.changed();
    try {
      await this.#source.install();
      this.#installing = false;
      await this.openProgram();
    } catch (error) {
      this.#events.warn(error);
      this.#problem = error instanceof Error ? error.message : "O Core Temp não pôde ser instalado.";
    } finally {
      this.#installing = false;
      this.#events.changed();
    }
  }

  dispose(): void {
    this.#stop();
  }

  #status(): ComputerHeat["status"] {
    if (!this.#settings.on) return "off";
    if (this.#installing) return "installing";
    if (this.#reading) return "reading";
    if (this.#seen || this.#program) return "closed";
    return this.#looked ? "missing" : "closed";
  }

  #stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    this.#reading = null;
    this.#recent = [];
    this.#cool("unknown");
    this.#looked = false;
    this.#problem = null;
  }

  #read(): HeatReading | null {
    try {
      return this.#source.read();
    } catch (error) {
      if (!this.#problem) this.#events.warn(error);
      this.#problem = "Não foi possível ler a temperatura do Core Temp.";
      return null;
    }
  }

  async #look(): Promise<void> {
    this.#looked = true;
    this.#program = await this.#source.find().catch(() => null);
    this.#events.changed();
  }

  #watchLimit(celsius: number, now: number): void {
    const { alertAt, autoOff } = this.#settings;
    if (alertAt === null) return;
    this.#recent = [...this.#recent, celsius].slice(-SMOOTH_READINGS);
    const level = this.#recent.reduce((sum, value) => sum + value, 0) / this.#recent.length;
    if (level < alertAt) {
      this.#cool("cooler");
      return;
    }
    this.#hotSince ??= now;
    const hotFor = now - this.#hotSince;
    if (hotFor >= HOT_MS && now - this.#alertedAt >= ALERT_GAP_MS) {
      this.#alertedAt = now;
      this.#events.hot(celsius);
    }
    if (autoOff && hotFor >= OVERHEATED_MS && !this.#overheated) {
      this.#overheated = true;
      this.#events.overheated(celsius);
    }
  }

  #cool(why: "cooler" | "unknown"): void {
    this.#hotSince = null;
    if (!this.#overheated) return;
    this.#overheated = false;
    this.#events.cooled(why);
  }
}
