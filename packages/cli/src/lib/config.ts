import { existsSync, readFileSync, writeFileSync } from "node:fs";
import TOML from "@iarna/toml";
import { ensureClinexDirs, getClinexPaths } from "@clinex/core";

export interface RuntimeProfile {
  model?: string;
  mode?: "plan" | "act";
  reasoningEffort?: "none" | "low" | "medium" | "high" | "xhigh";
  yolo?: boolean;
  dashboardAutoOpen?: boolean;
  reflowAuto?: boolean;
}

interface ClinexConfigFile {
  active_profile?: string;
  profiles?: Record<string, RuntimeProfile>;
}

export interface LoadedConfig {
  activeProfile: string | null;
  profiles: Record<string, RuntimeProfile>;
}

const getDefaultConfig = (): LoadedConfig => ({
  activeProfile: null,
  profiles: {}
});

export const loadConfig = (): LoadedConfig => {
  const paths = getClinexPaths();
  ensureClinexDirs(paths);

  if (!existsSync(paths.profilesPath)) {
    return getDefaultConfig();
  }

  const parsed = TOML.parse(readFileSync(paths.profilesPath, "utf8")) as ClinexConfigFile;
  return {
    activeProfile: parsed.active_profile ?? null,
    profiles: parsed.profiles ?? {}
  };
};

export const saveConfig = (config: LoadedConfig): void => {
  const paths = getClinexPaths();
  ensureClinexDirs(paths);

  const output: ClinexConfigFile = {
    active_profile: config.activeProfile ?? undefined,
    profiles: config.profiles
  };

  writeFileSync(paths.profilesPath, TOML.stringify(output as unknown as TOML.JsonMap));
};

export const saveProfile = (name: string, profile: RuntimeProfile): LoadedConfig => {
  const config = loadConfig();
  config.profiles[name] = profile;
  config.activeProfile = name;
  saveConfig(config);
  return config;
};

export const loadProfile = (name?: string): RuntimeProfile | null => {
  const config = loadConfig();
  const profileName = name ?? config.activeProfile;
  if (!profileName) {
    return null;
  }

  return config.profiles[profileName] ?? null;
};

export const setActiveProfile = (name: string): LoadedConfig => {
  const config = loadConfig();
  if (!config.profiles[name]) {
    throw new Error(`profile '${name}' not found`);
  }

  config.activeProfile = name;
  saveConfig(config);
  return config;
};
