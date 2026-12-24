import nodeFs from "node:fs";
import { createRequire } from "node:module";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";

const HEADER_START = 16;
const HEADER_LIMIT = 64 * 1024 * 1024;
const PACKAGE_LIMIT = 4 * 1024 * 1024;

const fs: typeof nodeFs = process.versions.electron ? createRequire(import.meta.url)("original-fs") : nodeFs;

export function installedAppVersion(archivePath: string): string | null {
  const file = fs.openSync(archivePath, "r");
  try {
    const read = (length: number, position: number) => {
      const buffer = Buffer.alloc(length);
      if (fs.readSync(file, buffer, 0, length, position) !== length) throw new Error("Arquivo incompleto.");
      return buffer;
    };
    const sizes = read(HEADER_START, 0);
    const headerLength = sizes.readUInt32LE(12);
    if (headerLength > HEADER_LIMIT) return null;
    const header = JSON.parse(read(headerLength, HEADER_START).toString("utf8"));
    const files = isDynamicRecord(header) && isDynamicRecord(header.files) ? header.files : {};
    const entry = files["package.json"];
    if (!isDynamicRecord(entry) || typeof entry.size !== "number" || entry.size > PACKAGE_LIMIT) return null;
    const start = 8 + sizes.readUInt32LE(4) + Number(entry.offset);
    const pkg = JSON.parse(read(entry.size, start).toString("utf8"));
    return isDynamicRecord(pkg) && typeof pkg.version === "string" ? pkg.version : null;
  } finally {
    fs.closeSync(file);
  }
}
