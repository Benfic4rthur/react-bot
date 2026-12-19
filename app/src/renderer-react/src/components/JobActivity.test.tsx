import type { JobTimelineEvent } from "@openbot/contracts/ipc-jobs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StageReceipt } from "./JobActivity";

afterEach(() => {
  cleanup();
});

function makeEvent(overrides: Partial<JobTimelineEvent>): JobTimelineEvent {
  return {
    id: "evt_1",
    jobId: "job_1",
    kind: "review_report",
    actor: "antigravity",
    stage: "antigravity_review",
    title: "Antigravity encontrou 2 pontos",
    body: "",
    metadata: {},
    createdAt: "2026-12-19T14:20:00.000Z",
    ...overrides,
  };
}

describe("StageReceipt", () => {
  it("renderiza resposta longa recolhida com resumo limpo, formata Markdown ao abrir e expõe Copiar e Ouvir", () => {
    const onOpenLink = vi.fn(async () => "opened" as const);
    const longMarkdown = [
      "**VEREDICTO: CORRECOES_NECESSARIAS**",
      "",
      "### Achados Críticos",
      "",
      "1. **Busca contínua falha:** veja [taskQueue.ts](file:///C:/projetos/Busca-vagas/src/taskQueue.ts#L10) para detalhes.",
      "2. **Campos por vírgula:** ajuste o estado local antes do salvamento.",
      "3. **IPC sem validação:** valide com Zod no processo principal.",
      "4. **Rate limit Groq:** preserve a janela diária separada do TPM.",
      "5. **Ícones no instalador:** inclua os arquivos no pacote Windows.",
      "",
      "| Verificação | Resultado |",
      "|---|---|",
      "| `npm test` | Passou (29/29) |",
    ].join("\n");

    render(
      <StageReceipt
        event={makeEvent({ body: longMarkdown })}
        usage={{ providerId: "antigravity", newTokens: 14_000, cachedTokens: 0, outputTokens: 600, quota: null }}
        onOpenLink={onOpenLink}
      />,
    );

    const toggle = screen.getByRole("button", { name: /Revisor · Antigravity/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: "Copiar resposta" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ouvir resposta" })).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Achados Críticos")).toBeInTheDocument();
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByText("Passou (29/29)")).toBeInTheDocument();

    const fileLink = screen.getByRole("button", { name: "taskQueue.ts" });
    fireEvent.click(fileLink);
    expect(onOpenLink).toHaveBeenCalledWith("file:///C:/projetos/Busca-vagas/src/taskQueue.ts#L10");
  });

  it("exibe respostas curtas já abertas e formatadas em Markdown", () => {
    render(
      <StageReceipt
        event={makeEvent({
          id: "evt_short",
          kind: "decision",
          actor: "codex",
          stage: "gpt_evaluate",
          body: "Avaliei a revisão e encontrei **2 ajustes obrigatórios** antes da aprovação.",
          metadata: { decision: "request_corrections" },
        })}
      />,
    );

    const toggle = screen.getByRole("button", { name: /Avaliador · GPT/ });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("2 ajustes obrigatórios").closest("strong")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Copiar resposta" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ouvir resposta" })).toBeInTheDocument();
  });

  it("substitui marcadores antigos sem acento por português acentuado", () => {
    render(
      <StageReceipt
        event={makeEvent({
          id: "evt_unaccented",
          kind: "decision",
          actor: "codex",
          stage: "gpt_evaluate",
          body: "DECISAO: PRONTO_PARA_APROVACAO\nTudo verificado e pronto.",
          metadata: { decision: "ready_for_approval" },
        })}
      />,
    );

    expect(screen.queryByText(/PRONTO_PARA_APROVACAO/)).toBeNull();
    expect(screen.getByText(/Pronto para aprovação/)).toBeInTheDocument();
  });
});
