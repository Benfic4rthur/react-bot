import { describe, expect, it } from "vitest";
import { commandOnlyReads, onlyReadsFiles } from "./read-only-command";
import { toolActivity } from "./thread-items";

describe("commandOnlyReads", () => {
  it.each([
    "cat src/a.ts src/b.ts",
    "cd /c/projeto; sed -n '40,200p' src/a.tsx; cat src/b.ts",
    'grep -rn "geloEmTerra" src testes docs | cut -c1-220; echo; ls src',
    'grep -n "mar\\b\\|placa" src/a.ts | head -30',
    "cd /c/projeto && git status --short | wc -l; git diff --stat | tail -1; git log --oneline -10",
    "git -C /c/projeto show HEAD:src/a.ts 2>/dev/null",
    'grep -rn "a > b" src --include=*.ts 2>&1 | head',
    "bash -lc 'cat src/a.ts'",
  ])("reconhece consulta: %s", (command) => {
    expect(commandOnlyReads(command)).toBe(true);
  });

  it.each([
    "cat > /tmp/ed.mjs <<'E'\nescreve\nE\nnode /tmp/ed.mjs",
    "sed -i 's/a/b/' src/a.ts",
    "sed -n 'w copia.txt' src/a.ts",
    "cat a.ts > b.ts",
    "cat a.ts | tee b.ts",
    "cat a.ts; npm test",
    "git checkout -- src/a.ts",
    "git diff --output=saida.txt",
    "find . -name '*.tmp' -delete",
    "cat $(gera-lista)",
    'echo "$(rm a.ts)"',
    "echo pronto",
    "npx tsc --noEmit",
    "cat 'sem fim",
    "",
  ])("não chama de consulta: %s", (command) => {
    expect(commandOnlyReads(command)).toBe(false);
  });
});

describe("toolActivity", () => {
  it("separa consulta de comando para o Claude e para o GPT", () => {
    const claude = (command: string) => ({ id: "1", type: "toolCall", name: "Bash", status: "in_progress", command });
    expect(toolActivity(claude("cat testes/a.test.ts"), false)).toBe("reading");
    expect(toolActivity(claude("npm test"), false)).toBe("running");
    expect(toolActivity(claude("cat src/a.ts"), true)).toBe("reviewing");
    const codex = (...types: string[]) => ({
      id: "2",
      type: "commandExecution",
      command: "powershell.exe -Command x",
      commandActions: types.map((type) => ({ type })),
    });
    expect(onlyReadsFiles(codex("read", "search"))).toBe(true);
    expect(toolActivity(codex("read"), false)).toBe("reading");
    expect(toolActivity(codex("read", "unknown"), false)).toBe("running");
  });
});
