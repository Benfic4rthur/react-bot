import { ShieldAlert, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";

const FULL_ACCESS_DETAILS =
  "Cada etapa cria um agente com acesso total: ele pode ler, criar e alterar arquivos e rodar comandos na pasta do projeto e fora dela.";

export function AgentAccessNote() {
  const [autoApproves, setAutoApproves] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    const read = window.openbot?.app?.getApprovalAutomation;
    if (!read) return;
    void read()
      .then((preference) => {
        if (active) setAutoApproves(preference.defaultAutoApprove);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  if (autoApproves === null) return null;
  const details = autoApproves
    ? `${FULL_ACCESS_DETAILS} Eles aprovam os próprios comandos sem perguntar. O seu controle fica no "Aprovar plano", antes de mexerem em arquivos, e na aprovação final, antes de publicar no GitHub.`
    : `${FULL_ACCESS_DETAILS} A aprovação automática está desligada, e o ReactBot ainda não tem uma tela para aprovar pedidos: uma etapa que pedir permissão vai ficar parada.`;
  const Icon = autoApproves ? ShieldCheck : ShieldAlert;
  return (
    <p
      title={details}
      className={`mt-3 inline-flex cursor-help items-center gap-1.5 text-[11px] ${autoApproves ? "text-zinc-400" : "text-amber-300"}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" />
      Permissão dos agentes: acesso total · {autoApproves ? "aprovam sozinhos" : "pedem aprovação"}
    </p>
  );
}
