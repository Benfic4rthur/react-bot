import type { JobPushEvent } from "@openbot/contracts/ipc-jobs";
import type { TrayJob, TrayPanelAction, TrayPanelState } from "@openbot/contracts/tray-panel";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TrayPanel } from "./TrayPanel";

afterEach(cleanup);

const working: TrayJob = {
  id: "job_1",
  name: "Meu Jogo",
  tone: "work",
  provider: "claude",
  headline: "Claude está programando",
  since: new Date(Date.now() - 83 * 60_000).toISOString(),
  now: "Tarefa 5: Desenhar oceanos",
  stage: { label: "Nesta etapa", value: "4 de 10 tarefas", percent: 40 },
  whole: { label: "Projeto inteiro", value: "Etapa 3 de 9", percent: 27 },
  quota: { agent: "Claude", fiveHours: 72, week: 8 },
  pause: "ready",
  open: null,
};

function setup(first: TrayPanelState) {
  let state = first;
  let tell: (event: JobPushEvent) => void = () => {};
  const api = {
    getTrayPanel: vi.fn(async () => state),
    trayPanelAction: vi.fn(async (_action: TrayPanelAction) => undefined),
    requestSafePause: vi.fn(async (_id: string) => {
      state = { ...state, jobs: state.jobs.map((job) => ({ ...job, pause: "asked" as const })) };
    }),
    cancelSafePause: vi.fn(async () => undefined),
    onEvent: (listener: (event: JobPushEvent) => void) => {
      tell = listener;
      return () => undefined;
    },
  };
  render(<TrayPanel api={api} />);
  return {
    api,
    change: (next: TrayPanelState) => {
      state = next;
      act(() => tell({ type: "job-updated", jobId: "job_1" }));
    },
  };
}

describe("tray panel", () => {
  it("shows the running job, asks for the safe pause and follows the changes", async () => {
    const { api, change } = setup({ jobs: [working], last: null });
    expect(await screen.findByText("Claude está programando · há 1 h 23 min")).toBeInTheDocument();
    expect(screen.getByText("Tarefa 5: Desenhar oceanos")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Nesta etapa" })).toHaveAttribute("aria-valuenow", "40");
    expect(screen.getByText("8%")).toBeInTheDocument();
    expect(api.trayPanelAction).toHaveBeenCalledWith({ type: "resize", height: expect.any(Number) });
    fireEvent.click(screen.getByRole("button", { name: "Pausar com segurança" }));
    expect(await screen.findByRole("button", { name: "Pausa pedida · cancelar" })).toBeInTheDocument();
    expect(api.requestSafePause).toHaveBeenCalledWith("job_1");
    const ready = { ...working, tone: "wait" as const, now: null, stage: null, pause: null, open: "Ver e aprovar" };
    change({ jobs: [ready], last: null });
    fireEvent.click(await screen.findByRole("button", { name: "Ver e aprovar" }));
    expect(api.trayPanelAction).toHaveBeenLastCalledWith({ type: "open", jobId: "job_1" });
  });

  it("says nothing runs and still opens, quits and closes", async () => {
    const { api } = setup({ jobs: [], last: { provider: "claude", text: "Último: Meu Jogo, pausado à 01:33" } });
    expect(await screen.findByText("Nenhum trabalho rodando")).toBeInTheDocument();
    expect(screen.getByText("Último: Meu Jogo, pausado à 01:33")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Abrir TunaBot" }));
    fireEvent.click(screen.getByRole("button", { name: "Sair do TunaBot" }));
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() =>
      expect(api.trayPanelAction.mock.calls.slice(-3)).toEqual([
        [{ type: "open" }],
        [{ type: "quit" }],
        [{ type: "close" }],
      ]),
    );
  });
});
