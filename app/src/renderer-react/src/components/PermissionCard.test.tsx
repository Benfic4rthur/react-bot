import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PermissionCard } from "./PermissionCard";

afterEach(cleanup);

it("shows what the agent wants to do and sends the answer", () => {
  const onAnswer = vi.fn();
  const permission = {
    id: "pedido",
    agent: "GPT (Codex)",
    title: "GPT (Codex) pede permissão para apagar arquivos ou pastas",
    detail: "Remove-Item testes",
    askedAt: "2026-12-24T15:00:00.000Z",
  };
  render(<PermissionCard permission={permission} busy={false} onAnswer={onAnswer} />);
  expect(screen.getByRole("region", { name: "Pedido de permissão" })).toHaveTextContent("Remove-Item testes");
  fireEvent.click(screen.getByRole("button", { name: "Permitir" }));
  fireEvent.click(screen.getByRole("button", { name: "Recusar" }));
  expect(onAnswer.mock.calls).toEqual([
    ["pedido", true],
    ["pedido", false],
  ]);
});
