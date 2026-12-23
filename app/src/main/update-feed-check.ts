import type { UpdateFeedCheck, UpdateFeedCheckInput } from "@openbot/contracts/ipc-jobs";

const TIMEOUT_MS = 20_000;

export type FeedFetcher = (url: string, init: RequestInit) => Promise<Response>;

export async function checkUpdateFeed(
  input: UpdateFeedCheckInput,
  read: FeedFetcher = fetch,
): Promise<UpdateFeedCheck> {
  const url = URL.parse(input.address);
  if (url?.protocol !== "https:" || !url.hostname.includes(".")) return { result: "invalid", feedUrl: null };
  const feedUrl = `${url.origin}/${input.code}/${input.repoFullName}`;
  const response = await read(`${feedUrl}/latest.yml`, {
    cache: "no-store",
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);
  if (!response) return { result: "unreachable", feedUrl: null };
  const body = (await response.text().catch(() => "")).trim();
  if (response.ok && /^version:/mu.test(body)) return { result: "ready", feedUrl };
  if (response.status === 404 && body === "Nenhuma versão publicada") return { result: "ready", feedUrl };
  if (response.status === 503 && body === "Atualizações ainda não configuradas")
    return { result: "no_key", feedUrl: null };
  if (response.status === 502 && body === "O GitHub não respondeu") return { result: "key_refused", feedUrl: null };
  return { result: "wrong_code", feedUrl: null };
}
