import { basename, join, resolve, sep } from "node:path";
import { fsPromisesWithoutAsarArchives } from "../fs-without-asar-archives";
import { isSecretFile } from "../secret-files";
import { SNAPSHOT_FOLDER_NAME } from "../windows-confinement-folders";
import { git } from "./job-git";

const { cp, lstat, mkdir, mkdtemp, realpath, rm } = fsPromisesWithoutAsarArchives;

export async function discardSnapshot(root: string, dir: string) {
  const parent = resolve(root, SNAPSHOT_FOLDER_NAME);
  if (
    !resolve(dir).startsWith(parent + sep) ||
    !/^snapshot-[a-zA-Z0-9]{6}$/.test(basename(dir)) ||
    resolve(dir) !== join(parent, basename(dir))
  )
    return;
  const actual = await realpath(dir);
  if (actual !== join(await realpath(parent), basename(dir))) throw new Error("Pasta de análise inválida.");
  await rm(actual, { recursive: true, force: true });
}

const BUILD_FOLDERS = ["dist", "build", "out", "release", "target", "coverage", ".next", ".cache"];

export async function emptySnapshot(root: string): Promise<string> {
  const parent = resolve(root, SNAPSHOT_FOLDER_NAME);
  await mkdir(parent, { recursive: true });
  return mkdtemp(join(parent, "snapshot-"));
}

// Copy file content, never the source .git directory, hooks, hard links or symlinks.
export async function snapshot(
  root: string,
  source: string,
  sha: string | null,
  base?: string | null,
  whileChanging = false,
) {
  const repo = await realpath(source);
  const parent = resolve(root, SNAPSHOT_FOLDER_NAME);
  if (parent === repo || parent.startsWith(repo + sep))
    throw new Error("Escolha uma pasta de análise fora do projeto.");
  await mkdir(parent, { recursive: true });
  const dir = await mkdtemp(join(parent, "snapshot-"));
  try {
    if (sha) {
      const clone = await git(parent, ["clone", "--no-local", "--no-checkout", "--", repo, dir], 180000);
      if (clone.code !== 0) throw new Error("Falha ao criar cópia independente para análise: " + clone.stderr);
      const ref = base ? await git(repo, ["rev-parse", "--verify", base + "^{commit}"]) : null;
      for (const args of [
        ["remote", "remove", "origin"],
        ["update-ref", "--no-deref", "HEAD", sha],
        ["read-tree", sha],
      ]) {
        if ((await git(dir, args)).code !== 0) throw new Error("Falha ao preparar o histórico isolado.");
      }
      if (
        base &&
        ref &&
        (ref.code !== 0 || (await git(dir, ["update-ref", "refs/heads/" + base, ref.stdout.trim()])).code !== 0)
      )
        throw new Error("Base da análise indisponível.");
    }
    await cp(repo, dir, {
      recursive: true,
      force: false,
      filter: async (path) => {
        if (path === repo) return true;
        const name = basename(path);
        if ([".git", "node_modules", ".venv", "__pycache__"].includes(name.toLowerCase()) || isSecretFile(name))
          return false;
        if (whileChanging && BUILD_FOLDERS.includes(name.toLowerCase())) return false;
        const entry = await lstat(path).catch((error: unknown) => {
          if (whileChanging) return null;
          throw error;
        });
        if (!entry) return false;
        return entry.isFile() || entry.isDirectory();
      },
    });
    return dir;
  } catch (error) {
    await discardSnapshot(root, dir);
    throw error;
  }
}
