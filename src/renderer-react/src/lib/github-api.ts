import {
  DISCONNECTED_GITHUB_CONNECTOR,
  type GitHubConnectorRepositories,
  type GitHubConnectorRepository,
  type GitHubConnectorStatus,
} from "@openbot/contracts/ipc";

export type { GitHubConnectorRepositories, GitHubConnectorRepository, GitHubConnectorStatus };

export interface GitHubBridgeApi {
  status(): Promise<GitHubConnectorStatus>;
  connect(): Promise<GitHubConnectorStatus>;
  cancel(): Promise<GitHubConnectorStatus>;
  disconnect(): Promise<GitHubConnectorStatus>;
  repositories(): Promise<GitHubConnectorRepositories>;
  openVerification(): Promise<void>;
  openInstall(): Promise<void>;
  subscribe(listener: (status: GitHubConnectorStatus) => void): () => void;
}

interface OpenBotGitHubWindow {
  openbot?: {
    githubConnector?: {
      status?: () => Promise<GitHubConnectorStatus>;
      connect?: () => Promise<GitHubConnectorStatus>;
      cancel?: () => Promise<GitHubConnectorStatus>;
      disconnect?: () => Promise<GitHubConnectorStatus>;
      repositories?: () => Promise<GitHubConnectorRepositories>;
      openVerification?: () => Promise<void>;
      openInstall?: () => Promise<void>;
      onChanged?: (listener: (status: GitHubConnectorStatus) => void) => () => void;
      changed?: (listener: (status: GitHubConnectorStatus) => void) => () => void;
    };
  };
}

export function resolveDesktopGitHubApi(): GitHubBridgeApi {
  const host = window as unknown as OpenBotGitHubWindow;
  const connector = () => host.openbot?.githubConnector;

  return {
    async status() {
      const fn = connector()?.status;
      if (!fn) return DISCONNECTED_GITHUB_CONNECTOR;
      return fn().catch(() => DISCONNECTED_GITHUB_CONNECTOR);
    },
    async connect() {
      const fn = connector()?.connect;
      if (!fn) return DISCONNECTED_GITHUB_CONNECTOR;
      return fn();
    },
    async cancel() {
      const fn = connector()?.cancel;
      if (!fn) return DISCONNECTED_GITHUB_CONNECTOR;
      return fn();
    },
    async disconnect() {
      const fn = connector()?.disconnect;
      if (!fn) return DISCONNECTED_GITHUB_CONNECTOR;
      return fn();
    },
    async repositories() {
      const fn = connector()?.repositories;
      if (!fn) return { repositories: [], total: 0 };
      return fn().catch(() => ({ repositories: [], total: 0 }));
    },
    async openVerification() {
      const fn = connector()?.openVerification;
      if (fn) await fn();
    },
    async openInstall() {
      const fn = connector()?.openInstall;
      if (fn) await fn();
    },
    subscribe(listener) {
      const api = connector();
      const sub = api?.onChanged ?? api?.changed;
      if (!sub) return () => undefined;
      return sub(listener);
    },
  };
}
