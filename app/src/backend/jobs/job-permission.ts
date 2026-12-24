import type { AgentApproval } from "@openbot/contracts/ipc";
import type { JobPermission } from "@openbot/contracts/ipc-jobs";

const DELETES = /(^|[\s;|&"'({])(remove-item|rm|rmdir|rd|del|erase|unlink|ri)\s/iu;
const DETAIL_LIMIT = 4_000;

export function describePermission(id: string, agent: string, approval: AgentApproval): JobPermission {
  const detail = [approval.command, approval.grantRoot, ...(approval.permissions?.fileSystem?.write ?? [])]
    .filter((line): line is string => Boolean(line?.trim()))
    .join("\n");
  return {
    id,
    agent,
    title: `${agent} pede permissão para ${wanted(approval)}`,
    detail: detail.slice(0, DETAIL_LIMIT) || null,
    askedAt: new Date().toISOString(),
  };
}

function wanted({ kind, command }: AgentApproval): string {
  if (kind === "file-change") return "alterar arquivos";
  if (kind === "permissions") return "acessar mais coisas do computador";
  return command && DELETES.test(command) ? "apagar arquivos ou pastas" : "rodar um comando";
}
