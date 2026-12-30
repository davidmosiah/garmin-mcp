const SENSITIVE_KEY_PATTERN = /^(access[_-]?token|refresh[_-]?token|id[_-]?token|di[_-]?token|di[_-]?refresh[_-]?token|oauth[_-]?token(?:[_-]?secret)?|consumer[_-]?secret|mfa[_-]?token|service[_-]?ticket[_-]?id|jwt[_-]?web|csrf[_-]?token|client[_-]?secret|authorization|cookie|set[_-]?cookie|password|api[_-]?key)$/i;

const SECRET_VALUE_PATTERNS: RegExp[] = [
  /((?:Bearer|Basic)\s+)\S+/gi,
  /((?:authorization|set-cookie|cookie)["'*_]{0,3}\s*[:=]\s*)[^\r\n]+/gi,
  /((?:password|access[_-]?token|refresh[_-]?token|di[_-]?token|di[_-]?refresh[_-]?token|oauth[_-]?token(?:[_-]?secret)?|mfa[_-]?token|csrf[_-]?token|consumer[_-]?secret|client[_-]?secret|api[_-]?key|ticket|service[_-]?ticket[_-]?id|jwt[_-]?web)["'*_]{0,3}\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s&]+)/gi,
  /Bearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /Basic\s+[A-Za-z0-9+/=]{8,}/gi,
  /(access_token["'=:\s]+)[A-Za-z0-9._~+/=-]+/gi,
  /(refresh_token["'=:\s]+)[A-Za-z0-9._~+/=-]+/gi,
  /(di_token["'=:\s]+)[A-Za-z0-9._~+/=-]+/gi,
  /(di_refresh_token["'=:\s]+)[A-Za-z0-9._~+/=-]+/gi,
  /(oauth_token_secret["'=:\s]+)[A-Za-z0-9._~+/=-]+/gi,
  /(oauth_token["'=:\s]+)[A-Za-z0-9._~+/=-]+/gi,
  /(oauth_signature["'=:\s]+)[A-Za-z0-9._~+/=%-]+/gi,
  /(JWT_WEB=)[^;\s"']+/gi,
  /(jwt_web["'=:\s]+)[A-Za-z0-9._~+/=-]+/gi,
  /(client_secret["'=:\s]+)[A-Za-z0-9._~+/=-]+/gi,
  /(password["'=:\s]+)[^\s"',;&}]+/gi
];

export const REDACTED_KEY_PATTERNS = [
  "access_token",
  "refresh_token",
  "di_token",
  "di_refresh_token",
  "jwt_web",
  "csrf_token",
  "id_token",
  "client_secret",
  "authorization",
  "password",
  "api_key",
  "bearer values in text"
];

export function redactSensitive(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => redactSensitive(item));
  if (!value || typeof value !== "object") return typeof value === "string" ? redactSecretStrings(value) : value;

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, nestedValue]) => [
      key,
      SENSITIVE_KEY_PATTERN.test(key) ? "[REDACTED]" : redactSensitive(nestedValue)
    ])
  );
}

export function redactErrorMessage(message: string): string {
  return redactSecretStrings(message);
}

function redactSecretStrings(message: string): string {
  return SECRET_VALUE_PATTERNS.reduce((current, pattern) => current.replace(pattern, (_match: string, prefix?: unknown) => {
    return typeof prefix === "string" ? `${prefix}[REDACTED]` : "[REDACTED]";
  }), message);
}
