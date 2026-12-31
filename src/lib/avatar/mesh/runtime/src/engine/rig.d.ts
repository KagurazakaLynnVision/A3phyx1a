import type { Rig } from '../rig/types';

export interface MeshParamDef {
  id: string;
  label: string;
  min: number;
  max: number;
  def: number;
  group: string;
}

export const PARAMS: MeshParamDef[];
export function createRig(rig: Rig): Record<string, unknown>;
