import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { promisify } from "node:util";
import type * as Koffi from "koffi";
import type { HeatReading } from "./heat-monitor";

const run = promisify(execFile);
const requireModule = createRequire(import.meta.url);

const SHARED_MEMORY = "CoreTempMappingObjectEx";
const FILE_MAP_READ = 4;
const MAX_CORES = 256;
const LIMITS_AT = 1_024;
const CORES_AT = 1_536;
const PROCESSORS_AT = 1_540;
const READINGS_AT = 1_544;
const FAHRENHEIT_AT = 2_684;
const BELOW_LIMIT_AT = 2_685;
const HEADER_BYTES = 2_686;
const MAX_CELSIUS = 150;

const PROGRAM = "Core Temp.exe";
const PACKAGE = "ALCPU.CoreTemp";
const UNINSTALL_KEY =
  "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{086D343F-8E78-4AFC-81AC-D6D414AFD8AC}_is1";
const INSTALL_TIMEOUT_MS = 10 * 60_000;
const NO_PERMISSION = /0x800704c7|1223|cancel/iu;

type SharedMemoryReader = () => Uint8Array | null;

let sharedMemory: SharedMemoryReader | null = null;

function loadSharedMemory(): SharedMemoryReader {
  if (sharedMemory) return sharedMemory;
  const koffi: typeof Koffi = requireModule("koffi");
  const kernel = koffi.load("kernel32.dll");
  const open = kernel.func("void * __stdcall OpenFileMappingW(uint32_t access, bool inherit, str16 name)");
  const map = kernel.func(
    "void * __stdcall MapViewOfFile(void *mapping, uint32_t access, uint32_t high, uint32_t low, size_t bytes)",
  );
  const unmap = kernel.func("bool __stdcall UnmapViewOfFile(void *view)");
  const close = kernel.func("bool __stdcall CloseHandle(void *handle)");
  const header = koffi.array("uint8_t", HEADER_BYTES);
  sharedMemory = () => {
    const mapping = open(FILE_MAP_READ, false, SHARED_MEMORY);
    if (!mapping) return null;
    try {
      const view = map(mapping, FILE_MAP_READ, 0, 0, HEADER_BYTES);
      if (!view) return null;
      try {
        return Uint8Array.from(koffi.decode(view, header));
      } finally {
        unmap(view);
      }
    } finally {
      close(mapping);
    }
  };
  return sharedMemory;
}

export function parseCoreTemp(bytes: Uint8Array): HeatReading | null {
  if (bytes.length < HEADER_BYTES) return null;
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = data.getUint32(CORES_AT, true) * data.getUint32(PROCESSORS_AT, true);
  if (count < 1 || count > MAX_CORES) return null;
  const limit = data.getUint32(LIMITS_AT, true);
  const fahrenheit = bytes[FAHRENHEIT_AT] !== 0;
  const belowLimit = bytes[BELOW_LIMIT_AT] !== 0;
  let hottest = Number.NEGATIVE_INFINITY;
  for (let core = 0; core < count; core += 1) {
    const value = data.getFloat32(READINGS_AT + core * 4, true);
    const degrees = belowLimit ? limit - value : value;
    if (Number.isFinite(degrees)) hottest = Math.max(hottest, degrees);
  }
  const celsius = Math.round(fahrenheit ? ((hottest - 32) * 5) / 9 : hottest);
  if (celsius <= 0 || celsius > MAX_CELSIUS) return null;
  return { celsius, max: limit > 0 && limit <= MAX_CELSIUS ? limit : null };
}

export function readCoreTemp(): HeatReading | null {
  if (process.platform !== "win32") return null;
  const bytes = loadSharedMemory()();
  return bytes ? parseCoreTemp(bytes) : null;
}

export async function findCoreTemp(): Promise<string | null> {
  if (process.platform !== "win32") return null;
  const folders = await Promise.all(["/reg:64", "/reg:32"].map(installedFolder));
  const known = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]].map((folder) =>
    folder ? join(folder, "Core Temp") : null,
  );
  for (const folder of [...folders, ...known]) {
    if (folder && existsSync(join(folder, PROGRAM))) return join(folder, PROGRAM);
  }
  return null;
}

async function installedFolder(view: string): Promise<string | null> {
  const reg = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "reg.exe");
  const answer = await run(reg, ["query", UNINSTALL_KEY, "/v", "InstallLocation", view], {
    windowsHide: true,
    timeout: 10_000,
  }).catch(() => null);
  return /InstallLocation\s+REG_SZ\s+(.+)/u.exec(answer?.stdout ?? "")?.[1]?.trim() || null;
}

export async function installCoreTemp(): Promise<void> {
  const winget = join(process.env.LOCALAPPDATA ?? "", "Microsoft", "WindowsApps", "winget.exe");
  try {
    await run(
      winget,
      [
        "install",
        "--id",
        PACKAGE,
        "--exact",
        "--source",
        "winget",
        "--silent",
        "--accept-package-agreements",
        "--accept-source-agreements",
        "--disable-interactivity",
      ],
      { windowsHide: true, timeout: INSTALL_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 },
    );
  } catch (error) {
    if (await findCoreTemp()) return;
    throw new Error(installProblem(error), { cause: error });
  }
}

function installProblem(error: unknown): string {
  if (!(error instanceof Error)) return "O Core Temp não pôde ser instalado.";
  if ("code" in error && error.code === "ENOENT")
    return "Este Windows não tem o instalador winget. Baixe o Core Temp em alcpu.com/CoreTemp e abra ele.";
  const output = "stdout" in error ? String(error.stdout) : "";
  if (NO_PERMISSION.test(output)) return "A instalação foi cancelada na permissão do Windows.";
  return "O Core Temp não pôde ser instalado. Confira a internet e tente de novo.";
}
