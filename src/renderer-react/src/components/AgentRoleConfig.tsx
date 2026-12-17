import type { AgentProviderId } from "@openbot/contracts/agent-providers";
import {
  DEFAULT_JOB_ROLE_ASSIGNMENTS,
  type JobProviderAvailability,
  type JobRoleAssignments,
  type JobWorkflowRole,
} from "@openbot/contracts/ipc-jobs";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { ROLE_META, providerLabel } from "../lib/stage-meta";
import { AgentAvatar } from "./AgentAvatar";

interface AgentRoleConfigProps {
  title?: string;
  subtitle?: string;
  assignments: JobRoleAssignments;
  providers: readonly JobProviderAvailability[];
  disabled?: boolean;
  compact?: boolean;
  testIdPrefix?: string;
  onChange: (next: JobRoleAssignments) => void;
}

export function AgentRoleConfig({
  title = "Configuração dos agentes",
  subtitle,
  assignments,
  providers,
  disabled = false,
  compact = false,
  testIdPrefix = "role-select",
  onChange,
}: AgentRoleConfigProps) {
  const providerList = buildProviderOptions(providers, assignments);

  function updateRole(role: JobWorkflowRole, providerId: AgentProviderId) {
    onChange({ ...assignments, [role]: providerId });
  }

  const isDefault =
    assignments.plan === DEFAULT_JOB_ROLE_ASSIGNMENTS.plan &&
    assignments.implement === DEFAULT_JOB_ROLE_ASSIGNMENTS.implement &&
    assignments.review === DEFAULT_JOB_ROLE_ASSIGNMENTS.review &&
    assignments.evaluate === DEFAULT_JOB_ROLE_ASSIGNMENTS.evaluate;

  return (
    <div className={compact ? "space-y-3" : "space-y-4"} data-testid={`${testIdPrefix}-container`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className={compact ? "text-xs font-medium text-zinc-200" : "text-sm font-medium text-zinc-100"}>
            {title}
          </h3>
          {subtitle && <p className="mt-0.5 text-xs text-zinc-400">{subtitle}</p>}
        </div>
        {!isDefault && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange({ ...DEFAULT_JOB_ROLE_ASSIGNMENTS })}
            data-testid={`${testIdPrefix}-reset`}
            className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-[#1d1f24] px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition hover:bg-[#262930] disabled:opacity-50"
          >
            <RotateCcw className="h-3 w-3" />
            Restaurar padrão
          </button>
        )}
      </div>

      <div className={compact ? "grid grid-cols-1 gap-2 sm:grid-cols-2" : "grid grid-cols-1 gap-3 md:grid-cols-2"}>
        {ROLE_META.map((item) => {
          const selectedId = assignments[item.role];
          const availability = providerList.find((entry) => entry.providerId === selectedId);
          const unavailable = availability ? !availability.available : false;

          return (
            <div
              key={item.role}
              className={`rounded-xl border p-3 transition ${
                unavailable
                  ? "border-rose-500/40 bg-rose-950/20"
                  : "border-white/[0.07] bg-[#121316]"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`${testIdPrefix}-${item.role}`}
                  className="text-xs font-medium text-zinc-200"
                >
                  {item.title}
                </label>
                <AgentAvatar role={selectedId} size={20} />
              </div>

              {!compact && <p className="mt-0.5 text-[11px] text-zinc-500">{item.description}</p>}

              <select
                id={`${testIdPrefix}-${item.role}`}
                data-testid={`${testIdPrefix}-${item.role}`}
                value={selectedId}
                disabled={disabled}
                onChange={(event) => updateRole(item.role, event.target.value as AgentProviderId)}
                className="mt-2 h-9 w-full rounded-lg border border-white/[0.1] bg-[#191b20] px-2.5 text-xs text-zinc-100 focus:border-white/25 focus:outline-none disabled:opacity-60"
              >
                {providerList.map((option) => (
                  <option key={option.providerId} value={option.providerId} className="bg-[#16171a] text-zinc-100">
                    {option.label}
                    {option.available ? "" : " (indisponível)"}
                  </option>
                ))}
              </select>

              {unavailable && (
                <p
                  data-testid={`${testIdPrefix}-${item.role}-unavailable`}
                  className="mt-2 flex items-start gap-1.5 text-[11px] text-rose-300"
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{availability?.reason ?? "Provedor indisponível no modo atual."}</span>
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function buildProviderOptions(
  providers: readonly JobProviderAvailability[],
  assignments: JobRoleAssignments,
): JobProviderAvailability[] {
  const list: JobProviderAvailability[] = [...providers];
  const requiredIds: AgentProviderId[] = [
    "codex",
    "claude",
    "antigravity",
    assignments.plan,
    assignments.implement,
    assignments.review,
    assignments.evaluate,
  ];
  for (const id of requiredIds) {
    if (!list.some((entry) => entry.providerId === id)) {
      list.push({
        role: id === "codex" ? "gpt" : id === "claude" ? "claude" : id === "antigravity" ? "antigravity" : "other",
        providerId: id,
        label: providerLabel(id),
        available: false,
        reason: "Provedor não detectado no ambiente.",
      });
    }
  }
  return list;
}

export function findUnavailableAssignedRoles(
  assignments: JobRoleAssignments,
  providers: readonly JobProviderAvailability[],
): Array<{ role: JobWorkflowRole; roleTitle: string; providerLabel: string; reason: string }> {
  const problems: Array<{ role: JobWorkflowRole; roleTitle: string; providerLabel: string; reason: string }> = [];
  for (const meta of ROLE_META) {
    const providerId = assignments[meta.role];
    const found = providers.find((entry) => entry.providerId === providerId);
    if (found && !found.available) {
      problems.push({
        role: meta.role,
        roleTitle: meta.title,
        providerLabel: found.label,
        reason: found.reason ?? "Provedor indisponível",
      });
    }
  }
  return problems;
}
