export {
  createMeshAvatar,
  LIVE_EXPRESSIONS,
  PARAMS,
  DEFAULT_LIGHTING,
  parseRig,
  validateRig,
  parseManifest,
  defaultManifest,
  validateAvatarFiles,
  registerArchiveAssets,
  getArchiveAssets,
} from './runtime/src/index';
export type {
  MeshAvatar,
  MeshAvatarOptions,
  MeshAvatarViewport,
  LiveExpression,
  Rig,
  Eye,
  Point,
  Strand,
  AvatarManifest,
  LightingSettings,
} from './runtime/src/index';

export {
  EYE_CURVE_SAMPLES,
  createDefaultAnchorDraft,
  normalizeAnchorDraft,
  buildEyePolygon,
  sampleEyeCurvesFromOpening,
  buildHeadSilhouetteOutline,
  buildRigFromAnchors,
} from './rigPreset';
export type {
  EyeAnchor,
  MouthAnchor,
  HeadAnchor,
  HairLayerDraft,
  SkinningLayerDraft,
  MeshAnchorDraft,
} from './rigPreset';

export {
  assertSafeRelativePath,
  createMeshFolderBundle,
  loadMeshFolderFromFileList,
  exportMeshFolderToDirectory,
  listMeshFolderFiles,
} from './folderModel';
export type {
  MeshAvatarFolderBundle,
  FolderInputEntry,
  DirectoryHandleLike,
  ExportedFolderRecord,
} from './folderModel';

export {
  buildMeshAvatarFolderFromRgba,
  encodeRgbaToPngBrowser,
  decodeUserImageFileToRgba,
} from './layerBuilder';
export type { PngEncoder, BuiltMeshLayersResult } from './layerBuilder';

export {
  MESH_NEUTRAL_PARAMETERS,
  clampMeshParameters,
  mapFaceFrameToMeshParameters,
  SYNTHETIC_FACE_PRESETS,
} from './faceMapping';
export type { MeshFaceMapOptions, SyntheticFacePreset } from './faceMapping';

export {
  renderGeometricCharacterRgba,
  createGeometricAnchorDraft,
} from './syntheticAvatar';
export type { RgbaImage } from './syntheticAvatar';
