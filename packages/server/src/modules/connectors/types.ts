import type { ConnectorManifest } from '@clubflow/schema';

export type ConnectorIssueCode = 'CF-4101' | 'CF-4102' | 'CF-4103' | 'CF-4106';

export interface ConnectorIssue {
  severity: 'error' | 'warning';
  code: string;
  path: string;
  line?: number;
  message: string;
}

export interface ConnectorValidationResult {
  valid: boolean;
  expectedVersion: number;
  issues: ConnectorIssue[];
  manifest: ConnectorManifest | null;
  sourceYaml: string;
}

export interface ValidatorDeps {
  secretExists(name: string): Promise<boolean>;
  /** 是否已被其他连接器（排除当前 connectorId）占用。 */
  triggerPathTaken(path: string, connectorId: string): Promise<boolean>;
  getMaxVersion(connectorId: string): Promise<number | null>;
}

export interface Actor {
  id: string | null;
  name: string | null;
  ip?: string | null;
}

export interface ConnectorVersionView {
  id: string;
  version: number;
  kind: string;
  manifest: ConnectorManifest;
  sourceYaml: string;
  createdBy: string | null;
  createdAt: string;
  actionKeys: string[];
  triggerKeys: string[];
}

export interface ConnectorSummary {
  id: string;
  title: string;
  latestVersion: number;
  versionCount: number;
  actionKeys: string[];
  triggerKeys: string[];
  updatedAt: string;
}

export interface ConnectorDetail {
  id: string;
  title: string;
  versions: number[];
  referenceCount: number;
  latest: ConnectorVersionView;
}

export interface ConnectorReference {
  workflowId: string;
  workflowVersionId: string;
  workflowVersion: number;
  stepId: string;
  actionKey: string;
  uses: string;
}

export interface TemplateInfo {
  id: string;
  title: string;
  description: string;
  yaml: string;
}
