const SCRIPT = /assets\/index-[\w-]+\.js/u;

export function hasNewerPage(current: string, published: string): boolean {
  const running = SCRIPT.exec(current)?.[0];
  const latest = SCRIPT.exec(published)?.[0];
  return Boolean(running && latest && running !== latest);
}

function isWriting(): boolean {
  return [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")].some(
    (field) => field.value.trim() !== "",
  );
}

export async function refreshPage(jobId: string | null): Promise<void> {
  const response = await fetch("/", { cache: "no-store" });
  if (!response.ok || !hasNewerPage(document.documentElement.innerHTML, await response.text())) return;
  if (isWriting() || document.querySelector("dialog[open]")) return;
  history.replaceState(null, "", jobId ? `/#job=${encodeURIComponent(jobId)}` : "/");
  location.reload();
}
