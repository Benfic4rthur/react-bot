import type { AgentProviderId } from "@openbot/contracts/agent-providers";
import { type AgentReasoningEffort, isReasoningEffort } from "@openbot/contracts/ipc";
import {
  cloneRoleModelConfigs,
  DEFAULT_JOB_REASONING_EFFORT,
  DEFAULT_JOB_ROLE_ASSIGNMENTS,
  DEFAULT_JOB_ROLE_MODEL_CONFIGS,
  JOB_WORKFLOW_ROLES,
  type JobModelOption,
  type JobProviderAvailability,
  type JobRoleAssignments,
  type JobRoleModelConfig,
  type JobRoleModelConfigs,
  type JobWorkflowRole,
  pickLatestProviderModel,
} from "@openbot/contracts/ipc-jobs";
import { AlertTriangle, BookmarkCheck, ChevronDown, RotateCcw } from "lucide-react";
import { DEFAULT_EFFORT_OPTIONS, effortLabel, providerLabel, ROLE_META } from "../lib/stage-meta";
import { AgentAccessNote } from "./AgentAccessNote";
import { AgentAvatar } from "./AgentAvatar";

interface AgentRoleConfigProps {
  title?: string;
  subtitle?: string;
  hideTitle?: boolean;
  assignments: JobRoleAssignments;
  modelConfigs?: JobRoleModelConfigs;
  providers: readonly JobProviderAvailability[];
  disabled?: boolean;
  compact?: boolean;
  layout?: "grid" | "stack";
  idPrefix?: string;
  hasProjectDefault?: boolean;
  projectDefaultLabel?: string;
  onChange: (next: JobRoleAssignments) => void;
  onChangeModelConfigs?: (next: JobRoleModelConfigs) => void;
  onSaveAsProjectDefault?: () => void;
  onResetProjectDefault?: () => void;
}

export function AgentRoleConfig({
  title = "Configuração dos agentes",
  subtitle,
  hideTitle = false,
  assignments,
  modelConfigs,
  providers,
  disabled = false,
  compact = false,
  layout = "grid",
  idPrefix = "role-select",
  hasProjectDefault = false,
  projectDefaultLabel,
  onChange,
  onChangeModelConfigs,
  onSaveAsProjectDefault,
  onResetProjectDefault,
}: AgentRoleConfigProps) {
  const providerList = buildProviderOptions(providers, assignments);
  const currentModels = modelConfigs ?? DEFAULT_JOB_ROLE_MODEL_CONFIGS;

  function updateRole(role: JobWorkflowRole, providerId: AgentProviderId) {
    onChange({ ...assignments, [role]: providerId });
  }

  function updateModel(role: JobWorkflowRole, modelId: string) {
    if (!onChangeModelConfigs) return;
    const next = cloneRoleModelConfigs(currentModels);
    next[role] = { ...next[role], model: modelId.trim() || null };
    onChangeModelConfigs(next);
  }

  function updateEffort(role: JobWorkflowRole, rawEffort: string) {
    if (!onChangeModelConfigs) return;
    const next = cloneRoleModelConfigs(currentModels);
    const effort: AgentReasoningEffort | null = rawEffort && isReasoningEffort(rawEffort) ? rawEffort : null;
    next[role] = { ...next[role], reasoningEffort: effort };
    onChangeModelConfigs(next);
  }

  function updateFallback(role: JobWorkflowRole, patch: FallbackPatch) {
    if (!onChangeModelConfigs) return;
    const next = cloneRoleModelConfigs(currentModels);
    next[role] = { ...next[role], ...patch };
    onChangeModelConfigs(next);
  }

  function resetAll() {
    onChange({ ...DEFAULT_JOB_ROLE_ASSIGNMENTS });
    onChangeModelConfigs?.(cloneRoleModelConfigs(DEFAULT_JOB_ROLE_MODEL_CONFIGS));
  }

  const isDefaultRoles = JOB_WORKFLOW_ROLES.every((role) => assignments[role] === DEFAULT_JOB_ROLE_ASSIGNMENTS[role]);
  const isDefaultModels =
    !modelConfigs ||
    JOB_WORKFLOW_ROLES.every(
      (role) =>
        currentModels[role].model === null &&
        !currentModels[role].fallbackProviderId &&
        (currentModels[role].reasoningEffort ?? DEFAULT_JOB_REASONING_EFFORT) === DEFAULT_JOB_REASONING_EFFORT,
    );
  const isDefault = isDefaultRoles && isDefaultModels;

  const containerClass =
    layout === "stack"
      ? "space-y-2.5"
      : compact
        ? "grid grid-cols-1 gap-2 sm:grid-cols-2"
        : "grid grid-cols-1 gap-3 md:grid-cols-2";

  return (
    <div className={compact ? "space-y-3" : "space-y-4"}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        {(!hideTitle || subtitle) && (
          <div className="min-w-0">
            {!hideTitle && (
              <div className="flex flex-wrap items-center gap-2">
                <h3 className={compact ? "text-xs font-medium text-zinc-200" : "text-sm font-medium text-zinc-100"}>
                  {title}
                </h3>
                {projectDefaultLabel && (
                  <span className="rounded-full border border-white/[0.1] bg-white/[0.05] px-2 py-0.5 text-[10px] font-medium text-zinc-300">
                    {projectDefaultLabel}
                  </span>
                )}
              </div>
            )}
            {subtitle && (
              <p className={hideTitle ? "text-xs text-zinc-400" : "mt-0.5 text-xs text-zinc-400"}>{subtitle}</p>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          {onSaveAsProjectDefault && (
            <button
              type="button"
              disabled={disabled}
              onClick={onSaveAsProjectDefault}
              title="Salva esta escolha de agentes, modelos e esforço como padrão para novos trabalhos deste projeto"
              className="inline-flex items-center gap-1 rounded-lg border border-blue-400/30 bg-blue-500/12 px-2.5 py-1 text-[11px] font-medium text-blue-200 transition hover:bg-blue-500/20 disabled:opacity-50"
            >
              <BookmarkCheck className="h-3 w-3" />
              Salvar no projeto
            </button>
          )}
          {hasProjectDefault && onResetProjectDefault && (
            <button
              type="button"
              disabled={disabled}
              onClick={onResetProjectDefault}
              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-[#1d1f24] px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition hover:bg-[#262930] disabled:opacity-50"
            >
              Usar padrão global
            </button>
          )}
          {!isDefault && (
            <button
              type="button"
              disabled={disabled}
              onClick={resetAll}
              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-[#1d1f24] px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition hover:bg-[#262930] disabled:opacity-50"
            >
              <RotateCcw className="h-3 w-3" />
              Restaurar padrão
            </button>
          )}
        </div>
      </div>

      <div className={containerClass}>
        {ROLE_META.map((item) => {
          const selectedId = assignments[item.role];
          const availability = providerList.find((entry) => entry.providerId === selectedId);
          const unavailable = availability ? !availability.available : false;
          const roleModel = currentModels[item.role];
          const models = buildModelOptions(availability?.models ?? [], roleModel.model, selectedId);
          const latestModel = pickLatestProviderModel(selectedId, availability?.models ?? []);
          const extraModels = latestModel ? models.filter((entry) => entry.id !== latestModel.id) : models;
          const activeModelOption = roleModel.model
            ? models.find((entry) => entry.id === roleModel.model)
            : latestModel;
          const displayedEffort = roleModel.reasoningEffort ?? DEFAULT_JOB_REASONING_EFFORT;
          const effortOptions = buildEffortOptions(activeModelOption, displayedEffort);

          return (
            <div
              key={item.role}
              className={`rounded-xl border p-3 transition ${
                unavailable ? "border-rose-500/40 bg-rose-950/20" : "border-white/[0.07] bg-[#121316]"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <label htmlFor={`${idPrefix}-${item.role}`} className="text-xs font-medium text-zinc-200">
                  {item.title}
                </label>
                <AgentAvatar agent={selectedId} size={20} />
              </div>

              {!compact && <p className="mt-0.5 text-[11px] text-zinc-500">{item.description}</p>}

              <select
                id={`${idPrefix}-${item.role}`}
                value={selectedId}
                disabled={disabled}
                onChange={(event) => {
                  const next = providerList.find((option) => option.providerId === event.target.value);
                  if (next) updateRole(item.role, next.providerId);
                }}
                className="mt-2 h-8 w-full rounded-lg border border-white/[0.1] bg-[#191b20] px-2.5 text-xs text-zinc-100 focus:border-white/25 focus:outline-none disabled:opacity-60"
              >
                {providerList.map((option) => (
                  <option key={option.providerId} value={option.providerId} className="bg-[#16171a] text-zinc-100">
                    {providerLabel(option.providerId)}
                    {option.available ? "" : " (indisponível)"}
                  </option>
                ))}
              </select>

              {onChangeModelConfigs && (
                <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-[minmax(0,1fr)_104px]">
                  <div>
                    <label
                      htmlFor={`${idPrefix}-${item.role}-model`}
                      className="mb-1 block text-[10px] font-medium text-zinc-400"
                    >
                      Modelo
                    </label>
                    <select
                      id={`${idPrefix}-${item.role}-model`}
                      aria-label={`Modelo de ${item.title}`}
                      value={roleModel.model ?? ""}
                      disabled={disabled}
                      onChange={(event) => updateModel(item.role, event.target.value)}
                      className="h-8 w-full rounded-lg border border-white/[0.08] bg-[#16181d] px-2 text-[11px] text-zinc-200 focus:border-white/25 focus:outline-none disabled:opacity-60"
                    >
                      <option value="" className="bg-[#16171a] text-zinc-200">
                        {latestModel ? `${latestModel.name} (padrão)` : "Último do provedor (padrão)"}
                      </option>
                      {extraModels.map((model) => (
                        <option key={model.id} value={model.id} className="bg-[#16171a] text-zinc-100">
                          {model.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor={`${idPrefix}-${item.role}-effort`}
                      className="mb-1 block text-[10px] font-medium text-zinc-400"
                    >
                      Esforço
                    </label>
                    <select
                      id={`${idPrefix}-${item.role}-effort`}
                      aria-label={`Esforço de ${item.title}`}
                      value={displayedEffort}
                      disabled={disabled}
                      onChange={(event) => updateEffort(item.role, event.target.value)}
                      className="h-8 w-full rounded-lg border border-white/[0.08] bg-[#16181d] px-2 text-[11px] text-zinc-200 focus:border-white/25 focus:outline-none disabled:opacity-60"
                    >
                      {effortOptions.map((effort) => (
                        <option key={effort} value={effort} className="bg-[#16171a] text-zinc-100">
                          {effortLabel(effort)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {onChangeModelConfigs && (
                <FallbackSection
                  idPrefix={`${idPrefix}-${item.role}`}
                  roleTitle={item.title}
                  config={roleModel}
                  primaryId={selectedId}
                  providerList={providerList}
                  disabled={disabled}
                  onChange={(patch) => updateFallback(item.role, patch)}
                />
              )}

              {unavailable && (
                <p className="mt-2 flex items-start gap-1.5 text-[11px] text-rose-300">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{availability?.reason ?? "Provedor indisponível no modo atual."}</span>
                </p>
              )}
            </div>
          );
        })}
      </div>
      <AgentAccessNote />
    </div>
  );
}

type FallbackPatch = Pick<JobRoleModelConfig, "fallbackProviderId" | "fallbackModel" | "fallbackReasoningEffort">;

const FALLBACK_SELECT_CLASS =
  "h-8 w-full rounded-lg border border-white/[0.08] bg-[#16181d] px-2 text-[11px] text-zinc-200 focus:border-white/25 focus:outline-none disabled:opacity-60";

function FallbackSection({
  idPrefix,
  roleTitle,
  config,
  primaryId,
  providerList,
  disabled,
  onChange,
}: {
  idPrefix: string;
  roleTitle: string;
  config: JobRoleModelConfig;
  primaryId: AgentProviderId;
  providerList: readonly JobProviderAvailability[];
  disabled: boolean;
  onChange: (patch: FallbackPatch) => void;
}) {
  const fallbackId =
    config.fallbackProviderId && config.fallbackProviderId !== primaryId ? config.fallbackProviderId : null;
  const availability = fallbackId ? providerList.find((entry) => entry.providerId === fallbackId) : undefined;
  const models = fallbackId
    ? buildModelOptions(availability?.models ?? [], config.fallbackModel ?? null, fallbackId)
    : [];
  const latestModel = fallbackId ? pickLatestProviderModel(fallbackId, availability?.models ?? []) : undefined;
  const extraModels = latestModel ? models.filter((entry) => entry.id !== latestModel.id) : models;
  const activeModel = config.fallbackModel ? models.find((entry) => entry.id === config.fallbackModel) : latestModel;
  const effort = config.fallbackReasoningEffort ?? DEFAULT_JOB_REASONING_EFFORT;
  const efforts = buildEffortOptions(activeModel, effort);
  const summary = fallbackId
    ? `${providerLabel(fallbackId)} · ${activeModel?.name ?? "modelo padrão"} · ${effortLabel(effort)}`
    : "Nenhuma";

  return (
    <details className="group mt-2 rounded-lg border border-white/[0.06] bg-[#15161a]">
      <summary
        title="Se a franquia do agente principal acabar, a reserva assume este papel, recebe o contexto e continua de onde parou."
        className="flex cursor-pointer list-none items-center justify-between gap-2 px-2.5 py-1.5 text-[11px] text-zinc-300 [&::-webkit-details-marker]:hidden"
      >
        <span className="min-w-0 truncate">
          <span className="text-zinc-500">Reserva: </span>
          {summary}
        </span>
        <ChevronDown className="h-3 w-3 shrink-0 text-zinc-500 transition group-open:rotate-180" />
      </summary>
      <div className="space-y-1.5 border-t border-white/[0.06] px-2.5 pb-2.5 pt-2">
        <p className="text-[10px] leading-snug text-zinc-500">
          Assume este papel se a franquia de {providerLabel(primaryId)} acabar e continua de onde parou.
        </p>
        <select
          id={`${idPrefix}-fallback`}
          aria-label={`Agente reserva de ${roleTitle}`}
          value={fallbackId ?? ""}
          disabled={disabled}
          onChange={(event) => {
            const next = providerList.find((option) => option.providerId === event.target.value)?.providerId ?? null;
            onChange({ fallbackProviderId: next, fallbackModel: null, fallbackReasoningEffort: null });
          }}
          className={FALLBACK_SELECT_CLASS}
        >
          <option value="" className="bg-[#16171a] text-zinc-200">
            Nenhuma: esperar a franquia renovar
          </option>
          {providerList
            .filter((option) => option.providerId !== primaryId)
            .map((option) => (
              <option key={option.providerId} value={option.providerId} className="bg-[#16171a] text-zinc-100">
                {providerLabel(option.providerId)}
                {option.available ? "" : " (indisponível)"}
              </option>
            ))}
        </select>
        {fallbackId && (
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[minmax(0,1fr)_104px]">
            <select
              aria-label={`Modelo da reserva de ${roleTitle}`}
              value={config.fallbackModel ?? ""}
              disabled={disabled}
              onChange={(event) => onChange({ fallbackModel: event.target.value.trim() || null })}
              className={FALLBACK_SELECT_CLASS}
            >
              <option value="" className="bg-[#16171a] text-zinc-200">
                {latestModel ? `${latestModel.name} (padrão)` : "Último do provedor (padrão)"}
              </option>
              {extraModels.map((model) => (
                <option key={model.id} value={model.id} className="bg-[#16171a] text-zinc-100">
                  {model.name}
                </option>
              ))}
            </select>
            <select
              aria-label={`Esforço da reserva de ${roleTitle}`}
              value={effort}
              disabled={disabled}
              onChange={(event) => {
                const raw = event.target.value;
                onChange({ fallbackReasoningEffort: isReasoningEffort(raw) ? raw : null });
              }}
              className={FALLBACK_SELECT_CLASS}
            >
              {efforts.map((option) => (
                <option key={option} value={option} className="bg-[#16171a] text-zinc-100">
                  {effortLabel(option)}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
    </details>
  );
}

function buildModelOptions(
  available: readonly JobModelOption[],
  selectedModelId: string | null,
  providerId: AgentProviderId,
): JobModelOption[] {
  const list = [...available];
  if (selectedModelId && !list.some((entry) => entry.id === selectedModelId)) {
    list.unshift({
      provider: providerId,
      id: selectedModelId,
      name: `${selectedModelId} (salvo)`,
      defaultReasoningEffort: "medium",
      supportedReasoningEfforts: [...DEFAULT_EFFORT_OPTIONS],
    });
  }
  return list;
}

function buildEffortOptions(
  selectedModel: JobModelOption | undefined,
  currentEffort: AgentReasoningEffort | null,
): AgentReasoningEffort[] {
  const base =
    selectedModel && selectedModel.supportedReasoningEfforts.length > 0
      ? [...selectedModel.supportedReasoningEfforts]
      : [...DEFAULT_EFFORT_OPTIONS];
  if (currentEffort && !base.includes(currentEffort)) {
    base.push(currentEffort);
  }
  return base;
}

const ALLOWED_PROVIDER_IDS: readonly AgentProviderId[] = ["codex", "claude", "antigravity"];

function buildProviderOptions(
  providers: readonly JobProviderAvailability[],
  assignments: JobRoleAssignments,
): JobProviderAvailability[] {
  const orderedIds: AgentProviderId[] = [...ALLOWED_PROVIDER_IDS];
  for (const assignedId of [assignments.plan, assignments.implement, assignments.review, assignments.evaluate]) {
    if (!orderedIds.includes(assignedId)) orderedIds.push(assignedId);
  }
  const byId = new Map(providers.map((entry) => [entry.providerId, entry]));
  return orderedIds.map((id) => {
    const existing = byId.get(id);
    if (existing) return existing;
    return {
      role: id === "codex" ? "gpt" : id === "claude" ? "claude" : id === "antigravity" ? "antigravity" : "other",
      providerId: id,
      label: providerLabel(id),
      available: false,
      reason: "Provedor não detectado no ambiente.",
      models: [],
    };
  });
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
