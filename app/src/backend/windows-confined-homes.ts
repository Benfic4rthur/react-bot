import { randomUUID } from "node:crypto";
import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { type DynamicRecord, isDynamicRecord, isNumber, isString } from "@openbot/contracts/runtime-values";
import type { ProviderStatePaths } from "./process-confinement";
import { clearPath, removeFolder } from "./safe-removal";
import { confinementFolder } from "./windows-confinement-folders";

const LOGIN_CHECK_MS = 20_000;
const LOGIN_SIZE_LIMIT = 256 * 1024;

export interface IsolatedProviderHome {
  readonly root: string;
  readonly statePaths: ProviderStatePaths;
  readonly cleanup: () => void;
}

type RenewLogin = (current: DynamicRecord, renewed: DynamicRecord) => DynamicRecord | null;

function copyIfExists(source: string, destination: string): void {
  if (!existsSync(source)) return;
  mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
  clearPath(destination);
  copyFileSync(source, destination, constants.COPYFILE_EXCL);
}

function readRecord(path: string, sizeLimit = Number.POSITIVE_INFINITY): DynamicRecord | null {
  try {
    const text = readFileSync(path, "utf8");
    if (text.length > sizeLimit) return null;
    return [JSON.parse(text)].find(isDynamicRecord) ?? null;
  } catch {
    return null;
  }
}

export function renewClaudeLogin(current: DynamicRecord, renewed: DynamicRecord): DynamicRecord | null {
  const before = current.claudeAiOauth;
  const after = renewed.claudeAiOauth;
  if (!isDynamicRecord(before) || !isDynamicRecord(after)) return null;
  const { accessToken, refreshToken, expiresAt, refreshTokenExpiresAt } = after;
  if (!isString(accessToken) || !isString(refreshToken) || !isNumber(expiresAt) || !isNumber(before.expiresAt)) {
    return null;
  }
  if (!accessToken || !refreshToken || before.accountUuid !== after.accountUuid || expiresAt <= before.expiresAt) {
    return null;
  }
  return {
    ...current,
    claudeAiOauth: {
      ...before,
      accessToken,
      refreshToken,
      expiresAt,
      ...(isNumber(refreshTokenExpiresAt) ? { refreshTokenExpiresAt } : {}),
    },
  };
}

export function renewCodexLogin(current: DynamicRecord, renewed: DynamicRecord): DynamicRecord | null {
  const before = current.tokens;
  const after = renewed.tokens;
  if (!isDynamicRecord(before) || !isDynamicRecord(after)) return null;
  const { id_token, access_token, refresh_token } = after;
  if (!isString(id_token) || !isString(access_token) || !isString(refresh_token)) return null;
  if (!id_token || !access_token || !refresh_token || before.account_id !== after.account_id) return null;
  if (!isString(renewed.last_refresh) || !isString(current.last_refresh)) return null;
  if (!(Date.parse(renewed.last_refresh) > Date.parse(current.last_refresh))) return null;
  return {
    ...current,
    tokens: { ...before, id_token, access_token, refresh_token },
    last_refresh: renewed.last_refresh,
  };
}

function returnRenewedLogin(original: string, copy: string, renew: RenewLogin): void {
  const current = readRecord(original);
  const renewed = readRecord(copy, LOGIN_SIZE_LIMIT);
  const login = current && renewed ? renew(current, renewed) : null;
  if (!login) return;
  const partial = `${original}.${randomUUID()}.tmp`;
  try {
    writeFileSync(partial, JSON.stringify(login, null, 2), { encoding: "utf8", flag: "wx", mode: 0o600 });
    renameSync(partial, original);
  } catch {
    clearPath(partial);
  }
}

function lendLogin(original: string, copy: string, renew: RenewLogin): () => void {
  copyIfExists(original, copy);
  const check = () => returnRenewedLogin(original, copy, renew);
  const timer = setInterval(check, LOGIN_CHECK_MS);
  timer.unref();
  return () => {
    clearInterval(timer);
    check();
    clearPath(copy);
  };
}

export function prepareWindowsConfinedAntigravityHome(
  sourceGeminiHome: string,
  baseTempDir: string = confinementFolder("aberto", "estado"),
): IsolatedProviderHome {
  const root = join(baseTempDir, `antigravity-${randomUUID()}`);
  const acp = join(root, "antigravity-acp");
  const artifacts = join(root, "artifacts");
  const projects = join(root, "config", "projects");
  for (const folder of [acp, artifacts, projects]) mkdirSync(folder, { recursive: true, mode: 0o700 });

  copyIfExists(join(sourceGeminiHome, "oauth_creds.json"), join(root, "oauth_creds.json"));
  copyIfExists(join(sourceGeminiHome, "google_accounts.json"), join(root, "google_accounts.json"));
  const sourceAcp = join(sourceGeminiHome, "antigravity-acp");
  for (const name of [
    "antigravity-oauth-token",
    "acp_token.json",
    join("cache", "acp-auth-state.json"),
    "settings.json",
    "trusted_workspaces.json",
  ]) {
    copyIfExists(join(sourceAcp, name), join(acp, name));
  }

  return {
    root,
    statePaths: {
      writable: [root],
      protected: [join(acp, "settings.json"), join(acp, "trusted_workspaces.json")],
      ownHome: true,
    },
    cleanup: () => void removeFolder(root),
  };
}

function copyClaudeAccount(source: string, destination: string): void {
  const account = readRecord(source);
  if (!account) return;
  const { projects: _projects, mcpServers: _mcpServers, githubRepoPaths: _repositories, ...kept } = account;
  clearPath(destination);
  writeFileSync(destination, JSON.stringify(kept), { encoding: "utf8", flag: "wx", mode: 0o600 });
}

export function prepareWindowsConfinedClaudeConfig(
  sourceClaudeDir: string,
  baseTempDir: string = confinementFolder("aberto", "estado"),
  persistentKey?: string,
): IsolatedProviderHome {
  const safeKey = persistentKey?.replace(/[^A-Za-z0-9_-]/gu, "_").slice(0, 80);
  const root = join(baseTempDir, safeKey ? `claude-thread-${safeKey}` : `claude-${randomUUID()}`);
  mkdirSync(root, { recursive: true, mode: 0o700 });

  copyIfExists(join(sourceClaudeDir, "settings.json"), join(root, "settings.json"));
  const ownAccount = join(sourceClaudeDir, ".claude.json");
  copyClaudeAccount(existsSync(ownAccount) ? ownAccount : join(homedir(), ".claude.json"), join(root, ".claude.json"));
  const returnLogin = lendLogin(
    join(sourceClaudeDir, ".credentials.json"),
    join(root, ".credentials.json"),
    renewClaudeLogin,
  );

  return {
    root,
    statePaths: { writable: [root], protected: [join(root, "settings.json")], ownHome: true },
    cleanup: () => {
      returnLogin();
      if (!safeKey) void removeFolder(root);
    },
  };
}

export function prepareWindowsConfinedCodexHome(
  sourceCodexDir: string,
  baseTempDir: string = confinementFolder("aberto", "estado"),
): IsolatedProviderHome {
  const root = join(baseTempDir, `codex-${randomUUID()}`);
  mkdirSync(root, { recursive: true, mode: 0o700 });

  copyIfExists(join(sourceCodexDir, "config.toml"), join(root, "config.toml"));
  const returnLogin = lendLogin(join(sourceCodexDir, "auth.json"), join(root, "auth.json"), renewCodexLogin);

  return {
    root,
    statePaths: { writable: [root], protected: [join(root, "config.toml")], ownHome: true },
    cleanup: () => {
      returnLogin();
      void removeFolder(root);
    },
  };
}

export function prepareWindowsConfinedTempDir(baseTempDir: string = confinementFolder("aberto", "temp")): {
  path: string;
  cleanup: () => void;
} {
  const path = join(baseTempDir, `tmp-${randomUUID()}`);
  mkdirSync(path, { recursive: true, mode: 0o700 });
  return { path, cleanup: () => void removeFolder(path) };
}
