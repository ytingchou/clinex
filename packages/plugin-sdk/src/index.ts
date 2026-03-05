export interface ClinexPluginManifest {
  name: string;
  version: string;
  entrypoint: string;
  description?: string;
}

export interface ClinexPluginContext {
  workspacePath: string;
  sessionId: string;
  timestamp: number;
}

export interface ClinexPluginHooks {
  onSessionStart?: (context: ClinexPluginContext) => Promise<void> | void;
  onSessionBranch?: (
    context: ClinexPluginContext,
    branchSessionId: string
  ) => Promise<void> | void;
  onBeforeCommand?: (command: string, args: string[]) => Promise<void> | void;
}

export interface ClinexPluginModule {
  manifest: ClinexPluginManifest;
  hooks?: ClinexPluginHooks;
}
