import { homedir } from "node:os";
import { join } from "node:path";
import { GARMIN_CACHE_FILENAME, GARMIN_DEFAULT_TOKEN_RELATIVE_PATH } from "../constants.js";
import type { PrivacyMode, GarminConfig } from "../types.js";
import { loadConfigSources } from "./local-config.js";

function env(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim() ? value.trim() : undefined;
}

export function getConfig(): GarminConfig {
  const sources = loadConfigSources(process.env, homedir());
  const value = (name: keyof typeof sources.values) => env(name) ?? sources.values[name];
  const tokenPath = value("GARMIN_TOKEN_PATH") ?? join(homedir(), GARMIN_DEFAULT_TOKEN_RELATIVE_PATH);
  const cachePath = value("GARMIN_CACHE_PATH") ?? join(homedir(), ".garmin-mcp", GARMIN_CACHE_FILENAME);
  const privacyMode = parsePrivacyMode(value("GARMIN_PRIVACY_MODE"));
  const cacheEnabled = parseBool(value("GARMIN_CACHE"), false);
  const domain = configuredDomain(process.env, sources.local.values.GARMIN_DOMAIN);

  return {
    tokenPath,
    privacyMode,
    cacheEnabled,
    cachePath,
    domain
  };
}

function parsePrivacyMode(value: string | undefined): PrivacyMode {
  if (value === "summary" || value === "structured" || value === "raw") return value;
  return "structured";
}

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (!value) return fallback;
  return ["1", "true", "yes", "on", "sqlite"].includes(value.toLowerCase());
}

export function configuredDomain(env: NodeJS.ProcessEnv, local?: string): GarminConfig["domain"] {
  const choice = env.GARMIN_DOMAIN?.trim() || undefined;
  const alias = env.GARMIN_IS_CN?.trim().toLowerCase() || undefined;
  if (alias && alias !== "true" && alias !== "false") throw new Error("GARMIN_IS_CN must be true or false.");
  const fromAlias = alias ? (alias === "true" ? "garmin.cn" : "garmin.com") : undefined;
  const requested = choice ?? fromAlias ?? local ?? "garmin.com";
  const domain = requested === "cn" ? "garmin.cn" : requested;
  if (domain !== "garmin.cn" && domain !== "garmin.com") {
    throw new Error("Set GARMIN_DOMAIN to garmin.com, garmin.cn or cn.");
  }
  if (fromAlias && choice && domain !== fromAlias) throw new Error("Conflicting Garmin region settings.");
  return domain;
}

export function requireTokenRegion(tokens: { domain?: unknown }, domain: GarminConfig["domain"]): void {
  if ((domain !== "garmin.com" && domain !== "garmin.cn") || tokens.domain !== domain) {
    throw new Error("The saved Garmin region is unknown or different. Check GARMIN_DOMAIN and run garmin-mcp-server auth again.");
  }
}
