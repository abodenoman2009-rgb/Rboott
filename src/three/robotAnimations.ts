import * as THREE from 'three';
import type { AnimationState } from '../shared/types';

type EulerPose = [number, number, number];

function quatTrack(
  boneName: string,
  times: number[],
  eulers: EulerPose[]
): THREE.QuaternionKeyframeTrack {
  const values: number[] = [];
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  for (const [rx, ry, rz] of eulers) {
    e.set(rx, ry, rz, 'XYZ');
    q.setFromEuler(e);
    values.push(q.x, q.y, q.z, q.w);
  }
  return new THREE.QuaternionKeyframeTrack(`${boneName}.quaternion`, times, values);
}

function posTrack(
  boneName: string,
  times: number[],
  positions: [number, number, number][]
): THREE.VectorKeyframeTrack {
  const values: number[] = [];
  for (const [x, y, z] of positions) {
    values.push(x, y, z);
  }
  return new THREE.VectorKeyframeTrack(`${boneName}.position`, times, values);
}

const BASE_HIP_Y = 0.86;
const SIT_HIP_Y = 0.42;

export function createRobotAnimationClips(): Record<AnimationState, THREE.AnimationClip> {
  // 1. IDLE (natural poised breathing, relaxed arms, attentive gaze toward user)
  const idle = new THREE.AnimationClip('idle', 3.4, [
    posTrack('Hips', [0, 1.7, 3.4], [
      [0, BASE_HIP_Y, 0],
      [0, BASE_HIP_Y + 0.012, 0],
      [0, BASE_HIP_Y, 0],
    ]),
    quatTrack('Hips', [0, 1.7, 3.4], [[0, 0.03, 0], [0, -0.03, 0], [0, 0.03, 0]]),
    quatTrack('Chest', [0, 1.7, 3.4], [[0, 0, 0], [0.025, 0, 0.012], [0, 0, 0]]),
    quatTrack('Head', [0, 0.85, 1.7, 2.55, 3.4], [
      [0.01, 0.02, 0],
      [-0.01, 0.06, 0.03],
      [-0.015, 0, 0],
      [0, -0.06, -0.03],
      [0.01, 0.02, 0],
    ]),
    quatTrack('Antenna', [0, 1.7, 3.4], [[0, 0, 0.04], [0, 0, -0.05], [0, 0, 0.04]]),
    quatTrack('LeftUpperArm', [0, 1.7, 3.4], [[0.03, 0, -0.14], [0.06, 0, -0.17], [0.03, 0, -0.14]]),
    quatTrack('RightUpperArm', [0, 1.7, 3.4], [[0.03, 0, 0.14], [0.06, 0, 0.17], [0.03, 0, 0.14]]),
    quatTrack('LeftForearm', [0, 1.7, 3.4], [[-0.22, 0, 0], [-0.26, 0, 0], [-0.22, 0, 0]]),
    quatTrack('RightForearm', [0, 1.7, 3.4], [[-0.22, 0, 0], [-0.26, 0, 0], [-0.22, 0, 0]]),
    quatTrack('LeftThigh', [0, 3.4], [[0, 0, -0.02], [0, 0, -0.02]]),
    quatTrack('RightThigh', [0, 3.4], [[0, 0, 0.02], [0, 0, 0.02]]),
    quatTrack('LeftShin', [0, 3.4], [[0.02, 0, 0], [0.02, 0, 0]]),
    quatTrack('RightShin', [0, 3.4], [[0.02, 0, 0], [0.02, 0, 0]]),
  ]);

  // 2. WALKING (natural smooth humanoid stride)
  const walking = new THREE.AnimationClip('walking', 0.95, [
    posTrack('Hips', [0, 0.2375, 0.475, 0.7125, 0.95], [
      [0, BASE_HIP_Y - 0.01, 0],
      [0, BASE_HIP_Y + 0.03, 0],
      [0, BASE_HIP_Y - 0.01, 0],
      [0, BASE_HIP_Y + 0.03, 0],
      [0, BASE_HIP_Y - 0.01, 0],
    ]),
    quatTrack('Hips', [0, 0.2375, 0.475, 0.7125, 0.95], [
      [0.03, 0.08, 0.02],
      [0.02, 0, 0],
      [0.03, -0.08, -0.02],
      [0.02, 0, 0],
      [0.03, 0.08, 0.02],
    ]),
    quatTrack('Head', [0, 0.2375, 0.475, 0.7125, 0.95], [
      [-0.02, -0.05, -0.02],
      [0.01, 0, 0],
      [-0.02, 0.05, 0.02],
      [0.01, 0, 0],
      [-0.02, -0.05, -0.02],
    ]),
    quatTrack('LeftThigh', [0, 0.2375, 0.475, 0.7125, 0.95], [
      [-0.45, 0, 0],
      [0, 0, 0],
      [0.44, 0, 0],
      [0.08, 0, 0],
      [-0.45, 0, 0],
    ]),
    quatTrack('LeftShin', [0, 0.2375, 0.475, 0.7125, 0.95], [
      [0.1, 0, 0],
      [0.42, 0, 0],
      [0.14, 0, 0],
      [0.58, 0, 0],
      [0.1, 0, 0],
    ]),
    quatTrack('RightThigh', [0, 0.2375, 0.475, 0.7125, 0.95], [
      [0.44, 0, 0],
      [0.08, 0, 0],
      [-0.45, 0, 0],
      [0, 0, 0],
      [0.44, 0, 0],
    ]),
    quatTrack('RightShin', [0, 0.2375, 0.475, 0.7125, 0.95], [
      [0.14, 0, 0],
      [0.58, 0, 0],
      [0.1, 0, 0],
      [0.42, 0, 0],
      [0.14, 0, 0],
    ]),
    quatTrack('LeftUpperArm', [0, 0.475, 0.95], [
      [0.42, 0, -0.14],
      [-0.38, 0, -0.14],
      [0.42, 0, -0.14],
    ]),
    quatTrack('RightUpperArm', [0, 0.475, 0.95], [
      [-0.38, 0, 0.14],
      [0.42, 0, 0.14],
      [-0.38, 0, 0.14],
    ]),
    quatTrack('LeftForearm', [0, 0.95], [[-0.35, 0, 0], [-0.35, 0, 0]]),
    quatTrack('RightForearm', [0, 0.95], [[-0.35, 0, 0], [-0.35, 0, 0]]),
  ]);

  // 3. RUNNING (athletic forward lean, fast energetic stride)
  const running = new THREE.AnimationClip('running', 0.56, [
    posTrack('Hips', [0, 0.14, 0.28, 0.42, 0.56], [
      [0, BASE_HIP_Y - 0.02, 0],
      [0, BASE_HIP_Y + 0.08, 0],
      [0, BASE_HIP_Y - 0.02, 0],
      [0, BASE_HIP_Y + 0.08, 0],
      [0, BASE_HIP_Y - 0.02, 0],
    ]),
    quatTrack('Spine', [0, 0.56], [[0.2, 0, 0], [0.2, 0, 0]]),
    quatTrack('Head', [0, 0.28, 0.56], [[-0.16, 0, 0], [-0.12, 0, 0], [-0.16, 0, 0]]),
    quatTrack('LeftThigh', [0, 0.28, 0.56], [[-0.82, 0, 0], [0.78, 0, 0], [-0.82, 0, 0]]),
    quatTrack('LeftShin', [0, 0.14, 0.28, 0.42, 0.56], [
      [0.18, 0, 0],
      [1.05, 0, 0],
      [0.45, 0, 0],
      [1.15, 0, 0],
      [0.18, 0, 0],
    ]),
    quatTrack('RightThigh', [0, 0.28, 0.56], [[0.78, 0, 0], [-0.82, 0, 0], [0.78, 0, 0]]),
    quatTrack('RightShin', [0, 0.14, 0.28, 0.42, 0.56], [
      [0.45, 0, 0],
      [1.15, 0, 0],
      [0.18, 0, 0],
      [1.05, 0, 0],
      [0.45, 0, 0],
    ]),
    quatTrack('LeftUpperArm', [0, 0.28, 0.56], [[0.85, 0, -0.18], [-0.8, 0, -0.18], [0.85, 0, -0.18]]),
    quatTrack('RightUpperArm', [0, 0.28, 0.56], [[-0.8, 0, 0.18], [0.85, 0, 0.18], [-0.8, 0, 0.18]]),
    quatTrack('LeftForearm', [0, 0.56], [[-1.15, 0, 0], [-1.15, 0, 0]]),
    quatTrack('RightForearm', [0, 0.56], [[-1.15, 0, 0], [-1.15, 0, 0]]),
  ]);

  // 4. SITTING (relaxed seated pose on stage)
  const sitting = new THREE.AnimationClip('sitting', 2.8, [
    posTrack('Hips', [0, 1.4, 2.8], [
      [0, SIT_HIP_Y, -0.05],
      [0, SIT_HIP_Y + 0.012, -0.05],
      [0, SIT_HIP_Y, -0.05],
    ]),
    quatTrack('Spine', [0, 1.4, 2.8], [[-0.06, 0, 0], [-0.03, 0, 0], [-0.06, 0, 0]]),
    quatTrack('Head', [0, 1.4, 2.8], [[0.04, 0.06, 0.03], [0.02, -0.06, -0.03], [0.04, 0.06, 0.03]]),
    quatTrack('LeftThigh', [0, 2.8], [[-1.42, -0.08, 0], [-1.42, -0.08, 0]]),
    quatTrack('RightThigh', [0, 2.8], [[-1.42, 0.08, 0], [-1.42, 0.08, 0]]),
    quatTrack('LeftShin', [0, 1.4, 2.8], [[1.35, 0, 0], [1.2, 0, 0], [1.35, 0, 0]]),
    quatTrack('RightShin', [0, 1.4, 2.8], [[1.2, 0, 0], [1.35, 0, 0], [1.2, 0, 0]]),
    quatTrack('LeftUpperArm', [0, 1.4, 2.8], [[-0.25, 0, -0.18], [-0.28, 0, -0.2], [-0.25, 0, -0.18]]),
    quatTrack('RightUpperArm', [0, 1.4, 2.8], [[-0.25, 0, 0.18], [-0.28, 0, 0.2], [-0.25, 0, 0.18]]),
    quatTrack('LeftForearm', [0, 2.8], [[-0.55, 0, 0], [-0.55, 0, 0]]),
    quatTrack('RightForearm', [0, 2.8], [[-0.55, 0, 0], [-0.55, 0, 0]]),
  ]);

  // 5. STANDING (confident upright anime stance)
  const standing = new THREE.AnimationClip('standing', 2.4, [
    posTrack('Hips', [0, 1.2, 2.4], [
      [0, BASE_HIP_Y + 0.01, 0],
      [0, BASE_HIP_Y + 0.022, 0],
      [0, BASE_HIP_Y + 0.01, 0],
    ]),
    quatTrack('Spine', [0, 2.4], [[-0.02, 0, 0], [-0.02, 0, 0]]),
    quatTrack('Head', [0, 1.2, 2.4], [[0, 0, 0], [-0.02, 0, 0], [0, 0, 0]]),
    quatTrack('LeftUpperArm', [0, 2.4], [[0, 0, -0.1], [0, 0, -0.1]]),
    quatTrack('RightUpperArm', [0, 2.4], [[0, 0, 0.1], [0, 0, 0.1]]),
    quatTrack('LeftForearm', [0, 2.4], [[-0.14, 0, 0], [-0.14, 0, 0]]),
    quatTrack('RightForearm', [0, 2.4], [[-0.14, 0, 0], [-0.14, 0, 0]]),
    quatTrack('LeftThigh', [0, 2.4], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('RightThigh', [0, 2.4], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('LeftShin', [0, 2.4], [[0, 0, 0], [0, 0, 0]]),
    quatTrack('RightShin', [0, 2.4], [[0, 0, 0], [0, 0, 0]]),
  ]);

  // 6. DANCING (stylish rhythmic pop groove)
  const dancing = new THREE.AnimationClip('dancing', 1.2, [
    posTrack('Hips', [0, 0.3, 0.6, 0.9, 1.2], [
      [0, BASE_HIP_Y - 0.025, 0],
      [0.05, BASE_HIP_Y + 0.05, 0],
      [0, BASE_HIP_Y - 0.025, 0],
      [-0.05, BASE_HIP_Y + 0.05, 0],
      [0, BASE_HIP_Y - 0.025, 0],
    ]),
    quatTrack('Hips', [0, 0.3, 0.6, 0.9, 1.2], [
      [0, -0.2, -0.07],
      [0, 0.2, 0.08],
      [0, -0.2, -0.07],
      [0, 0.2, 0.08],
      [0, -0.2, -0.07],
    ]),
    quatTrack('Head', [0, 0.3, 0.6, 0.9, 1.2], [
      [0.04, 0.09, 0.1],
      [-0.04, -0.09, -0.1],
      [0.04, 0.09, 0.1],
      [-0.04, -0.09, -0.1],
      [0.04, 0.09, 0.1],
    ]),
    quatTrack('LeftUpperArm', [0, 0.6, 1.2], [
      [-0.35, 0, -1.85],
      [-0.25, 0, -0.7],
      [-0.35, 0, -1.85],
    ]),
    quatTrack('RightUpperArm', [0, 0.6, 1.2], [
      [-0.25, 0, 0.7],
      [-0.35, 0, 1.85],
      [-0.25, 0, 0.7],
    ]),
    quatTrack('LeftForearm', [0, 0.6, 1.2], [[-0.95, 0, 0], [-0.4, 0, 0], [-0.95, 0, 0]]),
    quatTrack('RightForearm', [0, 0.6, 1.2], [[-0.4, 0, 0], [-0.95, 0, 0], [-0.4, 0, 0]]),
    quatTrack('LeftThigh', [0, 0.3, 0.6, 0.9, 1.2], [
      [-0.18, 0, 0],
      [-0.04, 0, 0],
      [-0.18, 0, 0],
      [-0.04, 0, 0],
      [-0.18, 0, 0],
    ]),
    quatTrack('RightThigh', [0, 0.3, 0.6, 0.9, 1.2], [
      [-0.04, 0, 0],
      [-0.18, 0, 0],
      [-0.04, 0, 0],
      [-0.18, 0, 0],
      [-0.04, 0, 0],
    ]),
  ]);

  // 7. WAVING (friendly wave with right hand raised)
  const waving = new THREE.AnimationClip('waving', 1.15, [
    posTrack('Hips', [0, 0.575, 1.15], [
      [0, BASE_HIP_Y, 0],
      [0, BASE_HIP_Y + 0.02, 0],
      [0, BASE_HIP_Y, 0],
    ]),
    quatTrack('Head', [0, 0.575, 1.15], [[0, 0.06, -0.09], [0, -0.04, -0.06], [0, 0.06, -0.09]]),
    quatTrack('RightUpperArm', [0, 0.575, 1.15], [[-0.2, 0, 2.25], [-0.2, 0, 2.08], [-0.2, 0, 2.25]]),
    quatTrack('RightForearm', [0, 0.2875, 0.575, 0.8625, 1.15], [
      [0, 0, -0.35],
      [0, 0, 0.38],
      [0, 0, -0.35],
      [0, 0, 0.38],
      [0, 0, -0.35],
    ]),
    quatTrack('LeftUpperArm', [0, 1.15], [[0.04, 0, -0.18], [0.04, 0, -0.18]]),
    quatTrack('LeftForearm', [0, 1.15], [[-0.25, 0, 0], [-0.25, 0, 0]]),
  ]);

  // 8. LAUGHING (head tilted back warmly, natural chuckling chest/shoulder bounce)
  const laughing = new THREE.AnimationClip('laughing', 0.72, [
    posTrack('Hips', [0, 0.18, 0.36, 0.54, 0.72], [
      [0, BASE_HIP_Y - 0.02, 0],
      [0, BASE_HIP_Y + 0.02, 0],
      [0, BASE_HIP_Y - 0.02, 0],
      [0, BASE_HIP_Y + 0.02, 0],
      [0, BASE_HIP_Y - 0.02, 0],
    ]),
    quatTrack('Spine', [0, 0.36, 0.72], [[-0.14, 0, 0], [-0.06, 0, 0], [-0.14, 0, 0]]),
    quatTrack('Head', [0, 0.18, 0.36, 0.54, 0.72], [
      [-0.2, 0, 0.04],
      [-0.12, 0, -0.04],
      [-0.2, 0, 0.04],
      [-0.12, 0, -0.04],
      [-0.2, 0, 0.04],
    ]),
    quatTrack('LeftUpperArm', [0, 0.36, 0.72], [[-0.4, 0, -0.55], [-0.55, 0, -0.35], [-0.4, 0, -0.55]]),
    quatTrack('RightUpperArm', [0, 0.36, 0.72], [[-0.4, 0, 0.55], [-0.55, 0, 0.35], [-0.4, 0, 0.55]]),
    quatTrack('LeftForearm', [0, 0.72], [[-1.1, 0, 0], [-1.1, 0, 0]]),
    quatTrack('RightForearm', [0, 0.72], [[-1.1, 0, 0], [-1.1, 0, 0]]),
  ]);

  // 9. THINKING (hand brought near chin, contemplative head tilt)
  const thinking = new THREE.AnimationClip('thinking', 2.4, [
    posTrack('Hips', [0, 1.2, 2.4], [[0, BASE_HIP_Y, 0], [0, BASE_HIP_Y + 0.01, 0], [0, BASE_HIP_Y, 0]]),
    quatTrack('Head', [0, 1.2, 2.4], [[0.06, 0.14, 0.12], [0.1, 0.18, 0.16], [0.06, 0.14, 0.12]]),
    quatTrack('RightUpperArm', [0, 2.4], [[-0.85, 0.2, 0.24], [-0.85, 0.2, 0.24]]),
    quatTrack('RightForearm', [0, 1.2, 2.4], [[-1.65, 0, -0.22], [-1.72, 0, -0.26], [-1.65, 0, -0.22]]),
    quatTrack('LeftUpperArm', [0, 2.4], [[0.08, 0, -0.32], [0.08, 0, -0.32]]),
    quatTrack('LeftForearm', [0, 2.4], [[-0.95, 0, 0.25], [-0.95, 0, 0.25]]),
    quatTrack('Antenna', [0, 1.2, 2.4], [[0.08, 0, 0.05], [-0.06, 0, -0.05], [0.08, 0, 0.05]]),
  ]);

  // 10. LISTENING (leaning slightly forward, attentive interested posture)
  const listening = new THREE.AnimationClip('listening', 1.8, [
    posTrack('Hips', [0, 0.9, 1.8], [[0, BASE_HIP_Y, 0], [0, BASE_HIP_Y + 0.01, 0], [0, BASE_HIP_Y, 0]]),
    quatTrack('Spine', [0, 1.8], [[0.07, 0, 0], [0.07, 0, 0]]),
    quatTrack('Head', [0, 0.9, 1.8], [[0.03, 0.06, 0.12], [0.05, 0.09, 0.15], [0.03, 0.06, 0.12]]),
    quatTrack('LeftUpperArm', [0, 1.8], [[-0.12, 0, -0.18], [-0.12, 0, -0.18]]),
    quatTrack('RightUpperArm', [0, 1.8], [[-0.12, 0, 0.18], [-0.12, 0, 0.18]]),
    quatTrack('LeftForearm', [0, 1.8], [[-0.45, 0, 0], [-0.45, 0, 0]]),
    quatTrack('RightForearm', [0, 1.8], [[-0.45, 0, 0], [-0.45, 0, 0]]),
  ]);

  // 11. TALKING (expressive natural conversational hand gestures while facing user)
  const talking = new THREE.AnimationClip('talking', 1.7, [
    posTrack('Hips', [0, 0.85, 1.7], [[0, BASE_HIP_Y, 0], [0, BASE_HIP_Y + 0.014, 0], [0, BASE_HIP_Y, 0]]),
    quatTrack('Head', [0, 0.425, 0.85, 1.275, 1.7], [
      [0.02, 0.04, 0.03],
      [-0.03, -0.04, -0.04],
      [0.03, 0.04, 0.04],
      [-0.02, -0.04, -0.02],
      [0.02, 0.04, 0.03],
    ]),
    quatTrack('LeftUpperArm', [0, 0.85, 1.7], [[-0.42, 0, -0.28], [-0.62, 0, -0.38], [-0.42, 0, -0.28]]),
    quatTrack('RightUpperArm', [0, 0.85, 1.7], [[-0.62, 0, 0.38], [-0.42, 0, 0.28], [-0.62, 0, 0.38]]),
    quatTrack('LeftForearm', [0, 0.85, 1.7], [[-0.85, 0, 0], [-1.05, 0, 0], [-0.85, 0, 0]]),
    quatTrack('RightForearm', [0, 0.85, 1.7], [[-1.05, 0, 0], [-0.85, 0, 0], [-1.05, 0, 0]]),
  ]);

  // 12. SEARCHING (curious web-scanning pose: subtle side scan + raised data-check hand)
  const searching = new THREE.AnimationClip('searching', 1.6, [
    posTrack('Hips', [0, 0.8, 1.6], [[0, BASE_HIP_Y, 0], [0, BASE_HIP_Y + 0.014, 0], [0, BASE_HIP_Y, 0]]),
    quatTrack('Spine', [0, 0.8, 1.6], [[0.06, -0.08, 0], [0.06, 0.08, 0], [0.06, -0.08, 0]]),
    quatTrack('Head', [0, 0.4, 0.8, 1.2, 1.6], [
      [0.02, -0.22, 0.04],
      [0.0, 0.0, 0.0],
      [0.02, 0.22, -0.04],
      [0.0, 0.0, 0.0],
      [0.02, -0.22, 0.04],
    ]),
    quatTrack('RightUpperArm', [0, 0.8, 1.6], [[-1.05, 0.15, 0.3], [-1.15, 0.05, 0.22], [-1.05, 0.15, 0.3]]),
    quatTrack('RightForearm', [0, 0.8, 1.6], [[-1.35, 0, 0], [-1.45, 0, 0], [-1.35, 0, 0]]),
    quatTrack('LeftUpperArm', [0, 1.6], [[-0.25, 0, -0.22], [-0.25, 0, -0.22]]),
    quatTrack('LeftForearm', [0, 1.6], [[-0.7, 0, 0], [-0.7, 0, 0]]),
  ]);

  // 13. SLEEPING (seated calm nap)
  const sleeping = new THREE.AnimationClip('sleeping', 3.4, [
    posTrack('Hips', [0, 1.7, 3.4], [
      [0, SIT_HIP_Y, -0.05],
      [0, SIT_HIP_Y + 0.015, -0.05],
      [0, SIT_HIP_Y, -0.05],
    ]),
    quatTrack('Spine', [0, 1.7, 3.4], [[0.22, 0, 0], [0.25, 0, 0], [0.22, 0, 0]]),
    quatTrack('Head', [0, 1.7, 3.4], [[0.38, 0, 0.1], [0.42, 0, 0.12], [0.38, 0, 0.1]]),
    quatTrack('LeftThigh', [0, 3.4], [[-1.4, -0.1, 0], [-1.4, -0.1, 0]]),
    quatTrack('RightThigh', [0, 3.4], [[-1.4, 0.1, 0], [-1.4, 0.1, 0]]),
    quatTrack('LeftShin', [0, 3.4], [[1.35, 0, 0], [1.35, 0, 0]]),
    quatTrack('RightShin', [0, 3.4], [[1.35, 0, 0], [1.35, 0, 0]]),
    quatTrack('LeftUpperArm', [0, 3.4], [[0.1, 0, -0.22], [0.1, 0, -0.22]]),
    quatTrack('RightUpperArm', [0, 3.4], [[0.1, 0, 0.22], [0.1, 0, 0.22]]),
    quatTrack('LeftForearm', [0, 3.4], [[-0.6, 0, 0], [-0.6, 0, 0]]),
    quatTrack('RightForearm', [0, 3.4], [[-0.6, 0, 0], [-0.6, 0, 0]]),
  ]);

  // 14. HAPPY (upbeat celebration pose)
  const happy = new THREE.AnimationClip('happy', 1.1, [
    posTrack('Hips', [0, 0.275, 0.55, 0.825, 1.1], [
      [0, BASE_HIP_Y - 0.03, 0],
      [0, BASE_HIP_Y + 0.09, 0],
      [0, BASE_HIP_Y - 0.015, 0],
      [0, BASE_HIP_Y + 0.09, 0],
      [0, BASE_HIP_Y - 0.03, 0],
    ]),
    quatTrack('Head', [0, 0.55, 1.1], [[-0.08, 0, 0.08], [-0.08, 0, -0.08], [-0.08, 0, 0.08]]),
    quatTrack('LeftUpperArm', [0, 0.55, 1.1], [[0, 0, -2.1], [0, 0, -1.8], [0, 0, -2.1]]),
    quatTrack('RightUpperArm', [0, 0.55, 1.1], [[0, 0, 2.1], [0, 0, 1.8], [0, 0, 2.1]]),
    quatTrack('LeftForearm', [0, 1.1], [[-0.35, 0, 0], [-0.35, 0, 0]]),
    quatTrack('RightForearm', [0, 1.1], [[-0.35, 0, 0], [-0.35, 0, 0]]),
  ]);

  // 15. SAD (empathetic drooping shoulders & lowered head)
  const sad = new THREE.AnimationClip('sad', 2.8, [
    posTrack('Hips', [0, 1.4, 2.8], [
      [0, BASE_HIP_Y - 0.04, 0],
      [0, BASE_HIP_Y - 0.05, 0],
      [0, BASE_HIP_Y - 0.04, 0],
    ]),
    quatTrack('Spine', [0, 1.4, 2.8], [[0.18, 0, 0], [0.22, 0, 0], [0.18, 0, 0]]),
    quatTrack('Head', [0, 1.4, 2.8], [[0.3, -0.06, 0.06], [0.34, 0.06, -0.06], [0.3, -0.06, 0.06]]),
    quatTrack('LeftUpperArm', [0, 2.8], [[0.18, 0, -0.08], [0.18, 0, -0.08]]),
    quatTrack('RightUpperArm', [0, 2.8], [[0.18, 0, 0.08], [0.18, 0, 0.08]]),
    quatTrack('LeftForearm', [0, 2.8], [[-0.12, 0, 0], [-0.12, 0, 0]]),
    quatTrack('RightForearm', [0, 2.8], [[-0.12, 0, 0], [-0.12, 0, 0]]),
  ]);

  // 16. SURPRISED (quick startled lean back & open arms)
  const surprised = new THREE.AnimationClip('surprised', 1.4, [
    posTrack('Hips', [0, 0.25, 0.7, 1.4], [
      [0, BASE_HIP_Y, 0],
      [0, BASE_HIP_Y + 0.07, -0.07],
      [0, BASE_HIP_Y + 0.03, -0.03],
      [0, BASE_HIP_Y, 0],
    ]),
    quatTrack('Spine', [0, 0.25, 1.4], [[0, 0, 0], [-0.16, 0, 0], [-0.1, 0, 0]]),
    quatTrack('Head', [0, 0.25, 1.4], [[0, 0, 0], [-0.18, 0, 0], [-0.12, 0, 0]]),
    quatTrack('LeftUpperArm', [0, 0.25, 1.4], [[0, 0, -0.25], [-0.3, 0, -1.4], [-0.2, 0, -1.1]]),
    quatTrack('RightUpperArm', [0, 0.25, 1.4], [[0, 0, 0.25], [-0.3, 0, 1.4], [-0.2, 0, 1.1]]),
    quatTrack('LeftForearm', [0, 0.25, 1.4], [[-0.2, 0, 0], [-0.65, 0, 0], [-0.55, 0, 0]]),
    quatTrack('RightForearm', [0, 0.25, 1.4], [[-0.2, 0, 0], [-0.65, 0, 0], [-0.55, 0, 0]]),
  ]);

  // 17. ERROR (apologetic head shake & reassuring raised palm)
  const error = new THREE.AnimationClip('error', 1.4, [
    posTrack('Hips', [0, 0.7, 1.4], [
      [0, BASE_HIP_Y - 0.02, 0],
      [0, BASE_HIP_Y - 0.03, 0],
      [0, BASE_HIP_Y - 0.02, 0],
    ]),
    quatTrack('Spine', [0, 1.4], [[0.08, 0, 0], [0.08, 0, 0]]),
    quatTrack('Head', [0, 0.35, 0.7, 1.05, 1.4], [
      [0.12, -0.18, 0.05],
      [0.14, 0.18, -0.05],
      [0.12, -0.14, 0.04],
      [0.12, 0.1, -0.03],
      [0.12, -0.18, 0.05],
    ]),
    quatTrack('RightUpperArm', [0, 0.7, 1.4], [[-0.55, 0, 0.35], [-0.65, 0, 0.42], [-0.55, 0, 0.35]]),
    quatTrack('RightForearm', [0, 0.7, 1.4], [[-1.1, 0, 0], [-1.2, 0, 0], [-1.1, 0, 0]]),
    quatTrack('LeftUpperArm', [0, 1.4], [[0.08, 0, -0.22], [0.08, 0, -0.22]]),
    quatTrack('LeftForearm', [0, 1.4], [[-0.4, 0, 0], [-0.4, 0, 0]]),
  ]);

  return {
    idle,
    walking,
    running,
    sitting,
    standing,
    dancing,
    waving,
    laughing,
    thinking,
    listening,
    talking,
    searching,
    sleeping,
    happy,
    sad,
    surprised,
    error,
  };
}
