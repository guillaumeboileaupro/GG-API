export const MIN_SECRET_LENGTH = 32;

export type SecretConfig = {
  isProd: boolean;
  enforceSecrets?: boolean;
  jwtSecret: string;
  refreshSecret: string;
  sessionSecret: string;
};

export type SecretsEnv = {
  [key: string]: string | undefined;
  JWT_SECRET?: string;
  JWT_REFRESH_SECRET?: string;
  REFRESH_SECRET?: string;
  SESSION_SECRET?: string;
};

const PLACEHOLDER_PATTERNS = [
  /change_me/i,
  /dev[_-]?only/i,
  /replace[_-]?with/i,
  /example/i,
  /default/i,
  /^your_/i
];

const normalize = (value: string | undefined): string => (value || "").trim();

const isPlaceholder = (value: string): boolean => {
  const normalized = normalize(value).toLowerCase();
  if (!normalized) return true;
  return PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(normalized));
};

export function validateSecretsOrThrow(cfg: SecretConfig, env: SecretsEnv = process.env): void {
  if (!cfg.isProd && !cfg.enforceSecrets) {
    return;
  }

  const issues: string[] = [];

  const refreshEnvValue = normalize(env.JWT_REFRESH_SECRET) || normalize(env.REFRESH_SECRET);
  const checks: Array<{ name: string; value: string; envValue: string; envHint: string }> = [
    {
      name: "JWT_SECRET",
      value: normalize(cfg.jwtSecret),
      envValue: normalize(env.JWT_SECRET),
      envHint: "JWT_SECRET"
    },
    {
      name: "REFRESH_SECRET",
      value: normalize(cfg.refreshSecret),
      envValue: refreshEnvValue,
      envHint: "REFRESH_SECRET (or JWT_REFRESH_SECRET)"
    },
    {
      name: "SESSION_SECRET",
      value: normalize(cfg.sessionSecret),
      envValue: normalize(env.SESSION_SECRET),
      envHint: "SESSION_SECRET"
    }
  ];

  for (const check of checks) {
    if (!check.envValue) {
      issues.push(`${check.envHint} is missing`);
      continue;
    }

    if (isPlaceholder(check.value)) {
      issues.push(`${check.name} uses a placeholder/default value`);
    }

    if (check.value.length < MIN_SECRET_LENGTH) {
      issues.push(`${check.name} is too short (${check.value.length} chars, minimum ${MIN_SECRET_LENGTH})`);
    }
  }

  if (issues.length) {
    throw new Error(
      `Invalid production auth secrets: ${issues.join("; ")}. ` +
        "Set JWT_SECRET, REFRESH_SECRET/JWT_REFRESH_SECRET, SESSION_SECRET to 32+ random chars. Refusing to start in production."
    );
  }
}
