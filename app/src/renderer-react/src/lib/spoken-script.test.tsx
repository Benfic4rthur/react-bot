import { describe, expect, it } from "vitest";
import { spokenScript } from "./spoken-script";

describe("leitura de tabelas", () => {
  it("preserva as sete respostas em frases completas, uma por linha", () => {
    const script = spokenScript(`| Recurso | Disponível |
| --- | --- |
| Clonagem de voz | ✅ |
| Respostas autônomas | ✅ |
| Microfone virtual | ✅ |
| Avatar digital realista | ❌ |
| Sincronização labial | ❌ |
| Expressões faciais por IA | ❌ |
| Câmera virtual | ❌ |`);
    expect(script.map((chunk) => chunk.text)).toEqual([
      "Tabela com 7 linhas.",
      "Clonagem de voz, disponível.",
      "Respostas autônomas, disponíveis.",
      "Microfone virtual, disponível.",
      "Avatar digital realista, não disponível.",
      "Sincronização labial, não disponível.",
      "Expressões faciais por IA, não disponíveis.",
      "Câmera virtual, não disponível.",
    ]);
    expect(script.map((chunk) => chunk.pauseMs)).toEqual([320, 320, 320, 320, 320, 320, 320, 450]);
    expect(new Set(script.map((chunk) => chunk.block)).size).toBe(1);
  });

  it("mantém os cabeçalhos em comparações e lê marcas isoladas como sim ou não", () => {
    const script = spokenScript("| Item | A | B |\n|---|---|---|\n| Voz | ✔️ | ✖️ |");
    expect(script.map((chunk) => chunk.text)).toEqual(["Tabela com 1 linha.", "Item: Voz;", "A: sim;", "B: não."]);
  });

  it("preserva valores escritos, números, formatação e texto fora da tabela", () => {
    const script = spokenScript("**Resumo** ✅\n\n| Produto | Preço |\n|---|---|\n| **Básico** | 10 |\n\nFim.");
    expect(script.map((chunk) => chunk.text)).toEqual([
      "Resumo",
      "Tabela com 1 linha.",
      "Produto: Básico;",
      "Preço: 10.",
      "Fim.",
    ]);
  });
});
