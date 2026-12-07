export type VisionSource = 'real' | 'simulated';

export interface VisionObject {
  object_id: string;
  class_name: string;
  position_m: number[] | null;
  position_semantics: string;
  base_position_m: number[] | null;
  depth_valid: boolean;
  grasp_candidate_valid: boolean;
  // Simulated source (schema 0.5) only.
  color?: string;
  dimensions_m?: number[];
  orientation_xyzw?: number[];
  state?: 'available' | 'attached';
  revision?: number;
}

export interface VisionSnapshot {
  schema_version: string;
  source: string;
  sequence: number;
  timestamp: number | null;
  timestamp_clock: string;
  frame_id: string;
  stale: boolean;
  calibration_valid: boolean;
  calibration_id: string | null;
  objects: VisionObject[];
  simulation?: boolean;
}
