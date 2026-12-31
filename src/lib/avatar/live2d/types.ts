export type Live2DMoc3Status = 'blocked' | 'ready_to_run' | 'verified';

export interface Live2DToolCheck {
  id: string;
  name: string;
  requiredBy: string;
  requiredVersion: string;
  available: boolean;
  version: string | null;
  path: string | null;
  license: string;
  blockingForMoc3: boolean;
  detail: string;
}

export interface Live2DPreflightSnapshot {
  schema: 'apex-live2d-preflight';
  version: 1;
  probedAt: string;
  upstreamSource: {
    repo: string;
    commit: string;
    license: string;
  };
  host: {
    platform: string;
    arch: string;
    cpu: string;
    totalMemGb: number;
  };
  moc3ExportStatus: Live2DMoc3Status;
  intermediateLayersReady: boolean;
  runtimePreviewReady: boolean;
  blockers: string[];
  tools: Live2DToolCheck[];
}

export interface OfficialDownloadRequirement {
  id: string;
  name: string;
  requiredVersion: string;
  estimatedSize: string;
  license: string;
  officialUrl: string;
  role: string;
  hardwareNote: string;
  nextStep: string;
}

export interface Live2DPartsLayerEntry {
  id: string;
  file: string;
  tags: string[];
  origin?: [number, number];
}

export interface Live2DPartsMap {
  name: string;
  reference: string;
  layers: Live2DPartsLayerEntry[];
}

export interface Psd2LiveLayoutLayer {
  id: string;
  name: string;
  tags: string[];
  visible: boolean;
  opacity: number;
  image: {
    path: string;
    width: number;
    height: number;
  };
  rect: {
    left: number;
    top: number;
    width: number;
    height: number;
  };
  group?: string;
}

export interface Psd2LiveLayoutV1 {
  format: 'psd2live-layout';
  version: 1;
  name: string;
  canvas: {
    width: number;
    height: number;
  };
  layers: Psd2LiveLayoutLayer[];
}

export interface Live2DLayerPreflightIssue {
  severity: 'error' | 'warning';
  code: string;
  layerId?: string;
  message: string;
}

export interface Live2DRegistrationMetrics {
  iou: number;
  rgbMae: number;
  coveredPixels: number;
  canvasWidth: number;
  canvasHeight: number;
}

export interface Live2DLayerPreflightReport {
  ok: boolean;
  mode: 'single-png' | 'layered-parts' | 'layout-json';
  name: string;
  canvas: { width: number; height: number } | null;
  layerCount: number;
  coveredSemanticTags: string[];
  missingDefaultRigTags: string[];
  issues: Live2DLayerPreflightIssue[];
  metrics: Live2DRegistrationMetrics | null;
  layout: Psd2LiveLayoutV1 | null;
}

export interface Moc3BinaryInfo {
  path: string;
  bytes: number;
  magic: string;
  version: number | null;
  bigEndian: boolean;
  headerOk: boolean;
  paramCount: number | null;
}

export interface Model3Summary {
  path: string;
  version: number | null;
  moc: string | null;
  textures: string[];
  physics: string | null;
  displayInfo: string | null;
  expressions: string[];
  motions: Record<string, number>;
  groups: string[];
  missingFiles: string[];
  missingGroups: string[];
  emptyGroups: string[];
}

export interface Moc3VerificationBoundary {
  staticStructureOnly: true;
  officialSdkVerified: false;
  vtubeStudioRuntimeVerified: false;
  cameraTrackingVerified: false;
}

export interface Moc3ValidationReport {
  ok: boolean;
  verificationBoundary: Moc3VerificationBoundary;
  files: string[];
  moc3: Moc3BinaryInfo | null;
  model3: Model3Summary | null;
  vtubeJson: string | null;
  physicsUnmatchedOutputs: string[];
  issues: string[];
  warnings: string[];
}

export interface CubismParameterSpec {
  id: string;
  label: string;
  min: number;
  max: number;
  defaultValue: number;
}

export type Live2DParameterMap = Record<string, number>;
