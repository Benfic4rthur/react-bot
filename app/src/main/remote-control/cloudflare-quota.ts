import {
  type DynamicRecord,
  isDynamicRecord,
  isNumber,
  isString,
  isValueArray,
} from "@openbot/contracts/runtime-values";

type Request = (url: string, init: RequestInit) => Promise<Response>;

const API = "https://api.cloudflare.com/client/v4";
const TIMEOUT_MS = 20_000;
const MESSAGES_PER_REQUEST = 20;
const USAGE_QUERY = `query Usage($account: string, $start: string, $day: string) {
  viewer {
    accounts(filter: {accountTag: $account}) {
      pages: workersInvocationsAdaptive(limit: 1000, filter: {datetime_geq: $start}) { sum { requests } }
      rooms: durableObjectsInvocationsAdaptiveGroups(limit: 1000, filter: {date_geq: $day}) { sum { requests } }
    }
  }
}`;

export const DAILY_REQUESTS = 100_000;

export function nextQuotaReset(now: number): string {
  const day = new Date(now);
  return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + 1)).toISOString();
}

export async function readCloudflareUsage(request: Request, key: string, now: number): Promise<number> {
  const accounts = await call(request, key, `${API}/accounts?per_page=5`);
  const account = isValueArray(accounts.result) ? accounts.result.find(isDynamicRecord) : null;
  if (!account || !isString(account.id))
    throw new Error("Falta nesta chave a permissão Account Settings: Read, que mostra qual é a conta.");
  const day = new Date(now).toISOString().slice(0, 10);
  const answer = await call(request, key, `${API}/graphql`, {
    query: USAGE_QUERY,
    variables: { account: account.id, start: `${day}T00:00:00Z`, day },
  });
  const viewer = isDynamicRecord(answer.data) ? answer.data.viewer : null;
  const found = isDynamicRecord(viewer) && isValueArray(viewer.accounts) ? viewer.accounts[0] : null;
  if (!isDynamicRecord(found))
    throw new Error("A chave não tem a permissão Account Analytics: Read, que mostra o consumo.");
  return billedRequests(total(found.pages), total(found.rooms));
}

export function billedRequests(pages: number, rooms: number): number {
  const connections = Math.min(pages, rooms);
  return Math.max(pages, connections + Math.ceil((rooms - connections) / MESSAGES_PER_REQUEST));
}

async function call(request: Request, key: string, url: string, body?: object): Promise<DynamicRecord> {
  let response: Response;
  try {
    response = await request(url, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new Error("O Cloudflare não respondeu. Confira a internet e tente de novo.");
  }
  if ([400, 401, 403].includes(response.status)) throw new Error("O Cloudflare recusou esta chave.");
  if (!response.ok) throw new Error(`O Cloudflare respondeu com o erro ${response.status}.`);
  const value = await response.json().catch(() => null);
  if (!isDynamicRecord(value)) throw new Error("O Cloudflare respondeu algo inesperado.");
  return value;
}

function total(groups: DynamicRecord[string]): number {
  if (!isValueArray(groups)) return 0;
  return groups.reduce<number>((sum, group) => {
    const requests = isDynamicRecord(group) && isDynamicRecord(group.sum) ? group.sum.requests : 0;
    return sum + (isNumber(requests) ? requests : 0);
  }, 0);
}
