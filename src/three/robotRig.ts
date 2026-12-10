import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import type { CompanionPersona, EmotionState, OutfitId, RobotAppearance } from '../shared/types';

export interface RobotRig {
  root: THREE.Group;
  skeleton: THREE.Skeleton;
  bones: Record<string, THREE.Bone>;
  materials: {
    primary: THREE.MeshPhysicalMaterial;
    accent: THREE.MeshStandardMaterial;
    joint: THREE.MeshStandardMaterial;
    skin: THREE.MeshPhysicalMaterial;
    hair: THREE.MeshPhysicalMaterial;
    hairHighlight: THREE.MeshStandardMaterial;
    visor: THREE.MeshPhysicalMaterial;
    eye: THREE.MeshStandardMaterial;
    mouth: THREE.MeshStandardMaterial;
    cheek: THREE.MeshStandardMaterial;
    cloth: THREE.MeshStandardMaterial;
    gold: THREE.MeshStandardMaterial;
  };
  face: {
    leftEyeGroup: THREE.Group;
    rightEyeGroup: THREE.Group;
    leftIris: THREE.Mesh;
    rightIris: THREE.Mesh;
    leftPupil: THREE.Mesh;
    rightPupil: THREE.Mesh;
    leftEyelid: THREE.Mesh;
    rightEyelid: THREE.Mesh;
    leftBrow: THREE.Mesh;
    rightBrow: THREE.Mesh;
    mouthGroup: THREE.Group;
    mouthCavity: THREE.Mesh;
    upperLip: THREE.Mesh;
    lowerLip: THREE.Mesh;
    teethStrip: THREE.Mesh;
    cheekLeft: THREE.Mesh;
    cheekRight: THREE.Mesh;
    coreHeart: THREE.Mesh;
    antennaOrb: THREE.Mesh;
  };
  outfits: Record<OutfitId, THREE.Group>;
  applyAppearance: (appearance: RobotAppearance) => void;
  applyPersona: (persona: CompanionPersona) => void;
  updateFaceExpression: (
    emotion: EmotionState,
    lipOpen: number,
    blinkFactor: number,
    lookX: number,
    lookY: number,
    dt: number
  ) => void;
  dispose: () => void;
}

function makeRoundedBoxGeometry(
  w: number,
  h: number,
  d: number,
  r = 0.04,
  segs = 4
): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(w, h, d, segs, segs, segs);
  const pos = geo.attributes.position;
  const hw = Math.max(0.001, w / 2 - r);
  const hh = Math.max(0.001, h / 2 - r);
  const hd = Math.max(0.001, d / 2 - r);
  const v = new THREE.Vector3();
  const clamped = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    clamped.set(
      THREE.MathUtils.clamp(v.x, -hw, hw),
      THREE.MathUtils.clamp(v.y, -hh, hh),
      THREE.MathUtils.clamp(v.z, -hd, hd)
    );
    v.sub(clamped).normalize().multiplyScalar(r).add(clamped);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates a smooth curved tapered anime hair lock (pivot at root [0,0,0], sweeping down -Y and curving forward +Z)
 */
function makeAnimeHairLockGeometry(
  length: number,
  width: number,
  thickness: number,
  curveZ = 0.032,
  curveX = 0
): THREE.BufferGeometry {
  const segsY = 10;
  const radialSegs = 8;
  const geo = new THREE.CylinderGeometry(width * 0.65, 0.002, length, radialSegs, segsY, false);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    // t = 0 at top root, t = 1 at pointed tip
    const t = THREE.MathUtils.clamp((length / 2 - y) / length, 0, 1);
    // Swell slightly near upper-mid, taper gracefully to tip
    const profile = Math.sin(Math.pow(t, 0.65) * Math.PI * 0.92) * 0.55 + (1 - t) * 0.65;
    const nx = x * profile + Math.sin(t * Math.PI * 0.7) * curveX;
    const ny = -t * length;
    const nz = z * (thickness / Math.max(0.001, width)) * profile + Math.sin(t * Math.PI * 0.75) * curveZ;
    pos.setXYZ(i, nx, ny, nz);
  }
  geo.computeVertexNormals();
  return geo;
}

export function createAnimeBoyRig(initialAppearance: RobotAppearance): RobotRig {
  const disposables: { dispose: () => void }[] = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  const root = new THREE.Group();
  root.name = 'AIAnimeBoyRoot';

  // --- CALIBRATED ANIME & TECHWEAR PBR MATERIALS ---
  const primaryMat = track(
    new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(initialAppearance.primaryColor),
      roughness: 0.48,
      metalness: 0.12,
      clearcoat: 0.2,
      clearcoatRoughness: 0.42,
    })
  );

  const accentMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(initialAppearance.accentColor),
      roughness: 0.25,
      metalness: 0.45,
      emissive: new THREE.Color(initialAppearance.accentColor),
      emissiveIntensity: 0.5,
    })
  );

  const jointMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#131b2e'),
      roughness: 0.72,
      metalness: 0.18,
    })
  );

  const pantsMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#4b4d37'),
      roughness: 0.86,
      metalness: 0.03,
    })
  );

  const bootMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#2d271f'),
      roughness: 0.78,
      metalness: 0.08,
    })
  );

  // Warm sunlit realistic boy skin
  const skinMat = track(
    new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#efc1a4'),
      roughness: 0.7,
      metalness: 0.0,
      sheen: 0.15,
      sheenRoughness: 0.85,
      sheenColor: new THREE.Color('#fad4c0'),
      clearcoat: 0.0,
      envMapIntensity: 0.25,
    })
  );

  // Natural tousled chestnut brown hair
  const hairMat = track(
    new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#523724'),
      roughness: 0.52,
      metalness: 0.04,
      clearcoat: 0.16,
      clearcoatRoughness: 0.48,
      sheen: 0.28,
      sheenColor: new THREE.Color('#8c674a'),
    })
  );

  // Subtle sunlit warm brown hair highlight
  const hairHighlightMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#6b4b34'),
      emissive: new THREE.Color('#4a3222'),
      emissiveIntensity: 0.04,
      roughness: 0.48,
      metalness: 0.04,
    })
  );

  const visorMat = track(
    new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#0b1426'),
      roughness: 0.18,
      metalness: 0.15,
      transparent: true,
      opacity: 0.76,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12,
    })
  );

  const eyeMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(initialAppearance.eyeColor),
      emissive: new THREE.Color(initialAppearance.eyeColor),
      emissiveIntensity: 0.12,
      roughness: 0.18,
      metalness: 0.04,
    })
  );

  const irisRimMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#18242b'),
      roughness: 0.28,
      metalness: 0.05,
    })
  );

  const scleraMat = track(
    new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#f8fafc'),
      roughness: 0.22,
      metalness: 0.0,
      clearcoat: 0.5,
      envMapIntensity: 0.25,
    })
  );

  const pupilMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#040812'),
      roughness: 0.1,
      metalness: 0.1,
    })
  );

  const lashMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#0c1220'),
      roughness: 0.48,
      metalness: 0.05,
    })
  );

  const mouthMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#c9766b'),
      roughness: 0.48,
      metalness: 0.0,
    })
  );

  const mouthCavityMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#3b121c'),
      roughness: 0.8,
      metalness: 0.0,
    })
  );

  const cheekMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#fb7185'),
      emissive: new THREE.Color('#f43f5e'),
      emissiveIntensity: 0.18,
      roughness: 0.65,
      transparent: true,
      opacity: 0.14,
    })
  );

  const clothMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(initialAppearance.accentColor),
      roughness: 0.82,
      metalness: 0.04,
    })
  );

  const goldMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#7c8287'),
      roughness: 0.32,
      metalness: 0.78,
      emissive: new THREE.Color('#1f2428'),
      emissiveIntensity: 0.05,
    })
  );

  // --- FULL HUMANOID SKELETAL HIERARCHY (20 BONES, GROUNDED AT Y = 0) ---
  const hipsBone = new THREE.Bone();
  hipsBone.name = 'Hips';
  hipsBone.position.set(0, 0.86, 0);

  const spineBone = new THREE.Bone();
  spineBone.name = 'Spine';
  spineBone.position.set(0, 0.14, 0);
  hipsBone.add(spineBone);

  const chestBone = new THREE.Bone();
  chestBone.name = 'Chest';
  chestBone.position.set(0, 0.22, 0);
  spineBone.add(chestBone);

  const neckBone = new THREE.Bone();
  neckBone.name = 'Neck';
  neckBone.position.set(0, 0.235, 0);
  chestBone.add(neckBone);

  const headBone = new THREE.Bone();
  headBone.name = 'Head';
  headBone.position.set(0, 0.095, 0);
  neckBone.add(headBone);

  // Hair tuft secondary-motion bone
  const antennaBone = new THREE.Bone();
  antennaBone.name = 'Antenna';
  antennaBone.position.set(0, 0.25, 0.01);
  headBone.add(antennaBone);

  // Arms (tucked cleanly into jacket shoulders)
  const leftShoulderBone = new THREE.Bone();
  leftShoulderBone.name = 'LeftShoulder';
  leftShoulderBone.position.set(0.155, 0.195, 0);
  chestBone.add(leftShoulderBone);

  const leftUpperArmBone = new THREE.Bone();
  leftUpperArmBone.name = 'LeftUpperArm';
  leftUpperArmBone.position.set(0.045, -0.02, 0);
  leftShoulderBone.add(leftUpperArmBone);

  const leftForearmBone = new THREE.Bone();
  leftForearmBone.name = 'LeftForearm';
  leftForearmBone.position.set(0, -0.24, 0);
  leftUpperArmBone.add(leftForearmBone);

  const leftHandBone = new THREE.Bone();
  leftHandBone.name = 'LeftHand';
  leftHandBone.position.set(0, -0.22, 0);
  leftForearmBone.add(leftHandBone);

  const rightShoulderBone = new THREE.Bone();
  rightShoulderBone.name = 'RightShoulder';
  rightShoulderBone.position.set(-0.155, 0.195, 0);
  chestBone.add(rightShoulderBone);

  const rightUpperArmBone = new THREE.Bone();
  rightUpperArmBone.name = 'RightUpperArm';
  rightUpperArmBone.position.set(-0.045, -0.02, 0);
  rightShoulderBone.add(rightUpperArmBone);

  const rightForearmBone = new THREE.Bone();
  rightForearmBone.name = 'RightForearm';
  rightForearmBone.position.set(0, -0.24, 0);
  rightUpperArmBone.add(rightForearmBone);

  const rightHandBone = new THREE.Bone();
  rightHandBone.name = 'RightHand';
  rightHandBone.position.set(0, -0.22, 0);
  rightForearmBone.add(rightHandBone);

  // Legs (0.86 - 0.05 - 0.38 - 0.35 - 0.08 = 0.00 ground)
  const leftThighBone = new THREE.Bone();
  leftThighBone.name = 'LeftThigh';
  leftThighBone.position.set(0.098, -0.05, 0);
  hipsBone.add(leftThighBone);

  const leftShinBone = new THREE.Bone();
  leftShinBone.name = 'LeftShin';
  leftShinBone.position.set(0, -0.38, 0);
  leftThighBone.add(leftShinBone);

  const leftFootBone = new THREE.Bone();
  leftFootBone.name = 'LeftFoot';
  leftFootBone.position.set(0, -0.35, 0);
  leftShinBone.add(leftFootBone);

  const rightThighBone = new THREE.Bone();
  rightThighBone.name = 'RightThigh';
  rightThighBone.position.set(-0.098, -0.05, 0);
  hipsBone.add(rightThighBone);

  const rightShinBone = new THREE.Bone();
  rightShinBone.name = 'RightShin';
  rightShinBone.position.set(0, -0.38, 0);
  rightThighBone.add(rightShinBone);

  const rightFootBone = new THREE.Bone();
  rightFootBone.name = 'RightFoot';
  rightFootBone.position.set(0, -0.35, 0);
  rightShinBone.add(rightFootBone);

  const boneList = [
    hipsBone,
    spineBone,
    chestBone,
    neckBone,
    headBone,
    antennaBone,
    leftShoulderBone,
    leftUpperArmBone,
    leftForearmBone,
    leftHandBone,
    rightShoulderBone,
    rightUpperArmBone,
    rightForearmBone,
    rightHandBone,
    leftThighBone,
    leftShinBone,
    leftFootBone,
    rightThighBone,
    rightShinBone,
    rightFootBone,
  ];
  const bones: Record<string, THREE.Bone> = {};
  for (const b of boneList) bones[b.name] = b;

  const skeleton = new THREE.Skeleton(boneList);

  // SkinnedMesh flexible tech waist / shirt hem connecting Hips (0.86) -> Spine (1.00) -> Chest (1.22)
  const waistGeo = track(new THREE.CylinderGeometry(0.142, 0.132, 0.36, 22, 6));
  const posAttr = waistGeo.attributes.position;
  const skinIndices: number[] = [];
  const skinWeights: number[] = [];
  for (let i = 0; i < posAttr.count; i++) {
    const y = posAttr.getY(i);
    const t = THREE.MathUtils.clamp((y + 0.18) / 0.36, 0, 1);
    if (t < 0.5) {
      const k = t * 2;
      skinIndices.push(0, 1, 0, 0);
      skinWeights.push(1 - k, k, 0, 0);
    } else {
      const k = (t - 0.5) * 2;
      skinIndices.push(1, 2, 0, 0);
      skinWeights.push(1 - k, k, 0, 0);
    }
  }
  waistGeo.scale(1.06, 1.0, 0.72);
  waistGeo.translate(0, 1.04, 0);
  waistGeo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  waistGeo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));

  root.add(hipsBone);
  root.updateMatrixWorld(true);

  const skinnedWaist = new THREE.SkinnedMesh(waistGeo, primaryMat);
  skinnedWaist.name = 'TorsoWaistSkinned';
  skinnedWaist.castShadow = true;
  skinnedWaist.bind(skeleton);
  root.add(skinnedWaist);

  const addMesh = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    pos: [number, number, number] = [0, 0, 0],
    rot: [number, number, number] = [0, 0, 0],
    castShadow = true
  ) => {
    track(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(...pos);
    mesh.rotation.set(...rot);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  // --- PELVIS / TACTICAL BELT ---
  addMesh(hipsBone, makeRoundedBoxGeometry(0.275, 0.145, 0.19, 0.055, 4), pantsMat, [0, 0.01, 0]);
  addMesh(hipsBone, makeRoundedBoxGeometry(0.285, 0.036, 0.2, 0.012, 3), bootMat, [0, 0.06, 0]);
  addMesh(hipsBone, makeRoundedBoxGeometry(0.058, 0.032, 0.016, 0.006, 2), goldMat, [0, 0.06, 0.102], [0, 0, 0], false);

  // --- BASE T-SHIRT / TORSO (ADAPTS SEAMLESSLY ACROSS ALL OUTFITS) ---
  addMesh(chestBone, makeRoundedBoxGeometry(0.305, 0.34, 0.185, 0.055, 5), primaryMat, [0, 0.065, -0.004]);
  // Crew-neck t-shirt neckline
  addMesh(chestBone, new THREE.CylinderGeometry(0.072, 0.082, 0.032, 18), primaryMat, [0, 0.23, 0.002]);

  // Sci-fi chest core & lapel accents (shown on futuristic outfits, hidden on tactical outfit)
  const cyberTorsoTrim = new THREE.Group();
  addMesh(cyberTorsoTrim, makeRoundedBoxGeometry(0.11, 0.3, 0.024, 0.012, 3), jointMat, [0, 0.08, 0.086]);
  for (const side of [-1, 1]) {
    addMesh(
      cyberTorsoTrim,
      makeRoundedBoxGeometry(0.01, 0.255, 0.014, 0.004, 2),
      accentMat,
      [side * 0.048, 0.095, 0.098],
      [0, 0, side * 0.13],
      false
    );
  }
  const coreHeart = addMesh(
    cyberTorsoTrim,
    new THREE.OctahedronGeometry(0.022, 0),
    eyeMat,
    [0, 0.135, 0.102],
    [0, 0, Math.PI / 4],
    false
  );
  coreHeart.scale.set(1.0, 1.25, 0.42);
  chestBone.add(cyberTorsoTrim);

  // --- NATURAL NECK ---
  addMesh(neckBone, new THREE.CylinderGeometry(0.048, 0.057, 0.1, 18), skinMat, [0, 0.04, 0]);
  addMesh(neckBone, new THREE.CylinderGeometry(0.062, 0.069, 0.028, 18), primaryMat, [0, 0.0, 0]);

  // --- HANDSOME 3D ANIME BOY HEAD & FACE ---
  const headGroup = new THREE.Group();
  headGroup.name = 'AnimeHeadShell';
  headBone.add(headGroup);

  // Sculpted cranium
  const cranium = addMesh(
    headGroup,
    new THREE.SphereGeometry(0.138, 28, 24),
    skinMat,
    [0, 0.142, -0.004]
  );
  cranium.scale.set(0.92, 1.0, 0.94);

  // Sculpted anime cheek/jawline taper + delicate chin
  const jaw = addMesh(
    headGroup,
    new THREE.SphereGeometry(0.108, 24, 18),
    skinMat,
    [0, 0.08, 0.014]
  );
  jaw.scale.set(0.84, 0.9, 0.88);

  const chin = addMesh(
    headGroup,
    new THREE.SphereGeometry(0.044, 16, 14),
    skinMat,
    [0, 0.032, 0.048]
  );
  chin.scale.set(0.9, 0.72, 0.92);

  // Subtle sculpted anime nose bridge
  addMesh(
    headGroup,
    new THREE.ConeGeometry(0.011, 0.038, 8),
    skinMat,
    [0, 0.102, 0.126],
    [0.34, 0, 0],
    false
  );

  // Ears
  for (const side of [-1, 1]) {
    const ear = addMesh(
      headGroup,
      new THREE.SphereGeometry(0.025, 14, 12),
      skinMat,
      [side * 0.126, 0.118, -0.01],
      [0, side * 0.25, -side * 0.1]
    );
    ear.scale.set(0.42, 1.1, 0.7);
    if (side === 1) {
      addMesh(
        headGroup,
        new THREE.TorusGeometry(0.012, 0.003, 8, 16),
        accentMat,
        [side * 0.132, 0.102, -0.008],
        [0, Math.PI / 2, 0],
        false
      );
    }
  }

  // --- EXPRESSIVE HANDSOME ANIME EYES ---
  const makeAnimeEye = (side: -1 | 1) => {
    const xOffset = side * 0.049;
    const group = new THREE.Group();
    group.position.set(xOffset, 0.126, 0.114);
    group.rotation.y = side * 0.15;
    headBone.add(group);

    // Sclera backdrop
    const sclera = addMesh(
      group,
      new THREE.SphereGeometry(0.031, 20, 16),
      scleraMat,
      [0, 0, -0.007],
      [0, 0, 0],
      false
    );
    sclera.scale.set(1.06, 0.76, 0.45);

    // Outer dark limbal ring behind iris for crisp anime contrast
    const irisOuter = addMesh(
      group,
      new THREE.CylinderGeometry(0.023, 0.023, 0.006, 24),
      irisRimMat,
      [0, -0.001, 0.004],
      [Math.PI / 2, 0, 0],
      false
    );
    irisOuter.scale.set(0.9, 1.0, 1.06);

    // Rich Colored Anime Iris
    const iris = addMesh(
      group,
      new THREE.CylinderGeometry(0.0195, 0.0195, 0.0075, 24),
      eyeMat,
      [0, -0.001, 0.005],
      [Math.PI / 2, 0, 0],
      false
    );
    iris.scale.set(0.9, 1.0, 1.06);

    // Deep Pupil
    const pupil = addMesh(
      group,
      new THREE.CylinderGeometry(0.0095, 0.0095, 0.009, 20),
      pupilMat,
      [0, -0.001, 0.006],
      [Math.PI / 2, 0, 0],
      false
    );

    // Crisp Anime Catchlights
    const catchMat = track(new THREE.MeshBasicMaterial({ color: 0xffffff }));
    addMesh(
      pupil,
      new THREE.SphereGeometry(0.0054, 10, 10),
      catchMat,
      [0.0075, 0.0065, 0.006],
      [0, 0, 0],
      false
    );
    addMesh(
      pupil,
      new THREE.SphereGeometry(0.0028, 8, 8),
      catchMat,
      [-0.005, 0.0055, -0.006],
      [0, 0, 0],
      false
    );

    // Sharp sculpted upper eyelash arc
    addMesh(
      group,
      makeRoundedBoxGeometry(0.058, 0.0085, 0.015, 0.0035, 2),
      lashMat,
      [0, 0.021, 0.007],
      [0, 0, -side * 0.08],
      false
    );

    // Skin-toned upper eyelid shutter
    const eyelid = addMesh(
      group,
      makeRoundedBoxGeometry(0.064, 0.048, 0.02, 0.007, 2),
      skinMat,
      [0, 0.024, 0.009],
      [0, 0, 0],
      false
    );
    eyelid.scale.y = 0.04;

    // Expressive Anime Eyebrow
    const brow = addMesh(
      headBone,
      makeRoundedBoxGeometry(0.052, 0.0075, 0.011, 0.003, 2),
      hairMat,
      [xOffset, 0.168, 0.12],
      [0, side * 0.16, -side * 0.06],
      false
    );

    return { group, iris, pupil, eyelid, brow };
  };

  const leftEye = makeAnimeEye(-1);
  const rightEye = makeAnimeEye(1);

  // Subtle warm cheek blush
  const cheekLeft = addMesh(
    headBone,
    new THREE.SphereGeometry(0.019, 12, 12),
    cheekMat,
    [-0.072, 0.088, 0.102],
    [0, -0.35, 0],
    false
  );
  cheekLeft.scale.set(1.25, 0.58, 0.22);

  const cheekRight = addMesh(
    headBone,
    new THREE.SphereGeometry(0.019, 12, 12),
    cheekMat,
    [0.072, 0.088, 0.102],
    [0, 0.35, 0],
    false
  );
  cheekRight.scale.set(1.25, 0.58, 0.22);

  // --- ARTICULATED REAL-TIME LIP-SYNC MOUTH ---
  const mouthGroup = new THREE.Group();
  mouthGroup.position.set(0, 0.055, 0.11);
  headBone.add(mouthGroup);

  const mouthCavity = addMesh(
    mouthGroup,
    new THREE.SphereGeometry(0.017, 14, 12),
    mouthCavityMat,
    [0, 0, -0.002],
    [0, 0, 0],
    false
  );
  mouthCavity.scale.set(1.1, 0.15, 0.42);

  const teethStrip = addMesh(
    mouthGroup,
    makeRoundedBoxGeometry(0.023, 0.0055, 0.006, 0.002, 2),
    scleraMat,
    [0, 0.0035, 0.003],
    [0, 0, 0],
    false
  );
  teethStrip.visible = false;

  const upperLip = addMesh(
    mouthGroup,
    makeRoundedBoxGeometry(0.038, 0.006, 0.009, 0.0025, 2),
    mouthMat,
    [0, 0.0035, 0.0045],
    [0, 0, 0],
    false
  );

  const lowerLip = addMesh(
    mouthGroup,
    makeRoundedBoxGeometry(0.031, 0.006, 0.009, 0.0025, 2),
    mouthMat,
    [0, -0.0035, 0.004],
    [0, 0, 0],
    false
  );

  // --- STYLIZED LAYERED ANIME HAIR (CROWN/BACK CAP + CLEAN FOREHEAD BANGS) ---
  const hairGroup = new THREE.Group();
  hairGroup.name = 'AnimeHair';
  headBone.add(hairGroup);

  // Upper/back hemisphere hair skull cap tilted back cleanly so it NEVER clips over eyes!
  const hairCap = addMesh(
    hairGroup,
    new THREE.SphereGeometry(0.146, 26, 18, 0, Math.PI * 2, 0, Math.PI * 0.56),
    hairMat,
    [0, 0.152, -0.016],
    [-0.36, 0, 0]
  );
  hairCap.scale.set(0.97, 0.96, 1.02);

  // Back nape hair layer
  const backHair = addMesh(
    hairGroup,
    makeAnimeHairLockGeometry(0.19, 0.115, 0.055, -0.025, 0),
    hairMat,
    [0, 0.17, -0.105],
    [0.24, 0, 0]
  );
  backHair.scale.set(1.1, 1.0, 0.9);

  // Clean sweeping anime bangs framing forehead gracefully ABOVE the eyes
  const lockConfigs: Array<{
    pos: [number, number, number];
    rot: [number, number, number];
    len: number;
    w: number;
    t: number;
    cz: number;
    cx: number;
    highlight?: boolean;
  }> = [
    // Center-left & center-right parted swept bangs ending neatly at y ~ 0.175..0.19 (above eyes!)
    { pos: [-0.018, 0.278, 0.055], rot: [-0.52, -0.18, -0.35], len: 0.125, w: 0.042, t: 0.026, cz: 0.024, cx: -0.02 },
    { pos: [0.024, 0.278, 0.055], rot: [-0.52, 0.18, 0.32], len: 0.12, w: 0.042, t: 0.026, cz: 0.024, cx: 0.018 },
    { pos: [0.004, 0.276, 0.062], rot: [-0.56, 0.05, 0.14], len: 0.108, w: 0.028, t: 0.02, cz: 0.022, cx: 0.01, highlight: true },
    { pos: [-0.062, 0.268, 0.048], rot: [-0.46, -0.38, -0.25], len: 0.142, w: 0.04, t: 0.024, cz: 0.024, cx: -0.016 },
    { pos: [0.066, 0.268, 0.048], rot: [-0.46, 0.38, 0.25], len: 0.142, w: 0.04, t: 0.024, cz: 0.024, cx: 0.016 },
    // Sleek temple side locks framing cheeks/ears
    { pos: [-0.118, 0.228, 0.012], rot: [-0.12, -0.4, -0.1], len: 0.17, w: 0.036, t: 0.022, cz: 0.024, cx: 0.01 },
    { pos: [0.118, 0.228, 0.012], rot: [-0.12, 0.4, 0.1], len: 0.17, w: 0.036, t: 0.022, cz: 0.024, cx: -0.01 },
    // Back/side crown layered spikes for anime silhouette depth
    { pos: [-0.085, 0.255, -0.06], rot: [0.55, -0.45, -0.45], len: 0.14, w: 0.046, t: 0.028, cz: -0.02, cx: -0.015 },
    { pos: [0.085, 0.255, -0.06], rot: [0.55, 0.45, 0.45], len: 0.14, w: 0.046, t: 0.028, cz: -0.02, cx: 0.015 },
    { pos: [0, 0.268, -0.085], rot: [0.68, 0, 0], len: 0.145, w: 0.052, t: 0.03, cz: -0.022, cx: 0 },
  ];

  for (const cfg of lockConfigs) {
    addMesh(
      hairGroup,
      makeAnimeHairLockGeometry(cfg.len, cfg.w, cfg.t, cfg.cz, cfg.cx),
      cfg.highlight ? hairHighlightMat : hairMat,
      cfg.pos,
      cfg.rot
    );
  }

  // Subtle swept anime crown lock on antennaBone (tucked low into hair silhouette)
  addMesh(
    antennaBone,
    makeAnimeHairLockGeometry(0.085, 0.026, 0.018, 0.025, 0.012),
    hairMat,
    [-0.01, 0.032, 0.01],
    [-1.95, 0.1, 0.45]
  );
  const antennaOrb = addMesh(
    antennaBone,
    new THREE.SphereGeometry(0.01, 8, 8),
    accentMat,
    [0, 0, 0],
    [0, 0, 0],
    false
  );
  antennaOrb.visible = false;

  // --- SLEEK ARMS (SHORT-SLEEVE T-SHIRT + GLOVES FOR TACTICAL, FULL SLEEVES FOR SCI-FI OUTFITS) ---
  const cyberArmGroups: THREE.Group[] = [];
  const tacticalArmGroups: THREE.Group[] = [];

  const buildArm = (
    shoulderBone: THREE.Bone,
    upperArmBone: THREE.Bone,
    forearmBone: THREE.Bone,
    handBone: THREE.Bone,
    side: 1 | -1
  ) => {
    // T-shirt / Jacket shoulder sleeve cap
    addMesh(shoulderBone, new THREE.SphereGeometry(0.052, 16, 16), primaryMat, [0, -0.005, 0]);
    // Short t-shirt upper sleeve
    addMesh(upperArmBone, new THREE.CapsuleGeometry(0.046, 0.095, 10, 16), primaryMat, [0, -0.075, 0]);

    // Bare forearm + elbow (Tactical short-sleeve mode)
    const tactUpper = new THREE.Group();
    addMesh(tactUpper, new THREE.CapsuleGeometry(0.036, 0.09, 10, 14), skinMat, [0, -0.175, 0]);
    upperArmBone.add(tactUpper);
    tacticalArmGroups.push(tactUpper);

    const tactFore = new THREE.Group();
    addMesh(tactFore, new THREE.SphereGeometry(0.035, 12, 12), skinMat, [0, 0, 0]);
    addMesh(tactFore, new THREE.CapsuleGeometry(0.033, 0.155, 10, 14), skinMat, [0, -0.105, 0]);
    forearmBone.add(tactFore);
    tacticalArmGroups.push(tactFore);

    // Full cyber sleeve (for Hoodie / Astronaut / Explorer / Royal)
    const cyberUpper = new THREE.Group();
    addMesh(cyberUpper, new THREE.CapsuleGeometry(0.044, 0.175, 10, 16), primaryMat, [0, -0.115, 0]);
    upperArmBone.add(cyberUpper);
    cyberArmGroups.push(cyberUpper);

    const cyberFore = new THREE.Group();
    addMesh(cyberFore, new THREE.SphereGeometry(0.04, 14, 14), jointMat, [0, 0, 0]);
    addMesh(cyberFore, new THREE.CapsuleGeometry(0.04, 0.155, 10, 16), primaryMat, [0, -0.105, 0]);
    addMesh(cyberFore, new THREE.CylinderGeometry(0.042, 0.042, 0.02, 16), accentMat, [0, -0.19, 0], [0, 0, 0], false);
    forearmBone.add(cyberFore);
    cyberArmGroups.push(cyberFore);

    // Fingerless tactical gloves + natural hands
    addMesh(handBone, new THREE.CylinderGeometry(0.026, 0.028, 0.026, 12), skinMat, [0, 0.005, 0]);
    addMesh(handBone, makeRoundedBoxGeometry(0.054, 0.058, 0.032, 0.012, 3), pantsMat, [0, -0.032, 0]);
    // Protective glove knuckle pad
    addMesh(handBone, makeRoundedBoxGeometry(0.05, 0.016, 0.014, 0.006, 2), bootMat, [0, -0.048, 0.012]);
    addMesh(
      handBone,
      new THREE.CapsuleGeometry(0.0085, 0.024, 6, 8),
      skinMat,
      [-side * 0.029, -0.032, 0.011],
      [0, 0, side * 0.48]
    );
    for (let f = -1.5; f <= 1.5; f += 1) {
      addMesh(
        handBone,
        new THREE.CapsuleGeometry(0.007, 0.03, 6, 8),
        skinMat,
        [f * 0.012, -0.07, 0],
        [0.08, 0, 0]
      );
    }
  };

  buildArm(leftShoulderBone, leftUpperArmBone, leftForearmBone, leftHandBone, 1);
  buildArm(rightShoulderBone, rightUpperArmBone, rightForearmBone, rightHandBone, -1);

  // --- CARGO TROUSERS & TACTICAL COMBAT BOOTS ---
  const buildLeg = (
    thighBone: THREE.Bone,
    shinBone: THREE.Bone,
    footBone: THREE.Bone,
    side: 1 | -1
  ) => {
    addMesh(thighBone, new THREE.SphereGeometry(0.066, 16, 16), pantsMat, [0, 0, 0]);
    addMesh(thighBone, new THREE.CapsuleGeometry(0.064, 0.28, 10, 16), pantsMat, [0, -0.18, 0]);
    // Side thigh cargo pocket
    addMesh(thighBone, makeRoundedBoxGeometry(0.028, 0.105, 0.085, 0.01, 2), pantsMat, [side * 0.062, -0.18, 0.006]);
    addMesh(shinBone, new THREE.SphereGeometry(0.054, 14, 14), pantsMat, [0, 0, 0]);
    addMesh(shinBone, new THREE.CapsuleGeometry(0.054, 0.27, 10, 16), pantsMat, [0, -0.17, 0]);
    // Combat boot ankle cuff
    addMesh(shinBone, new THREE.CylinderGeometry(0.056, 0.058, 0.085, 16), bootMat, [0, -0.31, 0]);
    // Rugged tactical boot upper & treaded sole
    addMesh(footBone, makeRoundedBoxGeometry(0.112, 0.072, 0.21, 0.026, 4), bootMat, [0, -0.024, 0.034]);
    addMesh(footBone, makeRoundedBoxGeometry(0.118, 0.026, 0.218, 0.01, 3), jointMat, [0, -0.065, 0.034]);
  };

  buildLeg(leftThighBone, leftShinBone, leftFootBone, 1);
  buildLeg(rightThighBone, rightShinBone, rightFootBone, -1);

  // --- SWAPPABLE OUTFITS ---
  const outfitClassic = new THREE.Group();
  const outfitHoodie = new THREE.Group();
  const outfitAstronaut = new THREE.Group();
  const outfitExplorer = new THREE.Group();
  const outfitRoyal = new THREE.Group();

  // 1. Tactical Plate-Carrier Vest (matches reference outfit)
  // Front & back carrier plates
  addMesh(outfitClassic, makeRoundedBoxGeometry(0.285, 0.275, 0.218, 0.026, 4), clothMat, [0, 0.085, 0.002]);
  // Padded shoulder straps + metallic D-rings
  for (const side of [-1, 1]) {
    addMesh(outfitClassic, makeRoundedBoxGeometry(0.062, 0.085, 0.16, 0.014, 3), clothMat, [side * 0.095, 0.225, -0.002]);
    addMesh(outfitClassic, new THREE.TorusGeometry(0.014, 0.0035, 8, 16), goldMat, [side * 0.092, 0.17, 0.108], [0, 0, 0], false);
    // Side utility pouches
    addMesh(outfitClassic, makeRoundedBoxGeometry(0.052, 0.11, 0.095, 0.012, 3), clothMat, [side * 0.15, 0.01, 0.02]);
  }
  // Upper chest Velcro loop field
  addMesh(outfitClassic, makeRoundedBoxGeometry(0.185, 0.068, 0.016, 0.006, 2), pantsMat, [0, 0.148, 0.109]);
  // Triple front MOLLE magazine pouches + carabiner clip
  for (const xPos of [-0.072, 0, 0.072]) {
    addMesh(outfitClassic, makeRoundedBoxGeometry(0.064, 0.105, 0.044, 0.01, 3), clothMat, [xPos, 0.025, 0.116]);
    addMesh(outfitClassic, makeRoundedBoxGeometry(0.044, 0.032, 0.022, 0.005, 2), bootMat, [xPos, 0.086, 0.108]);
  }
  addMesh(outfitClassic, new THREE.TorusGeometry(0.015, 0.0035, 8, 16), goldMat, [-0.022, 0.045, 0.14], [0, 0.25, 0], false);
  chestBone.add(outfitClassic);

  // 2. Tech Hoodie: layered oversized collar hood + drawstrings
  addMesh(outfitHoodie, new THREE.TorusGeometry(0.132, 0.038, 12, 26), clothMat, [0, 0.22, -0.015], [Math.PI / 2 + 0.2, 0, 0]);
  addMesh(outfitHoodie, makeRoundedBoxGeometry(0.34, 0.32, 0.225, 0.075, 4), clothMat, [0, 0.05, 0]);
  for (const side of [-1, 1]) {
    addMesh(outfitHoodie, new THREE.CylinderGeometry(0.0055, 0.0055, 0.13, 8), accentMat, [side * 0.042, 0.13, 0.118], [0, 0, 0], false);
  }
  chestBone.add(outfitHoodie);

  // 3. Exo Suit / Astronaut: sleek metallic collar ring + twin jet stabilizers
  addMesh(outfitAstronaut, new THREE.TorusGeometry(0.135, 0.022, 12, 28), goldMat, [0, 0.225, 0], [Math.PI / 2, 0, 0]);
  for (const side of [-1, 1]) {
    addMesh(outfitAstronaut, makeRoundedBoxGeometry(0.075, 0.23, 0.085, 0.028, 3), primaryMat, [side * 0.078, 0.09, -0.135]);
    addMesh(outfitAstronaut, new THREE.ConeGeometry(0.03, 0.055, 12), accentMat, [side * 0.078, -0.045, -0.135], [Math.PI, 0, 0], false);
  }
  chestBone.add(outfitAstronaut);

  // 4. Cyber Explorer: tactical scarf + futuristic AR visor glasses on face
  addMesh(outfitExplorer, new THREE.TorusGeometry(0.115, 0.028, 10, 24), clothMat, [0, 0.22, 0.01], [Math.PI / 2, 0, 0]);
  const explorerVisor = new THREE.Group();
  addMesh(explorerVisor, makeRoundedBoxGeometry(0.185, 0.042, 0.026, 0.01, 3), visorMat, [0, 0.128, 0.134], [0, 0, 0], false);
  addMesh(explorerVisor, makeRoundedBoxGeometry(0.192, 0.007, 0.028, 0.003, 2), accentMat, [0, 0.146, 0.134], [0, 0, 0], false);
  headBone.add(explorerVisor);
  chestBone.add(outfitExplorer);

  // 5. Royal Cyber: holographic floating crown + sleek shoulder mantle
  const royalCrown = new THREE.Group();
  addMesh(royalCrown, new THREE.TorusGeometry(0.11, 0.009, 10, 28), goldMat, [0, 0.278, -0.01], [Math.PI / 2, 0, 0], false);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    addMesh(
      royalCrown,
      new THREE.OctahedronGeometry(0.016, 0),
      accentMat,
      [Math.sin(a) * 0.105, 0.305, Math.cos(a) * 0.105 - 0.01],
      [0, 0, 0],
      false
    );
  }
  headBone.add(royalCrown);
  for (const side of [-1, 1]) {
    addMesh(outfitRoyal, makeRoundedBoxGeometry(0.105, 0.032, 0.135, 0.014, 2), goldMat, [side * 0.19, 0.225, 0], [0, 0, -side * 0.18]);
  }
  chestBone.add(outfitRoyal);

  const outfits: Record<OutfitId, THREE.Group> = {
    classic: outfitClassic,
    hoodie: outfitHoodie,
    astronaut: outfitAstronaut,
    explorer: outfitExplorer,
    royal: outfitRoyal,
  };

  const applyAppearance = (appearance: RobotAppearance) => {
    primaryMat.color.set(appearance.primaryColor);
    accentMat.color.set(appearance.accentColor);
    accentMat.emissive.set(appearance.accentColor);
    accentMat.emissiveIntensity = appearance.outfit === 'classic' ? 0.06 : 0.45;
    clothMat.color.set(appearance.accentColor);
    eyeMat.color.set(appearance.eyeColor);
    eyeMat.emissive.set(appearance.eyeColor);

    const isTactical = appearance.outfit === 'classic';
    for (const grp of tacticalArmGroups) grp.visible = isTactical;
    for (const grp of cyberArmGroups) grp.visible = !isTactical;
    cyberTorsoTrim.visible = !isTactical;

    for (const [key, grp] of Object.entries(outfits)) {
      grp.visible = key === appearance.outfit;
    }
    explorerVisor.visible = appearance.outfit === 'explorer';
    royalCrown.visible = appearance.outfit === 'royal';
  };

  applyAppearance(initialAppearance);

  const applyPersona = (persona: CompanionPersona) => {
    if (persona === 'kid') {
      root.scale.set(0.92, 0.87, 0.92);
      headGroup.scale.set(1.09, 1.07, 1.09);
    } else {
      root.scale.set(1.0, 1.05, 1.0);
      headGroup.scale.set(0.96, 0.99, 0.96);
    }
  };
  applyPersona('kid');

  let smoothLip = 0;
  let smoothEyeScaleY = 1;
  let smoothBrowTilt = 0;
  let smoothCheekOpacity = 0.14;
  let smoothSmile = 0.18;

  const updateFaceExpression = (
    emotion: EmotionState,
    lipOpen: number,
    blinkFactor: number,
    lookX: number,
    lookY: number,
    dt: number
  ) => {
    const k = 1 - Math.exp(-16 * Math.min(dt, 0.1));
    smoothLip += (lipOpen - smoothLip) * k;

    let targetEyeScaleY = 1.0;
    let targetBrowTilt = -0.05;
    let targetCheek = 0.14;
    let targetSmile = 0.22;
    let eyeGlow = 0.45;

    switch (emotion) {
      case 'happy':
      case 'laughing':
        targetEyeScaleY = emotion === 'laughing' ? 0.68 : 0.94;
        targetBrowTilt = 0.2;
        targetCheek = 0.36;
        targetSmile = 0.85;
        eyeGlow = 0.62;
        break;
      case 'surprised':
        targetEyeScaleY = 1.18;
        targetBrowTilt = 0.32;
        targetCheek = 0.24;
        targetSmile = -0.15;
        eyeGlow = 0.75;
        break;
      case 'sad':
      case 'error':
        targetEyeScaleY = 0.82;
        targetBrowTilt = -0.32;
        targetCheek = 0.08;
        targetSmile = -0.65;
        eyeGlow = 0.32;
        break;
      case 'thinking':
      case 'searching':
        targetEyeScaleY = 0.9;
        targetBrowTilt = -0.16;
        targetCheek = 0.12;
        targetSmile = 0.05;
        eyeGlow = 0.58;
        break;
      case 'sleeping':
        targetEyeScaleY = 0.06;
        targetBrowTilt = -0.06;
        targetCheek = 0.18;
        targetSmile = 0.12;
        eyeGlow = 0.15;
        break;
      case 'listening':
        targetEyeScaleY = 1.06;
        targetBrowTilt = 0.14;
        targetCheek = 0.2;
        targetSmile = 0.35;
        eyeGlow = 0.6;
        break;
      default:
        targetEyeScaleY = 1.0;
        targetBrowTilt = -0.04;
        targetCheek = 0.14;
        targetSmile = 0.28;
        eyeGlow = 0.48;
    }

    smoothEyeScaleY += (targetEyeScaleY - smoothEyeScaleY) * k;
    smoothBrowTilt += (targetBrowTilt - smoothBrowTilt) * k;
    smoothCheekOpacity += (targetCheek - smoothCheekOpacity) * k;
    smoothSmile += (targetSmile - smoothSmile) * k;

    const finalEyeY = Math.max(0.06, smoothEyeScaleY * (1 - blinkFactor * 0.92));
    leftEye.group.scale.y = finalEyeY;
    rightEye.group.scale.y = finalEyeY;

    leftEye.eyelid.scale.y =
      emotion === 'sleeping' ? 1.05 : Math.max(0.04, blinkFactor);
    rightEye.eyelid.scale.y =
      emotion === 'sleeping' ? 1.05 : Math.max(0.04, blinkFactor);

    const gazeX = THREE.MathUtils.clamp(lookX * 0.008, -0.01, 0.01);
    const gazeY = THREE.MathUtils.clamp(lookY * 0.0065, -0.008, 0.008);
    leftEye.iris.position.x = gazeX;
    leftEye.iris.position.y = -0.001 + gazeY;
    rightEye.iris.position.x = gazeX;
    rightEye.iris.position.y = -0.001 + gazeY;
    leftEye.pupil.position.x = gazeX * 1.15;
    leftEye.pupil.position.y = -0.001 + gazeY * 1.15;
    rightEye.pupil.position.x = leftEye.pupil.position.x;
    rightEye.pupil.position.y = leftEye.pupil.position.y;

    leftEye.brow.rotation.z = smoothBrowTilt;
    rightEye.brow.rotation.z = -smoothBrowTilt;
    leftEye.brow.position.y =
      0.168 + (emotion === 'surprised' ? 0.012 : emotion === 'thinking' ? 0.004 : 0);
    rightEye.brow.position.y =
      0.168 + (emotion === 'surprised' ? 0.012 : emotion === 'searching' ? -0.004 : 0);

    eyeMat.emissiveIntensity = eyeGlow + smoothLip * 0.16;
    cheekMat.opacity = smoothCheekOpacity;
    coreHeart.scale.set(1 + smoothLip * 0.18, 1.25 + smoothLip * 0.18, 0.42);

    const isSurprised = emotion === 'surprised';
    const openAmount =
      emotion === 'sleeping'
        ? 0.05
        : isSurprised
          ? Math.max(0.55, smoothLip)
          : smoothLip;

    mouthCavity.scale.y = 0.14 + openAmount * 0.88;
    mouthCavity.scale.x = isSurprised ? 0.65 : 1.05 + smoothSmile * 0.25;
    teethStrip.visible = openAmount > 0.22 && !isSurprised;
    upperLip.position.y = 0.003 + openAmount * 0.004 + smoothSmile * 0.0015;
    upperLip.rotation.z = smoothSmile * 0.04;
    lowerLip.position.y = -0.003 - openAmount * 0.014 + smoothSmile * 0.002;
    lowerLip.scale.x = isSurprised ? 0.65 : 0.92 + smoothSmile * 0.14;
  };

  const dispose = () => {
    for (const d of disposables) {
      d.dispose();
    }
  };

  return {
    root,
    skeleton,
    bones,
    materials: {
      primary: primaryMat,
      accent: accentMat,
      joint: jointMat,
      skin: skinMat,
      hair: hairMat,
      hairHighlight: hairHighlightMat,
      visor: visorMat,
      eye: eyeMat,
      mouth: mouthMat,
      cheek: cheekMat,
      cloth: clothMat,
      gold: goldMat,
    },
    face: {
      leftEyeGroup: leftEye.group,
      rightEyeGroup: rightEye.group,
      leftIris: leftEye.iris,
      rightIris: rightEye.iris,
      leftPupil: leftEye.pupil,
      rightPupil: rightEye.pupil,
      leftEyelid: leftEye.eyelid,
      rightEyelid: rightEye.eyelid,
      leftBrow: leftEye.brow,
      rightBrow: rightEye.brow,
      mouthGroup,
      mouthCavity,
      upperLip,
      lowerLip,
      teethStrip,
      cheekLeft,
      cheekRight,
      coreHeart,
      antennaOrb,
    },
    outfits,
    applyAppearance,
    applyPersona,
    updateFaceExpression,
    dispose,
  };
}

export const createBabyRobotRig = createAnimeBoyRig;

export async function exportRobotGLB(
  root: THREE.Object3D,
  clips: THREE.AnimationClip[]
): Promise<Blob> {
  const exporter = new GLTFExporter();
  return new Promise((resolve, reject) => {
    exporter.parse(
      root,
      (result) => {
        if (result instanceof ArrayBuffer) {
          resolve(new Blob([result], { type: 'model/gltf-binary' }));
        } else {
          const json = JSON.stringify(result);
          resolve(new Blob([json], { type: 'model/gltf+json' }));
        }
      },
      (error) => reject(error),
      { binary: true, animations: clips }
    );
  });
}
