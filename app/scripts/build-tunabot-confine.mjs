import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

if (process.platform === "win32") {
  mkdirSync("out-react", { recursive: true });
  const compiler = join(
    process.env.SystemRoot ?? "C:\\Windows",
    "Microsoft.NET",
    "Framework64",
    "v4.0.30319",
    "csc.exe",
  );
  execFileSync(
    compiler,
    [
      "/nologo",
      "/target:exe",
      "/platform:x64",
      "/optimize+",
      "/codepage:65001",
      "/reference:System.Web.Extensions.dll",
      `/out:${join("out-react", "TunaBotConfine.exe")}`,
      join("build-tunabot", "TunaBotConfine.cs"),
    ],
    { stdio: "inherit", windowsHide: true },
  );
  execFileSync(
    compiler,
    [
      "/nologo",
      "/target:winexe",
      "/platform:x64",
      "/optimize+",
      "/codepage:65001",
      `/out:${join("out-react", "TunaBotWindows.exe")}`,
      join("build-tunabot", "TunaBotWindows.cs"),
    ],
    { stdio: "inherit", windowsHide: true },
  );
}
