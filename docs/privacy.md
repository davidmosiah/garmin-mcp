# Privacy

Garmin health data is sensitive. Garmin MCP is local-first and read-only by design.

## Local files

- Tokens: `~/.garmin-mcp/garmin_tokens.json`
- Config: `~/.garmin-mcp/config.json`
- Authenticated response caching: disabled since 0.8.0 (`GARMIN_CACHE` has no effect; delete any legacy `~/.garmin-mcp/cache.sqlite` file manually if upgrading from pre-0.8.0)

Token/config files are written with user-only permissions on Unix-like systems.

## Privacy modes

- `summary`: minimized identifiers and profile/GPS details.
- `structured` (default): normalized data suitable for agents with secrets and GPS/route coordinates stripped recursively.
- `raw`: full supported Garmin Connect payloads. Agent per-call escalation requires `explicit_user_intent=true`.

## What not to paste into chat

- Garmin password
- MFA codes
- `di_token`, `di_refresh_token`, `jwt_web`, CSRF token values
- raw GPS exports or private activity payloads

## Boundary

This project reads processed Garmin Connect data. It does not expose unrestricted raw device telemetry and it does not provide medical advice.
