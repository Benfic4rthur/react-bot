import type { UpdateFeedCheck } from "@openbot/contracts/ipc-jobs";
import workerSource from "../../../../update-feed/worker.txt?raw";

export interface PrivateUpdatesProgress {
  code: string;
  step: number;
  address: string;
  feedUrl: string | null;
  dismissed: boolean;
}

const storageKey = (repoFullName: string) => `tunabot.private-updates.${repoFullName.toLowerCase()}`;

function newCode(): string {
  return [...crypto.getRandomValues(new Uint8Array(9))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function readPrivateUpdates(repoFullName: string): PrivateUpdatesProgress {
  const fresh = { code: newCode(), step: 0, address: "", feedUrl: null, dismissed: false };
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey(repoFullName)) ?? "null");
    if (!saved) savePrivateUpdates(repoFullName, fresh);
    return typeof saved?.code === "string" ? { ...fresh, ...saved } : fresh;
  } catch {
    return fresh;
  }
}

export function savePrivateUpdates(repoFullName: string, progress: PrivateUpdatesProgress): void {
  try {
    window.localStorage.setItem(storageKey(repoFullName), JSON.stringify(progress));
  } catch {}
}

export function deliveryCode(code: string, repoFullName: string): string {
  return workerSource.replace('const FEEDS = "";', `const FEEDS = ${JSON.stringify(`${code}/${repoFullName}`)};`);
}

export function agentRequest(feedUrl: string): string {
  return [
    "Configure a atualização automática deste programa para funcionar com o repositório privado.",
    "",
    "Na configuração do electron-builder, troque o bloco publish que usa o GitHub por este:",
    "",
    "publish:",
    "  provider: generic",
    `  url: ${feedUrl}`,
    "  useMultipleRangeRequest: false",
    "",
    "- Esse endereço entrega o latest.yml, o instalador e o .blockmap das versões publicadas no repositório. Não coloque nenhuma chave ou senha no programa.",
    "- Mantenha as proteções da atualização que o programa já tem.",
    "- Se o programa mostra as novidades de cada versão, inclua o texto delas no latest.yml.",
    "- Se o endereço não responder ou ainda não tiver versão, o programa continua funcionando normalmente.",
    "- Troque os textos, os testes e a documentação que dizem que ele consulta o GitHub.",
    "- Aumente o número da versão.",
  ].join("\n");
}

export const CHECK_MESSAGES: Record<UpdateFeedCheck["result"], string> = {
  ready: "Funcionou. O endereço está pronto para entregar as versões.",
  no_key: "O código está certo, mas a chave não foi guardada. Volte ao passo 4 e confira o nome GITHUB_TOKEN.",
  key_refused:
    "O GitHub recusou a chave. Volte ao passo 3 e confira se ela lê este repositório e tem a permissão Contents.",
  wrong_code: "O endereço respondeu, mas o código não é o do passo 2. Copie de novo, cole no lugar de tudo e publique.",
  unreachable: "O endereço não respondeu. Confira se está escrito igual ao do Cloudflare e tente de novo em um minuto.",
  invalid: "Cole o endereço inteiro, começando com https:// e terminando com workers.dev.",
};
