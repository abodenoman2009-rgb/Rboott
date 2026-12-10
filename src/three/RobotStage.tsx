import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import type {
  AnimationState,
  CompanionPersona,
  EmotionState,
  NetworkTier,
  RobotAppearance,
  RobotStateMode,
} from '../shared/types';
import { computeAudioEnergy, computeCadenceLipSync, dampValue } from '../shared/lipSync';
import { createAnimeBoyRig, exportRobotGLB, type RobotRig } from './robotRig';
import { createRobotAnimationClips } from './robotAnimations';

interface RobotStageProps {
  animation: AnimationState;
  emotion: EmotionState;
  robotMode: RobotStateMode;
  appearance: RobotAppearance;
  persona?: CompanionPersona;
  ecoMode: boolean;
  networkTier?: NetworkTier;
  moveTarget: { x: number; z: number } | null;
  analyserNode: AnalyserNode | null;
  isSpeaking: boolean;
  onExportReady?: (exportFn: () => Promise<void>) => void;
}

const _tempVec = new THREE.Vector3();
const _tempMatrix = new THREE.Matrix4();
const _tempQuat = new THREE.Quaternion();
const _tempScale = new THREE.Vector3(1, 1, 1);

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 128, 10, 128, 128, 124);
  grad.addColorStop(0, 'rgba(20, 17, 13, 0.62)');
  grad.addColorStop(0.55, 'rgba(20, 17, 13, 0.28)');
  grad.addColorStop(1, 'rgba(20, 17, 13, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createAirfieldTarmacTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#7e7b72';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle concrete gravel & weathered dust grain
  for (let i = 0; i < 1600; i++) {
    const x = (i * 197) % 512;
    const y = (i * 313) % 512;
    const shade = 112 + ((i * 29) % 28);
    ctx.fillStyle = `rgba(${shade}, ${shade - 4}, ${shade - 10}, 0.28)`;
    ctx.fillRect(x, y, 2 + (i % 3), 2 + (i % 2));
  }

  // Concrete apron expansion joints
  ctx.strokeStyle = 'rgba(46, 44, 38, 0.34)';
  ctx.lineWidth = 2;
  const step = 128;
  for (let i = 0; i <= 512; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(512, i);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(9, 9);
  return tex;
}

function createGoldenSkyTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0.0, '#5a7896');
  grad.addColorStop(0.28, '#7f98ae');
  grad.addColorStop(0.45, '#c7bfb0');
  grad.addColorStop(0.51, '#e6d3b1');
  grad.addColorStop(1.0, '#9e9788');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  // Warm golden-hour sun glow near right horizon
  const sunGrad = ctx.createRadialGradient(375, 224, 14, 375, 224, 175);
  sunGrad.addColorStop(0, 'rgba(255, 244, 214, 0.8)');
  sunGrad.addColorStop(0.45, 'rgba(245, 219, 172, 0.32)');
  sunGrad.addColorStop(1, 'rgba(245, 219, 172, 0)');
  ctx.fillStyle = sunGrad;
  ctx.fillRect(0, 0, 512, 512);

  // Soft sunlit clouds across the blue-slate sky
  ctx.fillStyle = 'rgba(255, 248, 234, 0.42)';
  const clouds = [
    [95, 165, 92, 24],
    [155, 152, 68, 20],
    [295, 176, 108, 26],
    [360, 162, 76, 20],
    [445, 188, 84, 18],
    [60, 204, 72, 16],
  ];
  for (const [cx, cy, rx, ry] of clouds) {
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export const RobotStage: React.FC<RobotStageProps> = ({
  animation,
  emotion,
  robotMode,
  appearance,
  persona = 'kid',
  ecoMode,
  networkTier = 'fast',
  moveTarget,
  analyserNode,
  isSpeaking,
  onExportReady,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);

  // Store latest props in refs so the mounted WebGL loop never tears down on UI updates
  const propsRef = useRef({
    animation,
    emotion,
    robotMode,
    appearance,
    persona,
    ecoMode,
    networkTier,
    moveTarget,
    analyserNode,
    isSpeaking,
  });
  propsRef.current = {
    animation,
    emotion,
    robotMode,
    appearance,
    persona,
    ecoMode,
    networkTier,
    moveTarget,
    analyserNode,
    isSpeaking,
  };

  const rigRef = useRef<RobotRig | null>(null);
  const mixerRef = useRef<THREE.AnimationMixer | null>(null);
  const actionsRef = useRef<Record<AnimationState, THREE.AnimationAction> | null>(null);
  const activeAnimRef = useRef<AnimationState>('idle');
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const particlesRef = useRef<THREE.InstancedMesh | null>(null);

  // Sync appearance live without rebuilding scene
  useEffect(() => {
    if (rigRef.current) {
      rigRef.current.applyAppearance(appearance);
    }
  }, [appearance]);

  // Sync companion persona (kid / man) live without rebuilding scene
  useEffect(() => {
    if (rigRef.current) {
      rigRef.current.applyPersona(persona);
    }
  }, [persona]);

  // Sync pixel ratio & particles when Eco Mode or Network Tier toggles
  useEffect(() => {
    const renderer = rendererRef.current;
    if (renderer) {
      const isSw = detectSoftwareWebGL();
      const dpr = window.devicePixelRatio || 1;
      const targetRatio =
        isSw || ecoMode || networkTier === 'slow'
          ? 1
          : networkTier === 'medium'
            ? Math.min(dpr, 1.5)
            : Math.min(dpr, 2);
      renderer.setPixelRatio(targetRatio);
    }
    if (particlesRef.current) {
      particlesRef.current.visible = !ecoMode && networkTier !== 'slow';
    }
  }, [ecoMode, networkTier]);

  // Smooth crossfade whenever animation state changes
  useEffect(() => {
    const actions = actionsRef.current;
    if (!actions) return;
    const prevName = activeAnimRef.current;
    if (prevName === animation) return;

    const prevAction = actions[prevName];
    const nextAction = actions[animation];
    if (nextAction && prevAction && nextAction !== prevAction) {
      nextAction.reset();
      nextAction.setEffectiveTimeScale(1);
      nextAction.setEffectiveWeight(1);
      nextAction.play();
      prevAction.crossFadeTo(nextAction, 0.35, true);
      activeAnimRef.current = animation;
    }
  }, [animation]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError('WebGL unavailable on this browser.');
      return;
    }
    rendererRef.current = renderer;

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    renderer.setSize(width, height);
    const dpr = window.devicePixelRatio || 1;
    renderer.setPixelRatio(
      isSoftwareGl || propsRef.current.ecoMode || propsRef.current.networkTier === 'slow'
        ? 1
        : propsRef.current.networkTier === 'medium'
          ? Math.min(dpr, 1.5)
          : Math.min(dpr, 2)
    );
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError('3D viewport context paused. Restoring...');
    };
    const handleContextRestored = () => {
      setWebglError(null);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#c7beab');
    scene.fog = new THREE.Fog('#c7beab', 18, 46);

    const envDisposables: { dispose: () => void }[] = [];
    const trackEnv = <T extends { dispose: () => void }>(item: T): T => {
      envDisposables.push(item);
      return item;
    };

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTexture;
    pmremGenerator.dispose();

    const aspect = width / height;
    const isPortrait = aspect < 0.85;
    const camera = new THREE.PerspectiveCamera(35, aspect, 0.1, 80);
    camera.position.set(0, isPortrait ? 1.08 : 1.14, isPortrait ? 3.72 : 3.28);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, isPortrait ? 0.80 : 0.86, 0);
    controls.enablePan = false;
    controls.minDistance = 1.9;
    controls.maxDistance = 5.6;
    controls.minPolarAngle = 0.4;
    controls.maxPolarAngle = Math.PI / 2 - 0.05;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.update();

    // Warm Golden-Hour Outdoor Lighting Rig
    const hemiLight = new THREE.HemisphereLight('#dce7f2', '#706856', 1.25);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#ffedd0', 2.3);
    keyLight.position.set(4.5, 5.8, 3.8);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 0.5;
      keyLight.shadow.camera.far = 22;
      const d = 4.6;
      keyLight.shadow.camera.left = -d;
      keyLight.shadow.camera.right = d;
      keyLight.shadow.camera.top = d;
      keyLight.shadow.camera.bottom = -d;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#bfd6ed', 0.9);
    rimLight.position.set(-3.8, 3.2, -2.5);
    scene.add(rimLight);

    const groundBounceLight = new THREE.DirectionalLight('#c4b496', 0.52);
    groundBounceLight.position.set(0, -1.5, 3.0);
    scene.add(groundBounceLight);

    let studioSoftbox: THREE.RectAreaLight | null = null;
    if (!isSoftwareGl) {
      RectAreaLightUniformsLib.init();
      studioSoftbox = new THREE.RectAreaLight('#fff3df', 1.6, 3.2, 2.2);
      studioSoftbox.position.set(-2.2, 2.3, 2.8);
      studioSoftbox.lookAt(0, 1.15, 0);
      scene.add(studioSoftbox);
    }

    // Golden-Hour Sky Dome
    const skyTex = trackEnv(createGoldenSkyTexture());
    const skyGeo = trackEnv(new THREE.SphereGeometry(42, 32, 20));
    const skyMat = trackEnv(
      new THREE.MeshBasicMaterial({
        map: skyTex,
        side: THREE.BackSide,
        fog: false,
      })
    );
    const skyDome = new THREE.Mesh(skyGeo, skyMat);
    scene.add(skyDome);

    // Concrete Airfield Tarmac Ground
    const floorTex = trackEnv(createAirfieldTarmacTexture());
    floorTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const floorGeo = trackEnv(new THREE.CircleGeometry(32, 64));
    const floorMat = trackEnv(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        map: floorTex,
        roughness: 0.9,
        metalness: 0.04,
      })
    );
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = 0;
    floorMesh.receiveShadow = !isSoftwareGl;
    scene.add(floorMesh);

    // Shared Environment Materials
    const mountainMat = trackEnv(
      new THREE.MeshStandardMaterial({
        color: '#7a838a',
        roughness: 0.95,
        metalness: 0.0,
      })
    );
    const crateMat = trackEnv(
      new THREE.MeshStandardMaterial({
        color: '#484d38',
        roughness: 0.85,
        metalness: 0.08,
      })
    );
    const crateTrimMat = trackEnv(
      new THREE.MeshStandardMaterial({
        color: '#343828',
        roughness: 0.72,
        metalness: 0.2,
      })
    );
    const sandbagMat = trackEnv(
      new THREE.MeshStandardMaterial({
        color: '#8f8266',
        roughness: 0.94,
        metalness: 0.0,
      })
    );
    const hangarMat = trackEnv(
      new THREE.MeshStandardMaterial({
        color: '#8e8a7f',
        roughness: 0.72,
        metalness: 0.28,
      })
    );
    const hangarInteriorMat = trackEnv(
      new THREE.MeshStandardMaterial({
        color: '#2b2c29',
        roughness: 0.9,
        metalness: 0.05,
      })
    );
    const tireMat = trackEnv(
      new THREE.MeshStandardMaterial({
        color: '#1e201d',
        roughness: 0.88,
        metalness: 0.05,
      })
    );

    const addEnvMesh = (
      parent: THREE.Object3D,
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      pos: [number, number, number],
      rot: [number, number, number] = [0, 0, 0]
    ) => {
      trackEnv(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(...pos);
      m.rotation.set(...rot);
      m.castShadow = !isSoftwareGl;
      m.receiveShadow = !isSoftwareGl;
      parent.add(m);
      return m;
    };

    // Distant Misty Mountain Ridges (z = -18 .. -21)
    const mountainsGroup = new THREE.Group();
    const mountainSpecs: Array<[number, number, number, number]> = [
      [-12, -19.5, 6.5, 4.4],
      [-6.5, -18.5, 5.2, 3.6],
      [-1.2, -20.5, 7.0, 4.1],
      [4.5, -19.2, 5.8, 3.4],
      [10.8, -18.8, 6.8, 4.2],
    ];
    for (const [mx, mz, mr, mh] of mountainSpecs) {
      addEnvMesh(
        mountainsGroup,
        new THREE.ConeGeometry(mr, mh, 6),
        mountainMat,
        [mx, mh / 2 - 0.15, mz],
        [0, mx * 0.2, 0]
      );
    }
    scene.add(mountainsGroup);

    // Curved Corrugated Quonset Hangar (Right Background)
    const hangarGroup = new THREE.Group();
    hangarGroup.position.set(4.8, 0, -12.0);
    hangarGroup.rotation.y = -0.26;
    addEnvMesh(
      hangarGroup,
      new THREE.CylinderGeometry(2.35, 2.35, 4.4, 20, 1, false, 0, Math.PI),
      hangarMat,
      [0, 0, 0],
      [-Math.PI / 2, 0, 0]
    );
    addEnvMesh(
      hangarGroup,
      new THREE.CylinderGeometry(1.98, 1.98, 0.25, 18, 1, false, 0, Math.PI),
      hangarInteriorMat,
      [0, 0, 2.12],
      [-Math.PI / 2, 0, 0]
    );
    scene.add(hangarGroup);

    // Tactical Off-Road Military Jeep (Left Midground)
    const jeepGroup = new THREE.Group();
    jeepGroup.position.set(-3.1, 0, -6.2);
    jeepGroup.rotation.y = 0.58;
    addEnvMesh(jeepGroup, new THREE.BoxGeometry(1.45, 0.55, 2.65), crateMat, [0, 0.62, 0]);
    addEnvMesh(jeepGroup, new THREE.BoxGeometry(1.38, 0.58, 1.25), crateMat, [0, 1.18, -0.2]);
    addEnvMesh(jeepGroup, new THREE.BoxGeometry(1.26, 0.42, 0.08), hangarInteriorMat, [0, 1.18, 0.44]);
    addEnvMesh(jeepGroup, new THREE.BoxGeometry(1.36, 0.14, 0.22), crateTrimMat, [0, 0.38, 1.38]);
    for (const wx of [-0.74, 0.74]) {
      for (const wz of [-0.88, 0.88]) {
        addEnvMesh(
          jeepGroup,
          new THREE.CylinderGeometry(0.35, 0.35, 0.22, 14),
          tireMat,
          [wx, 0.35, wz],
          [0, 0, Math.PI / 2]
        );
      }
    }
    scene.add(jeepGroup);

    // Military Crates & Sandbag Stacks (Flanking Left & Right)
    const buildCrateStack = (x: number, z: number, rotY: number) => {
      const grp = new THREE.Group();
      grp.position.set(x, 0, z);
      grp.rotation.y = rotY;
      addEnvMesh(grp, new THREE.BoxGeometry(0.95, 0.48, 0.56), crateMat, [0, 0.24, 0]);
      addEnvMesh(grp, new THREE.BoxGeometry(0.98, 0.06, 0.59), crateTrimMat, [0, 0.46, 0]);
      addEnvMesh(grp, new THREE.BoxGeometry(0.86, 0.42, 0.5), crateMat, [0.05, 0.69, -0.02]);
      // Sandbags beside crate
      for (let i = 0; i < 3; i++) {
        addEnvMesh(
          grp,
          new THREE.CapsuleGeometry(0.11, 0.36, 6, 8),
          sandbagMat,
          [0.72, 0.11 + i * 0.18, 0.05],
          [0, 0.2 * i, Math.PI / 2]
        );
      }
      scene.add(grp);
    };
    buildCrateStack(-2.45, -3.5, 0.22);
    buildCrateStack(2.65, -3.3, -0.28);

    // Subtle Status Ring (Only visible during active voice/thinking/search/error modes)
    const ringGeo = trackEnv(new THREE.RingGeometry(0.56, 0.61, 48));
    const ringMat = trackEnv(
      new THREE.MeshBasicMaterial({
        color: '#1688f7',
        transparent: true,
        opacity: 0.0,
        side: THREE.DoubleSide,
      })
    );
    const stageRing = new THREE.Mesh(ringGeo, ringMat);
    stageRing.rotation.x = -Math.PI / 2;
    stageRing.position.y = 0.014;
    scene.add(stageRing);

    // Warm sunlit airborne dust motes (InstancedMesh, hidden in Eco Mode)
    const particleCount = 24;
    const moteGeo = trackEnv(new THREE.OctahedronGeometry(0.014, 0));
    const moteMat = trackEnv(
      new THREE.MeshBasicMaterial({
        color: '#fff1d0',
        transparent: true,
        opacity: 0.35,
      })
    );
    const motes = new THREE.InstancedMesh(moteGeo, moteMat, particleCount);
    motes.frustumCulled = false;
    motes.visible = !propsRef.current.ecoMode && propsRef.current.networkTier !== 'slow';
    const moteSeeds = Array.from({ length: particleCount }, (_, i) => ({
      angle: (i / particleCount) * Math.PI * 2,
      radius: 1.3 + (i % 5) * 0.45,
      baseY: 0.45 + (i % 7) * 0.3,
      speed: 0.2 + (i % 4) * 0.08,
    }));
    scene.add(motes);
    particlesRef.current = motes;

    // Build Articulated 3D Boy Rig & Soft Contact Shadow
    const rig = createAnimeBoyRig(propsRef.current.appearance);
    rig.applyPersona(propsRef.current.persona);
    rigRef.current = rig;
    scene.add(rig.root);

    const shadowTex = trackEnv(createContactShadowTexture());
    const contactShadowGeo = trackEnv(new THREE.CircleGeometry(0.42, 32));
    const contactShadowMat = trackEnv(
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.56,
        depthWrite: false,
      })
    );
    const contactShadow = new THREE.Mesh(contactShadowGeo, contactShadowMat);
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.y = 0.01;
    scene.add(contactShadow);

    // Animation Mixer & 17 Skeletal Clips (optimized for mobile CPU)
    const clips = createRobotAnimationClips();
    const mixer = new THREE.AnimationMixer(rig.root);
    mixerRef.current = mixer;
    const actions = {} as Record<AnimationState, THREE.AnimationAction>;
    for (const [key, clip] of Object.entries(clips) as [AnimationState, THREE.AnimationClip][]) {
      clip.optimize();
      const action = mixer.clipAction(clip);
      action.loop = THREE.LoopRepeat;
      actions[key] = action;
    }
    actionsRef.current = actions;
    const initialAnim = propsRef.current.animation;
    activeAnimRef.current = initialAnim;
    actions[initialAnim].play();

    if (onExportReady) {
      onExportReady(async () => {
        const blob = await exportRobotGLB(rig.root, Object.values(clips));
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'ai-anime-companion.glb';
        a.click();
        URL.revokeObjectURL(url);
      });
    }

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // ResizeObserver for clean container resizing
    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);
    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    // Scratch buffers outside render loop (Zero GC)
    const freqData = new Uint8Array(64);
    let lastTime = performance.now();
    let elapsedTotal = 0;
    let blinkTimer = 2.4;
    let blinkAmount = 0;
    let pointerX = 0;
    let pointerY = 0;
    let frameId = 0;
    let disposed = false;

    const handlePointerMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerY = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
    };
    window.addEventListener('pointermove', handlePointerMove, { passive: true });

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 80);
      }
    };

    let isTabHidden = typeof document !== 'undefined' && document.hidden;

    const tick = () => {
      if (disposed || isTabHidden) return;
      const now = performance.now();
      const rawDt = (now - lastTime) / 1000;
      lastTime = now;
      const dt = Math.min(Math.max(rawDt, 0.001), 0.08);
      elapsedTotal += dt;

      const {
        animation: currAnim,
        emotion: currEmotion,
        robotMode: currMode,
        ecoMode: currEco,
        networkTier: currTier,
        moveTarget: currTarget,
        analyserNode: currAnalyser,
        isSpeaking: currSpeaking,
      } = propsRef.current;

      // Update skeletal animations
      mixer.update(dt);

      // Update stage movement for walking / running / come-here commands
      const targetX = currTarget ? currTarget.x : 0;
      const targetZ = currTarget ? currTarget.z : 0;
      const moveLambda = currAnim === 'running' ? 3.5 : 2.2;
      const prevX = rig.root.position.x;
      const prevZ = rig.root.position.z;
      rig.root.position.x = dampValue(prevX, targetX, moveLambda, dt);
      rig.root.position.z = dampValue(prevZ, targetZ, moveLambda, dt);

      const dx = targetX - prevX;
      const dz = targetZ - prevZ;
      const dist = Math.hypot(dx, dz);
      const targetYaw = dist > 0.06 ? Math.atan2(dx, dz) : 0;
      // Shortest angular interpolation
      let yawDiff = targetYaw - rig.root.rotation.y;
      while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
      while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
      rig.root.rotation.y += yawDiff * (1 - Math.exp(-6 * dt));

      contactShadow.position.x = rig.root.position.x;
      contactShadow.position.z = rig.root.position.z;

      // Real-time audio Lip Sync
      let lipOpen = 0;
      if (currSpeaking) {
        if (currAnalyser) {
          currAnalyser.getByteFrequencyData(freqData);
          const audioEnergy = computeAudioEnergy(freqData);
          lipOpen = Math.max(audioEnergy, computeCadenceLipSync(elapsedTotal, true) * 0.4);
        } else {
          lipOpen = computeCadenceLipSync(elapsedTotal, true);
        }
      }

      // Natural blinking
      blinkTimer -= dt;
      if (blinkTimer <= 0) {
        blinkAmount = 1;
        blinkTimer = 2.6 + (elapsedTotal % 2.1);
      } else {
        blinkAmount = Math.max(0, blinkAmount - dt * 6.5);
      }

      rig.updateFaceExpression(
        currEmotion,
        lipOpen,
        blinkAmount,
        pointerX,
        pointerY,
        dt
      );

      stageRing.position.x = rig.root.position.x;
      stageRing.position.z = rig.root.position.z;

      // Subtle ground ring feedback only during active states (hidden when idle so scene matches outdoor photo)
      if (currMode === 'listening') {
        ringMat.color.set('#10b981');
        ringMat.opacity = 0.5 + Math.sin(elapsedTotal * 5) * 0.16;
      } else if (currMode === 'thinking') {
        ringMat.color.set('#1688f7');
        ringMat.opacity = 0.45 + Math.sin(elapsedTotal * 6) * 0.16;
      } else if (currMode === 'searching') {
        ringMat.color.set('#f59e0b');
        ringMat.opacity = 0.55 + Math.sin(elapsedTotal * 8) * 0.18;
      } else if (currMode === 'error') {
        ringMat.color.set('#f43f5e');
        ringMat.opacity = 0.58 + Math.sin(elapsedTotal * 6) * 0.14;
      } else if (currMode === 'offline') {
        ringMat.color.set('#94a3b8');
        ringMat.opacity = 0.3 + Math.sin(elapsedTotal * 2.4) * 0.08;
      } else if (currMode === 'talking') {
        ringMat.color.set('#1688f7');
        ringMat.opacity = 0.38 + lipOpen * 0.3;
      } else {
        ringMat.opacity = 0.0;
      }

      // Animate floating ambient motes when not in Eco Mode or Slow Network
      if (!currEco && currTier !== 'slow') {
        for (let i = 0; i < particleCount; i++) {
          const s = moteSeeds[i];
          const angle = s.angle + elapsedTotal * s.speed * 0.35;
          _tempVec.set(
            Math.cos(angle) * s.radius,
            s.baseY + Math.sin(elapsedTotal * 1.4 + i) * 0.16,
            Math.sin(angle) * s.radius
          );
          _tempMatrix.compose(_tempVec, _tempQuat, _tempScale);
          motes.setMatrixAt(i, _tempMatrix);
        }
        motes.instanceMatrix.needsUpdate = true;
      }

      controls.update();
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else if (currEco || currTier === 'slow') {
        frameId = window.setTimeout(() => {
          if (!disposed && !isTabHidden) requestAnimationFrame(tick);
        }, 33);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        isTabHidden = true;
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
      } else {
        isTabHidden = false;
        lastTime = performance.now();
        tick();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    if (!isTabHidden) {
      tick();
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('pointermove', handlePointerMove);
      resizeObserver.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

      rig.dispose();
      for (const item of envDisposables) {
        item.dispose();
      }
      envTexture.dispose();

      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      rendererRef.current = null;
    };
  }, [onExportReady]);

  return (
    <div className="relative w-full h-full overflow-hidden">
      <div
        ref={mountRef}
        data-testid="robot-3d-canvas-mount"
        className="w-full h-full"
      />
      {webglError && (
        <div
          className="absolute inset-0 flex items-end justify-center overflow-hidden"
          style={{
            background:
              'linear-gradient(#6f9bc4 0%, #c9d3d6 32%, #d9c9a6 40%, #6b7a52 41%, #4b5640 52%, #7a7568 53%, #5f5b52 100%)',
          }}
        >
          <div
            className={`mb-[190px] w-[min(74%,300px)] drop-shadow-[0_10px_18px_rgba(0,0,0,0.35)] ${
              robotMode === 'listening' || isSpeaking ? 'svg-char-listening' : ''
            }`}
          >
            {persona === 'kid' ? (
              <svg viewBox="0 0 200 300" role="img" aria-label="رفيق بهيئة طفل" className="w-full h-auto block">
                <path d="M36 300V246Q36 208 78 202H122Q164 208 164 246V300Z" fill="#2f9e8f" />
                <rect x="88" y="168" width="24" height="40" rx="10" fill="#e9b78f" />
                <path d="M78 202Q100 224 122 202" fill="#e9b78f" />
                <path d="M78 202Q100 230 122 202" fill="none" stroke="#23786d" strokeWidth="5" strokeLinecap="round" />
                <circle cx="47" cy="126" r="10" fill="#efc29b" />
                <circle cx="153" cy="126" r="10" fill="#efc29b" />
                <ellipse cx="100" cy="120" rx="53" ry="56" fill="#f4c9a5" />
                <path d="M46 112Q44 58 100 54Q156 58 154 112Q146 88 124 86Q114 98 92 90Q66 88 46 112Z" fill="#7a4a26" />
                <path d="M72 66Q64 50 82 52M118 58Q126 44 138 54" stroke="#7a4a26" strokeWidth="7" strokeLinecap="round" fill="none" />
                <circle cx="79" cy="126" r="7.5" fill="#2a2118" />
                <circle cx="121" cy="126" r="7.5" fill="#2a2118" />
                <circle cx="81.5" cy="123.5" r="2.6" fill="#fff" />
                <circle cx="123.5" cy="123.5" r="2.6" fill="#fff" />
                <path d="M68 108Q79 102 90 108M110 108Q121 102 132 108" stroke="#7a4a26" strokeWidth="3.5" strokeLinecap="round" fill="none" />
                <circle cx="66" cy="143" r="8" fill="#f29b8b" opacity=".55" />
                <circle cx="134" cy="143" r="8" fill="#f29b8b" opacity=".55" />
                <path className="svg-mouth" d="M88 147Q100 162 112 147Z" fill="#a8483f" stroke="#a8483f" strokeWidth="3" strokeLinejoin="round" />
              </svg>
            ) : (
              <svg viewBox="0 0 200 300" role="img" aria-label="رفيق بهيئة شاب" className="w-full h-auto block">
                <path d="M14 300V250Q14 210 64 202H136Q186 210 186 250V300Z" fill="#3b5b92" />
                <path d="M80 202L100 236L120 202Z" fill="#f2f2f2" />
                <rect x="86" y="158" width="28" height="48" rx="11" fill="#d9a67c" />
                <circle cx="54" cy="118" r="9" fill="#dfae85" />
                <circle cx="146" cy="118" r="9" fill="#dfae85" />
                <path d="M54 104Q54 62 100 62Q146 62 146 104V128Q146 174 100 180Q54 174 54 128Z" fill="#e6b48a" />
                <path d="M50 112Q40 50 100 46Q160 50 150 112Q146 86 126 80Q96 70 70 84Q54 92 50 112Z" fill="#2b1d16" />
                <path d="M70 76Q96 58 132 70" stroke="#3d2a20" strokeWidth="5" strokeLinecap="round" fill="none" />
                <ellipse cx="80" cy="121" rx="6" ry="6.5" fill="#231a14" />
                <ellipse cx="120" cy="121" rx="6" ry="6.5" fill="#231a14" />
                <circle cx="82" cy="118.8" r="2.2" fill="#fff" />
                <circle cx="122" cy="118.8" r="2.2" fill="#fff" />
                <path d="M66 106Q80 98 93 105M107 105Q120 98 134 106" stroke="#2b1d16" strokeWidth="5" strokeLinecap="round" fill="none" />
                <path d="M100 124V143Q96 148 102 148" stroke="#c98f66" strokeWidth="3" strokeLinecap="round" fill="none" />
                <path d="M70 150Q100 150 130 150Q128 178 100 178Q72 178 70 150Z" fill="#2b1d16" opacity=".18" />
                <path className="svg-mouth" d="M86 152Q100 167 114 152Z" fill="#a8483f" stroke="#a8483f" strokeWidth="3" strokeLinejoin="round" />
              </svg>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
