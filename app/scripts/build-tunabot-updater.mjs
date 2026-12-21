import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

mkdirSync("out-react", { recursive: true });
const compiler = join(process.env.SystemRoot ?? "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
execFileSync(
  compiler,
  [
    "/nologo",
    "/target:winexe",
    "/platform:x64",
    "/optimize+",
    "/codepage:65001",
    "/reference:System.Management.dll",
    "/reference:System.IO.Compression.FileSystem.dll",
    "/reference:System.Windows.Forms.dll",
    "/reference:System.Drawing.dll",
    `/resource:${join("build-tunabot", "tunabot-tuna.png")},tunabot-tuna.png`,
    `/out:${join("out-react", "TunaBotUpdate.exe")}`,
    join("build-tunabot", "TunaBotUpdate.cs"),
  ],
  { stdio: "inherit", windowsHide: true },
);
