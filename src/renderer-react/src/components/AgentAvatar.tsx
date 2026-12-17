import type { JobAgentRole } from "@openbot/contracts/ipc-jobs";
import reactbotMascotUrl from "../assets/reactbot-icon.png";

interface AgentAvatarProps {
  role: JobAgentRole | "reactbot";
  size?: number;
  className?: string;
}

export function AgentAvatar({ role, size = 28, className = "" }: AgentAvatarProps) {
  if (role === "reactbot") {
    return (
      <img
        src={reactbotMascotUrl}
        alt="ReactBot"
        width={size}
        height={size}
        className={`shrink-0 rounded-[24%] object-cover ${className}`}
      />
    );
  }

  if (role === "gpt" || role === "codex") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 36 36"
        fill="none"
        aria-hidden="true"
        className={`shrink-0 ${className}`}
      >
        <path
          d="M18 3.5C24.5 3.5 31 8.4 31.8 15.6C32.5 22 29.8 30.8 23.2 31.8C19.8 32.3 16.2 32.3 12.8 31.8C6.2 30.8 3.5 22 4.2 15.6C5 8.4 11.5 3.5 18 3.5Z"
          fill="#3B82F6"
        />
        <ellipse cx="14" cy="17.2" rx="2.1" ry="3.2" fill="#0B1220" />
        <ellipse cx="22" cy="17.2" rx="2.1" ry="3.2" fill="#0B1220" />
        <circle cx="14.7" cy="15.8" r="0.8" fill="#E0F2FE" />
        <circle cx="22.7" cy="15.8" r="0.8" fill="#E0F2FE" />
      </svg>
    );
  }

  if (role === "claude") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 36 36"
        fill="none"
        aria-hidden="true"
        className={`shrink-0 ${className}`}
      >
        <rect x="4" y="7" width="28" height="22" rx="11" fill="#8B5CF6" />
        <ellipse cx="14" cy="18" rx="2.1" ry="3" fill="#170E2E" />
        <ellipse cx="22" cy="18" rx="2.1" ry="3" fill="#170E2E" />
        <circle cx="14.7" cy="16.7" r="0.8" fill="#F3E8FF" />
        <circle cx="22.7" cy="16.7" r="0.8" fill="#F3E8FF" />
      </svg>
    );
  }

  if (role === "antigravity") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 36 36"
        fill="none"
        aria-hidden="true"
        className={`shrink-0 ${className}`}
      >
        <path
          d="M18 3.5L30.5 14.2C32.2 15.7 32.2 18.3 30.5 19.8L19.8 30.5C18.3 32 15.7 32 14.2 30.5L5.5 21.8C3.8 20.1 3.8 17.5 5.5 15.8L18 3.5Z"
          fill="#2DD4BF"
        />
        <ellipse cx="14.5" cy="17.5" rx="1.9" ry="3" fill="#072220" />
        <ellipse cx="21.5" cy="17.5" rx="1.9" ry="3" fill="#072220" />
        <circle cx="15.1" cy="16.2" r="0.75" fill="#CCFBF1" />
        <circle cx="22.1" cy="16.2" r="0.75" fill="#CCFBF1" />
      </svg>
    );
  }

  if (role === "user" || role === "system") {
    return (
      <div
        style={{ width: size, height: size }}
        className={`flex shrink-0 items-center justify-center rounded-full bg-[#2a2c32] text-xs font-medium text-zinc-200 ${className}`}
      >
        {role === "user" ? "A" : "S"}
      </div>
    );
  }

  return (
    <div
      style={{ width: size, height: size }}
      className={`flex shrink-0 items-center justify-center rounded-xl bg-sky-500/20 text-[11px] font-semibold text-sky-200 ${className}`}
    >
      {role.slice(0, 2).toUpperCase()}
    </div>
  );
}

interface QuotaRingProps {
  percentRemaining: number | null;
  secondaryPercentRemaining?: number | null;
  color: string;
  secondaryColor?: string;
  available: boolean;
  size?: number;
  strokeWidth?: number;
  label?: string;
}

export function QuotaRing({
  percentRemaining,
  secondaryPercentRemaining = null,
  color,
  secondaryColor,
  available,
  size = 28,
  strokeWidth = 3,
  label,
}: QuotaRingProps) {
  const outerRadius = (size - strokeWidth) / 2;
  const outerCirc = 2 * Math.PI * outerRadius;
  const hasSecondary = secondaryPercentRemaining !== null;
  const outerPct = hasSecondary
    ? Math.max(0, Math.min(100, secondaryPercentRemaining))
    : percentRemaining !== null
      ? Math.max(0, Math.min(100, percentRemaining))
      : available
        ? 100
        : 0;
  const innerRadius = Math.max(4, outerRadius - strokeWidth - 2);
  const innerCirc = 2 * Math.PI * innerRadius;
  const innerPct = percentRemaining !== null ? Math.max(0, Math.min(100, percentRemaining)) : 0;

  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={outerRadius}
          fill="none"
          stroke="rgba(255,255,255,0.12)"
          strokeWidth={strokeWidth}
        />
        {outerPct > 0 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={outerRadius}
            fill="none"
            stroke={available ? (hasSecondary ? (secondaryColor ?? color) : color) : "rgba(255,255,255,0.22)"}
            strokeWidth={strokeWidth}
            strokeDasharray={outerCirc}
            strokeDashoffset={outerCirc * (1 - outerPct / 100)}
            strokeLinecap="round"
          />
        )}
        {hasSecondary && (
          <>
            <circle
              cx={size / 2}
              cy={size / 2}
              r={innerRadius}
              fill="none"
              stroke="rgba(255,255,255,0.1)"
              strokeWidth={Math.max(2, strokeWidth - 0.5)}
            />
            {innerPct > 0 && (
              <circle
                cx={size / 2}
                cy={size / 2}
                r={innerRadius}
                fill="none"
                stroke={available ? color : "rgba(255,255,255,0.22)"}
                strokeWidth={Math.max(2, strokeWidth - 0.5)}
                strokeDasharray={innerCirc}
                strokeDashoffset={innerCirc * (1 - innerPct / 100)}
                strokeLinecap="round"
              />
            )}
          </>
        )}
      </svg>
      {label && (
        <span className="absolute text-[9px] font-semibold tracking-tight text-zinc-200">{label}</span>
      )}
    </div>
  );
}
