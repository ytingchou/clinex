import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface ClinexPaths {
  configDir: string;
  dataDir: string;
  stateDir: string;
  dbPath: string;
  socketPath: string;
  profilesPath: string;
  pluginsDir: string;
  dashboardStatePath: string;
}

const expandDefault = (envKey: string, fallbackSuffix: string): string => {
  const value = process.env[envKey];
  if (value && value.trim().length > 0) {
    return value;
  }

  return join(homedir(), fallbackSuffix);
};

export const getClinexPaths = (): ClinexPaths => {
  const configRoot = expandDefault("XDG_CONFIG_HOME", ".config");
  const dataRoot = expandDefault("XDG_DATA_HOME", ".local/share");
  const stateRoot = expandDefault("XDG_STATE_HOME", ".local/state");

  const configDir = join(configRoot, "clinex");
  const dataDir = join(dataRoot, "clinex");
  const stateDir = join(stateRoot, "clinex");

  return {
    configDir,
    dataDir,
    stateDir,
    dbPath: join(dataDir, "clinex.sqlite"),
    socketPath: join(stateDir, "clinexd.sock"),
    profilesPath: join(configDir, "config.toml"),
    pluginsDir: join(dataDir, "plugins"),
    dashboardStatePath: join(stateDir, "dashboard.json")
  };
};

export const ensureClinexDirs = (paths: ClinexPaths): void => {
  mkdirSync(paths.configDir, { recursive: true });
  mkdirSync(paths.dataDir, { recursive: true });
  mkdirSync(paths.stateDir, { recursive: true });
  mkdirSync(paths.pluginsDir, { recursive: true });
};

export const getClineDataDir = (): string => {
  if (process.env.CLINE_DATA_DIR && process.env.CLINE_DATA_DIR.trim().length > 0) {
    return process.env.CLINE_DATA_DIR;
  }

  return join(homedir(), ".cline", "data");
};
