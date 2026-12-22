import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import { removeFolder } from "../safe-removal";

const INLINE_BRIEF = 6_000;

export interface DeliveredPrompt {
  prompt: string;
  remove: () => Promise<void>;
}

function pointerTo(path: string, content: string, subject: string): string {
  const lines = content.split(/\r?\n/u).length;
  return `[${subject}, longo demais para caber nesta mensagem, está completo no arquivo ${path} (${lines} linhas, ${content.length} caracteres). Antes de qualquer outra coisa, leia o arquivo INTEIRO, em partes, da primeira até a última linha, e siga tudo o que está nele. É um arquivo temporário do TunaBot: não edite, não apague, não inclua em commits e não o cite como parte do projeto.]`;
}

export async function deliverPrompt(
  projectPath: string,
  basePrompt: string,
  task: string,
  brief: string | null = null,
  limit: number = INPUT_LIMITS.messageText,
): Promise<DeliveredPrompt> {
  const inlineBrief =
    brief && brief.length <= INLINE_BRIEF
      ? `Pedido original do projeto inteiro, só para consulta (faça apenas a etapa de agora):\n${brief}\n\n`
      : "";
  const briefInFile = brief !== null && brief.length > INLINE_BRIEF;
  let prompt = `${inlineBrief}${basePrompt}`;
  if (!briefInFile && prompt.length <= limit) return { prompt, remove: async () => undefined };
  const parent = join(projectPath, ".tunabot");
  await mkdir(parent, { recursive: true });
  const folder = await mkdtemp(join(parent, "pedido-"));
  const remove = () => removeFolder(folder);
  try {
    await writeFile(join(folder, ".gitignore"), "*\n");
    if (briefInFile) {
      const briefPath = join(folder, "pedido-original.md");
      await writeFile(briefPath, brief);
      prompt = `[O pedido original do projeto inteiro está no arquivo ${briefPath} (${brief.length} caracteres). Procure nele e leia todas as partes que tratam da etapa de agora antes de começar, e respeite as regras gerais dele. Não comece as outras etapas. É um arquivo temporário do TunaBot: não edite, não apague e não inclua em commits.]\n\n${prompt}`;
      if (prompt.length <= limit) return { prompt, remove };
    }
    const taskPath = join(folder, "tarefa.md");
    const taskPointer = pointerTo(taskPath, task, "O pedido do usuário");
    const withTaskFile = task.length > taskPointer.length ? prompt.replaceAll(task, () => taskPointer) : prompt;
    if (withTaskFile !== prompt) await writeFile(taskPath, task);
    if (withTaskFile.length <= limit) return { prompt: withTaskFile, remove };
    const promptPath = join(folder, "instrucoes.md");
    await writeFile(promptPath, withTaskFile);
    return { prompt: pointerTo(promptPath, withTaskFile, "O conjunto de instruções desta etapa"), remove };
  } catch (error) {
    await remove();
    throw error;
  }
}
