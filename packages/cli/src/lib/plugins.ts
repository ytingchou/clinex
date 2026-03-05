import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { DaemonClient } from "@clinex/core";
import type { ClinexPluginContext, ClinexPluginModule } from "@clinex/plugin-sdk";

interface StoredPluginRecord {
  name: string;
  entrypoint: string;
  enabled: boolean;
}

interface LoadedPlugin {
  name: string;
  entrypoint: string;
  module: ClinexPluginModule;
}

export interface PluginRuntime {
  onSessionStart: (context: ClinexPluginContext) => Promise<void>;
  onSessionBranch: (context: ClinexPluginContext, branchSessionId: string) => Promise<void>;
  onBeforeCommand: (command: string, args: string[]) => Promise<void>;
}

const logPluginError = (pluginName: string, message: string, error?: unknown): void => {
  const suffix = error ? ` (${error instanceof Error ? error.message : String(error)})` : "";
  console.error(`[plugin:${pluginName}] ${message}${suffix}`);
};

const resolveEntrypointUrl = (entrypoint: string): string => {
  if (entrypoint.startsWith("file://")) {
    return entrypoint;
  }

  const absoluteEntrypoint = resolve(entrypoint);
  if (!existsSync(absoluteEntrypoint)) {
    throw new Error(`entrypoint not found: ${absoluteEntrypoint}`);
  }

  return pathToFileURL(absoluteEntrypoint).href;
};

const normalizePluginModule = (candidate: unknown): ClinexPluginModule | null => {
  if (!candidate || typeof candidate !== "object") {
    return null;
  }

  const module = candidate as ClinexPluginModule;
  if (!module.manifest || typeof module.manifest.name !== "string") {
    return null;
  }

  return module;
};

const loadEnabledPlugins = async (daemon: DaemonClient): Promise<LoadedPlugin[]> => {
  const rows = await daemon.call<StoredPluginRecord[]>("plugin.list");
  const enabled = rows.filter((row) => row.enabled);
  const loaded: LoadedPlugin[] = [];

  for (const row of enabled) {
    try {
      const moduleUrl = resolveEntrypointUrl(row.entrypoint);
      const imported = await import(moduleUrl);
      const plugin = normalizePluginModule(imported.default ?? imported);
      if (!plugin) {
        throw new Error("module must export { manifest, hooks? }");
      }

      loaded.push({
        name: plugin.manifest.name || row.name,
        entrypoint: row.entrypoint,
        module: plugin
      });
    } catch (error) {
      logPluginError(row.name, `failed to load '${row.entrypoint}'`, error);
    }
  }

  return loaded;
};

const runSessionStartHooks = async (
  plugins: LoadedPlugin[],
  context: ClinexPluginContext
): Promise<void> => {
  for (const plugin of plugins) {
    const hook = plugin.module.hooks?.onSessionStart;
    if (!hook) {
      continue;
    }

    try {
      await hook(context);
    } catch (error) {
      logPluginError(plugin.name, "onSessionStart failed", error);
    }
  }
};

const runSessionBranchHooks = async (
  plugins: LoadedPlugin[],
  context: ClinexPluginContext,
  branchSessionId: string
): Promise<void> => {
  for (const plugin of plugins) {
    const hook = plugin.module.hooks?.onSessionBranch;
    if (!hook) {
      continue;
    }

    try {
      await hook(context, branchSessionId);
    } catch (error) {
      logPluginError(plugin.name, "onSessionBranch failed", error);
    }
  }
};

const runBeforeCommandHooks = async (
  plugins: LoadedPlugin[],
  command: string,
  args: string[]
): Promise<void> => {
  for (const plugin of plugins) {
    const hook = plugin.module.hooks?.onBeforeCommand;
    if (!hook) {
      continue;
    }

    try {
      await hook(command, args);
    } catch (error) {
      logPluginError(plugin.name, "onBeforeCommand failed", error);
    }
  }
};

export const createPluginRuntime = async (daemon: DaemonClient): Promise<PluginRuntime> => {
  const plugins = await loadEnabledPlugins(daemon);
  if (plugins.length === 0) {
    return {
      onSessionStart: async () => {},
      onSessionBranch: async () => {},
      onBeforeCommand: async () => {}
    };
  }

  return {
    onSessionStart: async (context) => {
      await runSessionStartHooks(plugins, context);
    },
    onSessionBranch: async (context, branchSessionId) => {
      await runSessionBranchHooks(plugins, context, branchSessionId);
    },
    onBeforeCommand: async (command, args) => {
      await runBeforeCommandHooks(plugins, command, args);
    }
  };
};
