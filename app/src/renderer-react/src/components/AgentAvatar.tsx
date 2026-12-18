import { type ProviderLogoVariant, providerLogoShape } from "@openbot/brand/provider-logo-shape";
import type { JobAgentRole } from "@openbot/contracts/ipc-jobs";
import type { ReactNode } from "react";
import reactbotMascotUrl from "../assets/reactbot-icon.png";
import {
  type AgentAppearance,
  coreProviderForRole,
  type MascotExpression,
  type MascotMood,
  type MascotShape,
  useAgentAppearances,
  useUserAvatar,
} from "../lib/agent-appearance";

interface AgentAvatarProps {
  agent: JobAgentRole | "reactbot";
  size?: number;
  mood?: MascotMood;
  appearanceOverride?: AgentAppearance;
  className?: string;
}

export function AgentAvatar({
  agent: role,
  size = 28,
  mood = "idle",
  appearanceOverride,
  className = "",
}: AgentAvatarProps) {
  const appearances = useAgentAppearances();
  const userAvatar = useUserAvatar();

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

  const coreId = coreProviderForRole(role);
  const profile = appearanceOverride ?? (coreId ? appearances[coreId] : undefined);
  if (profile) {
    const isWorking = mood === "working";
    const isSleeping = mood === "sleeping";
    const isIdle = mood === "idle" || mood === "waiting";
    return (
      <span
        data-mood={mood}
        style={{ width: size, height: size }}
        className={`relative inline-flex shrink-0 items-center justify-center overflow-visible ${className}`}
      >
        {isWorking && (
          <span
            aria-hidden="true"
            className="rb-avatar-halo pointer-events-none absolute inset-0 rounded-full"
            style={{
              background: `radial-gradient(circle, ${profile.color}66 0%, ${profile.color}00 72%)`,
            }}
          />
        )}
        <svg
          width={size}
          height={size}
          viewBox="0 0 36 36"
          fill="none"
          aria-hidden="true"
          className={`relative shrink-0 ${isWorking ? "rb-avatar-working" : isSleeping ? "rb-avatar-sleeping" : ""}`}
        >
          <MascotBody shape={profile.shape} color={profile.color} />
          <g className={isWorking ? "rb-avatar-eyes-working" : isIdle ? "rb-avatar-eyes-idle" : ""}>
            <MascotFace expression={profile.expression} working={isWorking} sleeping={isSleeping} />
          </g>
        </svg>
        {isSleeping && size >= 22 && (
          <>
            <span aria-hidden="true" className="rb-sleep-z rb-sleep-z-1">
              z
            </span>
            <span aria-hidden="true" className="rb-sleep-z rb-sleep-z-2">
              Z
            </span>
            <span aria-hidden="true" className="rb-sleep-z rb-sleep-z-3">
              Z
            </span>
          </>
        )}
        {isWorking && (
          <span
            aria-hidden="true"
            className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#111214]"
            style={{ backgroundColor: profile.color }}
          />
        )}
      </span>
    );
  }

  if (role === "user") {
    const isWaiting = mood === "waiting" || mood === "working";
    const glowColor = userAvatar.color;
    return (
      <span
        data-mood={mood}
        style={{ width: size, height: size }}
        className={`relative inline-flex shrink-0 items-center justify-center ${className}`}
      >
        {isWaiting && (
          <span
            aria-hidden="true"
            className="rb-avatar-halo pointer-events-none absolute inset-0 rounded-full"
            style={{
              background: `radial-gradient(circle, ${glowColor}70 0%, ${glowColor}00 72%)`,
            }}
          />
        )}
        {userAvatar.mode === "photo" && userAvatar.photoDataUrl ? (
          <img
            src={userAvatar.photoDataUrl}
            alt="Seu avatar"
            width={size}
            height={size}
            className={`relative shrink-0 rounded-full object-cover ring-1 ring-white/20 ${isWaiting ? "rb-avatar-working" : ""}`}
            style={{ width: size, height: size }}
          />
        ) : userAvatar.mode === "mascot" ? (
          <svg
            width={size}
            height={size}
            viewBox="0 0 36 36"
            fill="none"
            aria-hidden="true"
            className={`relative shrink-0 ${isWaiting ? "rb-avatar-working" : ""}`}
          >
            <MascotBody shape={userAvatar.shape} color={userAvatar.color} />
            <g className={isWaiting ? "rb-avatar-eyes-working" : "rb-avatar-eyes-idle"}>
              <MascotFace expression={userAvatar.expression} working={isWaiting} />
            </g>
          </svg>
        ) : (
          <div
            style={{ width: size, height: size, backgroundColor: userAvatar.color }}
            className={`relative flex shrink-0 items-center justify-center rounded-full text-xs font-semibold text-[#111214] ${isWaiting ? "rb-avatar-working" : ""}`}
          >
            {userAvatar.initial}
          </div>
        )}
        {isWaiting && (
          <span
            aria-hidden="true"
            className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#111214] bg-teal-400"
          />
        )}
      </span>
    );
  }

  if (role === "system") {
    return (
      <div
        style={{ width: size, height: size }}
        className={`flex shrink-0 items-center justify-center rounded-full bg-[#2a2c32] text-xs font-medium text-zinc-200 ${className}`}
      >
        S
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

function MascotBody({ shape, color }: { shape: MascotShape; color: string }) {
  switch (shape) {
    case "droplet":
      return (
        <path
          d="M18 3.5C24.5 3.5 31 8.4 31.8 15.6C32.5 22 29.8 30.8 23.2 31.8C19.8 32.3 16.2 32.3 12.8 31.8C6.2 30.8 3.5 22 4.2 15.6C5 8.4 11.5 3.5 18 3.5Z"
          fill={color}
        />
      );
    case "pill":
      return <rect x="4" y="7" width="28" height="22" rx="11" fill={color} />;
    case "diamond":
      return (
        <path
          d="M18 3.5L30.5 14.2C32.2 15.7 32.2 18.3 30.5 19.8L19.8 30.5C18.3 32 15.7 32 14.2 30.5L5.5 21.8C3.8 20.1 3.8 17.5 5.5 15.8L18 3.5Z"
          fill={color}
        />
      );
    case "round":
      return <circle cx="18" cy="18" r="14" fill={color} />;
    case "cloud":
      return (
        <path
          d="M11 29.5H25C29.4 29.5 32.5 26.4 32.5 22.3C32.5 18.7 30 15.8 26.6 15.2C25.5 10 21.3 6.5 16.2 6.5C10.5 6.5 6 10.9 5.8 16.4C4.2 17.6 3.5 19.6 3.5 21.9C3.5 26.2 6.8 29.5 11 29.5Z"
          fill={color}
        />
      );
    case "star":
      return (
        <path
          d="M18 3.5L22.2 11.2L30.8 12.8L24.8 19.1L26 27.8L18 23.9L10 27.8L11.2 19.1L5.2 12.8L13.8 11.2L18 3.5Z"
          fill={color}
          stroke={color}
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
      );
  }
}

function MascotFace({
  expression,
  working,
  sleeping = false,
}: {
  expression: MascotExpression;
  working: boolean;
  sleeping?: boolean;
}) {
  if (sleeping) {
    return (
      <>
        <path d="M11.2 16.8C12.3 19.1 15.1 19.1 16.2 16.8" stroke="#0B1220" strokeWidth="2.1" strokeLinecap="round" />
        <path d="M19.8 16.8C20.9 19.1 23.7 19.1 24.8 16.8" stroke="#0B1220" strokeWidth="2.1" strokeLinecap="round" />
        <ellipse cx="18" cy="22.4" rx="2.3" ry="1.8" fill="#0B1220" />
        <g className="rb-avatar-drool">
          <path
            d="M19.7 22.7C21.3 22.8 22.2 24.2 22.1 26.2C22 27.6 21 28.4 20.1 28.1C19.2 27.8 18.8 26.5 19.2 24.8L19.7 22.7Z"
            fill="#7DD3FC"
          />
          <circle cx="20.7" cy="25.9" r="0.65" fill="#F0F9FF" />
        </g>
      </>
    );
  }

  if (expression === "happy" && !working) {
    return (
      <>
        <path d="M11.6 18.5C12.5 16 15.3 16 16.2 18.5" stroke="#0B1220" strokeWidth="2.3" strokeLinecap="round" />
        <path d="M19.8 18.5C20.7 16 23.5 16 24.4 18.5" stroke="#0B1220" strokeWidth="2.3" strokeLinecap="round" />
      </>
    );
  }

  if (expression === "focused" || working) {
    return (
      <>
        <rect x="11.8" y="15.4" width="4.4" height="4.4" rx="2" fill="#0B1220" />
        <rect x="19.8" y="15.4" width="4.4" height="4.4" rx="2" fill="#0B1220" />
        <circle cx="14.7" cy="16.6" r="0.85" fill="#F8FAFC" />
        <circle cx="22.7" cy="16.6" r="0.85" fill="#F8FAFC" />
        {working && (
          <path d="M15.4 22.8C16.8 23.8 19.2 23.8 20.6 22.8" stroke="#0B1220" strokeWidth="1.8" strokeLinecap="round" />
        )}
      </>
    );
  }

  if (expression === "sparkle") {
    return (
      <>
        <circle cx="14" cy="17.5" r="2.7" fill="#0B1220" />
        <circle cx="22" cy="17.5" r="2.7" fill="#0B1220" />
        <circle cx="14.9" cy="16.3" r="1.05" fill="#FFFFFF" />
        <circle cx="22.9" cy="16.3" r="1.05" fill="#FFFFFF" />
        <circle cx="13.1" cy="18.6" r="0.55" fill="#E0F2FE" />
        <circle cx="21.1" cy="18.6" r="0.55" fill="#E0F2FE" />
      </>
    );
  }

  return (
    <>
      <ellipse cx="14" cy="17.4" rx="2.1" ry="3.1" fill="#0B1220" />
      <ellipse cx="22" cy="17.4" rx="2.1" ry="3.1" fill="#0B1220" />
      <circle cx="14.7" cy="16" r="0.8" fill="#F0F9FF" />
      <circle cx="22.7" cy="16" r="0.8" fill="#F0F9FF" />
    </>
  );
}

export function ProviderBrandLogo({
  provider,
  size = 14,
  className = "text-zinc-100",
}: {
  provider: ProviderLogoVariant;
  size?: number;
  className?: string;
}) {
  const shape = providerLogoShape(provider);
  return (
    <svg
      width={size}
      height={size}
      viewBox={shape.viewBox}
      fill="currentColor"
      aria-hidden="true"
      data-provider-logo={provider}
      className={`shrink-0 ${className}`}
    >
      {shape.paths.map((path) => (
        <path key={path.d} d={path.d} opacity={path.opacity} fillRule={path.evenOdd ? "evenodd" : undefined} />
      ))}
    </svg>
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
  center?: ReactNode;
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
  center,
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
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden="true">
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
      {center ? (
        <span className="absolute flex items-center justify-center">{center}</span>
      ) : label ? (
        <span className="absolute text-[9px] font-semibold tracking-tight text-zinc-200">{label}</span>
      ) : null}
    </div>
  );
}

export interface ProviderQuotaRingEntry {
  key: string;
  remainingPercent: number;
  caption: string;
  title: string;
  color: string;
}

interface ProviderQuotaRingsProps {
  entries: readonly ProviderQuotaRingEntry[];
  available: boolean;
  fallbackColor: string;
  size?: number;
  strokeWidth?: number;
}

export function ProviderQuotaRings({
  entries,
  available,
  fallbackColor,
  size = 36,
  strokeWidth = 2.75,
}: ProviderQuotaRingsProps) {
  if (entries.length === 0) {
    return (
      <QuotaRing
        percentRemaining={null}
        color={fallbackColor}
        available={available}
        size={size}
        strokeWidth={strokeWidth}
        label="—"
      />
    );
  }
  return (
    <div className="flex shrink-0 items-center gap-2">
      {entries.slice(0, 2).map((entry) => (
        <div key={entry.key} className="flex flex-col items-center gap-0.5" title={entry.title}>
          <QuotaRing
            percentRemaining={entry.remainingPercent}
            color={entry.color}
            available={available}
            size={size}
            strokeWidth={strokeWidth}
            label={`${entry.remainingPercent}%`}
          />
          <span className="text-[10px] font-medium leading-none text-zinc-400">{entry.caption}</span>
        </div>
      ))}
    </div>
  );
}
