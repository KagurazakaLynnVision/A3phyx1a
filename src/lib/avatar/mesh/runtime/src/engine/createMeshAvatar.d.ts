import type { MeshAvatar, MeshAvatarOptions } from './index';

export function createMeshAvatarImpl(
  canvas: HTMLCanvasElement,
  options: MeshAvatarOptions,
): Promise<MeshAvatar>;
