const { _electron } = require("playwright-core");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  assert = require("node:assert/strict");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "tuna-931-ui-")),
  profile = path.join(root, "profile"),
  folder = path.join(root, "Demo");
fs.mkdirSync(folder);
function git(...args) {
  require("node:child_process").execFileSync("git", args, { cwd: folder, windowsHide: true });
}
git("init", "-b", "main");
fs.writeFileSync(path.join(folder, "README.md"), "# Demo");
git("add", ".");
git("-c", "user.name=Test", "-c", "user.email=t@example.invalid", "commit", "-m", "Test");
(async () => {
  const app = await _electron.launch({
    executablePath: require("electron"),
    args: [path.resolve("out-react/main/start.js"), "--user-data-dir=" + profile],
    env: {
      ...process.env,
      CODEX_HOME: path.join(root, ".codex"),
      CLAUDE_CONFIG_DIR: path.join(root, ".claude"),
      GIT_ALLOW_PROTOCOL: "file",
      GH_CONFIG_DIR: path.join(root, "gh"),
    },
    timeout: 30000,
  });
  let p;
  try {
    p = await app.firstWindow({ timeout: 45000 });
    p.setDefaultTimeout(18000);
    assert.equal(await app.evaluate(({ app }) => app.getPath("userData")), profile);

    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    }, folder);
    const button = (name) => p.getByRole("button", { name, exact: typeof name === "string" }).first();
    await button("Novo trabalho").click();
    await button("Onboarding").click();
    const live = p.getByRole("switch", { name: "Agentes reais" });
    if ((await live.getAttribute("aria-checked")) === "true") await live.click();
    await p.waitForFunction(
      () =>
        document.querySelector('button[role=switch][aria-label="Agentes reais"]')?.getAttribute("aria-checked") ===
        "false",
    );
    await button("Escolher pasta do projeto").click();
    await button(/Projeto próprio/).click();
    await p.locator("#onboarding-name").fill("Teste UI");
    await button("Iniciar Onboarding").click();
    await button("Abrir projeto de manutenção").click({ timeout: 25000 });
    await button("Auditar").click();
    await button("Projeto completo").waitFor();
    const diff = button("Alterações da tarefa/branch");
    await p
      .getByText(/Sem diferenças em relação/)
      .first()
      .waitFor();
    assert(await diff.isDisabled());
    fs.writeFileSync(path.join(folder, "novo.txt"), "test");
    await button("Atualizar diff").click();
    await p
      .getByText(/1 não rastreados/)
      .first()
      .waitFor();
    assert(await diff.isEnabled());
    await diff.click();
    await button("Cancelar análise").click();
    await p.getByText("Auditoria cancelada.").first().waitFor();
    console.log("PASS: Onboarding, manutenção, Auditar, elegibilidade, cancelamento");
    git("checkout", "-q", "-b", "manual");
    git("add", "novo.txt");
    git("-c", "user.name=Test", "-c", "user.email=t@example.invalid", "commit", "-m", "manual");
    fs.appendFileSync(path.join(folder, "README.md"), "local");
    await button("Atualizar diff").click();
    await p
      .getByText(/1 commits · 1 alterações locais · 0 não rastreados/)
      .first()
      .waitFor();
    await diff.click();
    await p
      .locator("dialog select option")
      .filter({ hasText: /completed/ })
      .first()
      .waitFor({ state: "attached", timeout: 35000 });
    await button("Alterações da tarefa/branch").click();
    await p
      .getByText(/Possivelmente resolvidos/)
      .first()
      .waitFor({ timeout: 35000 });
    assert.equal(await p.locator("dialog select option").count(), 3);
    console.log("PASS: diff de commits e alteração local em branch manual, reauditoria e comparação");
    await button("Fechar").click();
    await button("Projetos").click();
    const legacy = path.join(root, "Legado");
    require("node:child_process").execFileSync("git", ["clone", "--quiet", folder, legacy], { windowsHide: true });
    require("node:child_process").execFileSync("git", ["remote", "remove", "origin"], {
      cwd: legacy,
      windowsHide: true,
    });
    await app.evaluate(({ dialog }, legacy) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [legacy] });
    }, legacy);
    await button("Novo trabalho").click();
    await button("Projeto de manutenção").click();
    if ((await live.getAttribute("aria-checked")) === "true") await live.click();
    await p.waitForFunction(
      () =>
        document.querySelector('button[role=switch][aria-label="Agentes reais"]')?.getAttribute("aria-checked") ===
        "false",
    );
    await button("Escolher pasta do sistema").click();
    await button("Abrir projeto de manutenção").click();
    await button("Configurar Git").waitFor();
    await p.reload();
    await p.getByText("Manutenção Legado", { exact: true }).first().click();
    await button("Auditar").waitFor();
    await button("Auditar").click();
    await button("Projeto completo").click();
    await p
      .locator("dialog select option")
      .filter({ hasText: /completed/ })
      .first()
      .waitFor({ state: "attached", timeout: 35000 });
    await button("Fechar").click();
    console.log("PASS: auditoria completa sem política, tarefa ou branch gerenciada");
    await button("Configurar Git").click();
    await button("Alterar").click();
    const owner = p.getByLabel("Propriedade do projeto");
    assert.equal(await owner.inputValue(), "");
    assert(await button("Salvar").isDisabled());
    await owner.selectOption("collaborative");
    assert(await button("Salvar").isDisabled());
    await owner.selectOption("own");
    assert.equal(await p.getByLabel("Estratégia de branches").inputValue(), "local_only");
    await button("Salvar").click();
    await button("Projeto e Git").waitFor();
    console.log("PASS: manutenção sem política, confirmação obrigatória e somente local");
  } catch (e) {
    if (p)
      console.log(
        (
          await p
            .locator("dialog[open]")
            .first()
            .textContent({ timeout: 500 })
            .catch(() => "")
        ).slice(0, 550),
      );
    throw e;
  } finally {
    await app.evaluate(({ app }) => app.exit()).catch(() => {});
  }
})().catch((e) => {
  console.log(e.stack.slice(0, 620));
  process.exitCode = 1;
});
