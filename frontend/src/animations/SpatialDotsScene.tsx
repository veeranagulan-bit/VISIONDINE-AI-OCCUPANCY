import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshSurfaceSampler } from "three/examples/jsm/math/MeshSurfaceSampler.js";
import { api } from "../services/api";
import type { TableLiveState } from "../types/visiondine";

const GLB_URL =
  "https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/hf_20261115_071021_742152ba-5554-4270-9dc5-286bcff36a1a.glb";

const TOTAL_DOTS = 66000;
const CANDIDATE_COUNT = TOTAL_DOTS * 5; // 330,000
const DUST_COUNT = 900;
const RING_DOT_COUNT = 96;
const RING_RADIUS_PX = 92;

interface SpatialDotsSceneProps {
  tables: TableLiveState[];
  ready: boolean;
  spatialFocusMode: boolean;
  onReady: () => void;
}

interface DotSample {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  part: number; // 0=bust, 2=leaf, 3=visor frame, 4=visor lens
}

interface BuiltCloud {
  positions: Float32Array;
  normals: Float32Array;
  shade: Float32Array;
  part: Float32Array;
  rand: Float32Array;
  minGlintX: number;
  maxGlintX: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function buildDotsFromMesh(mesh: THREE.Mesh): BuiltCloud {
  mesh.updateWorldMatrix(true, false);
  const geo = mesh.geometry.clone();
  geo.applyMatrix4(mesh.matrixWorld);
  if (!geo.attributes.normal) {
    geo.computeVertexNormals();
  }

  const samplerMesh = new THREE.Mesh(geo);
  const sampler = new MeshSurfaceSampler(samplerMesh).build();

  const tmpPos = new THREE.Vector3();
  const tmpNorm = new THREE.Vector3();

  // 1. Sample 330,000 candidates
  const candPos = new Float32Array(CANDIDATE_COUNT * 3);
  const candNorm = new Float32Array(CANDIDATE_COUNT * 3);
  const leafCandidates: DotSample[] = [];
  const bustPoolIndices: number[] = [];

  for (let i = 0; i < CANDIDATE_COUNT; i++) {
    sampler.sample(tmpPos, tmpNorm);
    tmpNorm.normalize();
    const i3 = i * 3;
    candPos[i3] = tmpPos.x;
    candPos[i3 + 1] = tmpPos.y;
    candPos[i3 + 2] = tmpPos.z;
    candNorm[i3] = tmpNorm.x;
    candNorm[i3 + 1] = tmpNorm.y;
    candNorm[i3 + 2] = tmpNorm.z;

    const dx = tmpPos.x - 0.02;
    const dz = tmpPos.z + 0.06;
    const isLeaf = tmpPos.x > 0.13 && tmpPos.y > 0.6 && dx * dx + dz * dz > 0.035;
    if (isLeaf) {
      leafCandidates.push({
        x: tmpPos.x,
        y: tmpPos.y,
        z: tmpPos.z,
        nx: tmpNorm.x,
        ny: tmpNorm.y,
        nz: tmpNorm.z,
        part: 2,
      });
    } else {
      bustPoolIndices.push(i);
    }
  }

  // Keep first 60% of leaf candidates
  const keptLeafCount = Math.floor(leafCandidates.length * 0.6);
  const leafDots = leafCandidates.slice(0, keptLeafCount);

  // 2. Build face height map for the wraparound visor
  const cellMap = new Map<string, number>();
  const keyFor = (cx: number, cy: number) => `${cx},${cy}`;
  for (let i = 0; i < CANDIDATE_COUNT; i++) {
    const i3 = i * 3;
    const nz = candNorm[i3 + 2];
    if (nz < 0.2) continue;
    const x = candPos[i3];
    const y = candPos[i3 + 1];
    if (x < -0.32 || x > 0.32 || y < 0.2 || y > 0.45) continue;
    const z = candPos[i3 + 2];
    const cx = Math.floor(x / 0.01);
    const cy = Math.floor(y / 0.01);
    const k = keyFor(cx, cy);
    const prev = cellMap.get(k);
    if (prev === undefined || z > prev) {
      cellMap.set(k, z);
    }
  }

  const faceHeight = (x: number, y: number): number => {
    const cx = Math.floor(x / 0.01);
    const cy = Math.floor(y / 0.01);
    let best = -Infinity;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const v = cellMap.get(keyFor(cx + ox, cy + oy));
        if (v !== undefined && v > best) best = v;
      }
    }
    return best;
  };

  const W = 0.215;
  const clearance = 0.028;
  const topEdge = (x: number) => 0.378 - 0.022 * Math.pow(x / W, 2);
  const lowerEdge = (x: number) =>
    0.282 +
    0.032 * Math.exp(-Math.pow(x / 0.034, 2)) +
    0.026 * Math.pow(x / W, 4);

  let frontBase = -Infinity;
  for (let x = -0.06; x <= 0.0601; x += 0.01) {
    for (let y = 0.3; y <= 0.3601; y += 0.01) {
      const h = faceHeight(x, y);
      if (h > frontBase) frontBase = h;
    }
  }
  const front = (frontBase > -Infinity ? frontBase : 0.36) + clearance;

  let wrap = Infinity;
  for (let x = -W; x <= W + 0.0001; x += 0.01) {
    if (Math.abs(x) < 0.05) continue;
    const lo = lowerEdge(x);
    const hi = topEdge(x);
    let need = -Infinity;
    for (let y = lo; y <= hi; y += 0.008) {
      const h = faceHeight(x, y);
      if (h > need) need = h;
    }
    if (need > -Infinity) {
      const candidateWrap = (front - need - 0.7 * clearance) / (x * x);
      if (candidateWrap < wrap) wrap = candidateWrap;
    }
  }
  if (!Number.isFinite(wrap) || wrap <= 0) {
    wrap = 2.4;
  }

  const visorZ = (x: number) => front - wrap * x * x;
  const visorNormal = (x: number): [number, number, number] => {
    const nx = 2 * wrap * x;
    const nz = 1;
    const len = Math.hypot(nx, nz) || 1;
    return [nx / len, 0, nz / len];
  };

  const visorDots: DotSample[] = [];
  const pushVisor = (x: number, y: number, z: number, nx: number, ny: number, nz: number, part: number) => {
    visorDots.push({ x, y, z, nx, ny, nz, part });
  };

  // 950 top bar
  for (let i = 0; i < 950; i++) {
    const x = (Math.random() * 2 - 1) * W;
    const offset = Math.pow(Math.random(), 2) * 0.016;
    const y = topEdge(x) - offset + (Math.random() - 0.5) * 0.002;
    const z = visorZ(x) + 0.004 + (Math.random() - 0.5) * 0.002;
    const [nx, ny, nz] = visorNormal(x);
    pushVisor(x, y, z, nx, ny, nz, 3);
  }
  // 380 lower edge
  for (let i = 0; i < 380; i++) {
    const x = (Math.random() * 2 - 1) * W;
    const y = lowerEdge(x) + (Math.random() - 0.5) * 0.003;
    const z = visorZ(x) + 0.002 + (Math.random() - 0.5) * 0.002;
    const [nx, ny, nz] = visorNormal(x);
    pushVisor(x, y, z, nx, ny, nz, 3);
  }
  // 70 at each end
  for (const side of [-1, 1]) {
    const x = side * W;
    const lo = lowerEdge(x);
    const hi = topEdge(x);
    const [nx, ny, nz] = visorNormal(x);
    for (let i = 0; i < 70; i++) {
      const y = lo + Math.random() * (hi - lo);
      const z = visorZ(x) + (Math.random() - 0.5) * 0.003;
      pushVisor(x + (Math.random() - 0.5) * 0.002, y, z, nx, ny, nz, 3);
    }
  }
  // 1,500 lens dots (part 4)
  for (let i = 0; i < 1500; i++) {
    const x = (Math.random() * 2 - 1) * W;
    const lo = lowerEdge(x);
    const hi = topEdge(x);
    const y = lo + Math.random() * (hi - lo);
    const z = visorZ(x) + (Math.random() - 0.5) * 0.002;
    const [nx, ny, nz] = visorNormal(x);
    pushVisor(x, y, z, nx, ny, nz, 4);
  }
  // 70 per side for arms
  for (const side of [-1, 1]) {
    const xStart = side * W;
    const zStart = visorZ(xStart);
    const yBase = topEdge(xStart) - 0.008;
    for (let i = 0; i < 70; i++) {
      const t = Math.random();
      const x = xStart + side * 0.03 * t + (Math.random() - 0.5) * 0.002;
      const y = yBase + (Math.random() - 0.5) * 0.004;
      const z = zStart - 0.15 * t + (Math.random() - 0.5) * 0.002;
      pushVisor(x, y, z, side, 0.15, 0.25, 3);
    }
  }

  // 3. Even-density voxel thinning for bust dots (cell size 0.022, headroom 1.8x)
  const bustNeeded = Math.max(0, TOTAL_DOTS - visorDots.length - leafDots.length);
  const voxelSize = 0.022;
  const voxelBuckets = new Map<string, number[]>();
  for (let k = 0; k < bustPoolIndices.length; k++) {
    const idx = bustPoolIndices[k];
    const i3 = idx * 3;
    const vx = Math.floor(candPos[i3] / voxelSize);
    const vy = Math.floor(candPos[i3 + 1] / voxelSize);
    const vz = Math.floor(candPos[i3 + 2] / voxelSize);
    const vk = `${vx},${vy},${vz}`;
    let arr = voxelBuckets.get(vk);
    if (!arr) {
      arr = [];
      voxelBuckets.set(vk, arr);
    }
    arr.push(idx);
  }

  const bucketCounts = Array.from(voxelBuckets.values()).map((a) => a.length);
  const targetPoolSize = Math.ceil(bustNeeded * 1.8);
  let loCap = 1;
  let hiCap = Math.max(1, ...bucketCounts);
  while (loCap < hiCap) {
    const mid = Math.floor((loCap + hiCap) / 2);
    let total = 0;
    for (let i = 0; i < bucketCounts.length; i++) {
      total += bucketCounts[i] < mid ? bucketCounts[i] : mid;
    }
    if (total >= targetPoolSize) hiCap = mid;
    else loCap = mid + 1;
  }
  const cap = loCap;

  const thinnedIndices: number[] = [];
  voxelBuckets.forEach((arr) => {
    const take = Math.min(cap, arr.length);
    for (let i = 0; i < take; i++) {
      thinnedIndices.push(arr[i]);
    }
  });

  // Fisher-Yates shuffle
  for (let i = thinnedIndices.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = thinnedIndices[i];
    thinnedIndices[i] = thinnedIndices[j];
    thinnedIndices[j] = tmp;
  }

  const finalSamples: DotSample[] = [];
  for (let i = 0; i < bustNeeded && i < thinnedIndices.length; i++) {
    const idx = thinnedIndices[i];
    const i3 = idx * 3;
    finalSamples.push({
      x: candPos[i3],
      y: candPos[i3 + 1],
      z: candPos[i3 + 2],
      nx: candNorm[i3],
      ny: candNorm[i3 + 1],
      nz: candNorm[i3 + 2],
      part: 0,
    });
  }
  for (const d of leafDots) {
    if (finalSamples.length < TOTAL_DOTS) finalSamples.push(d);
  }
  for (const d of visorDots) {
    if (finalSamples.length < TOTAL_DOTS) finalSamples.push(d);
  }

  // 4. Depth values (aShade: ridge, thin) using first half of candidates in hash grid cell size R = 0.03
  const R = 0.03;
  const halfCand = Math.floor(CANDIDATE_COUNT / 2);
  const hashGrid = new Map<string, number[]>();
  for (let i = 0; i < halfCand; i++) {
    const i3 = i * 3;
    const gx = Math.floor(candPos[i3] / R);
    const gy = Math.floor(candPos[i3 + 1] / R);
    const gz = Math.floor(candPos[i3 + 2] / R);
    const gk = `${gx},${gy},${gz}`;
    let list = hashGrid.get(gk);
    if (!list) {
      list = [];
      hashGrid.set(gk, list);
    }
    list.push(i);
  }

  const count = finalSamples.length;
  const rawRidge = new Float32Array(count);
  const absRidge: number[] = [];
  const neighborCounts = new Float32Array(count);
  const countsForMedian: number[] = [];
  const rSq = R * R;

  for (let i = 0; i < count; i++) {
    const s = finalSamples[i];
    const gx = Math.floor(s.x / R);
    const gy = Math.floor(s.y / R);
    const gz = Math.floor(s.z / R);

    let sumDx = 0;
    let sumDy = 0;
    let sumDz = 0;
    let nCnt = 0;

    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        for (let oz = -1; oz <= 1; oz++) {
          const cell = hashGrid.get(`${gx + ox},${gy + oy},${gz + oz}`);
          if (!cell) continue;
          for (let c = 0; c < cell.length; c++) {
            const ci3 = cell[c] * 3;
            const dx = candPos[ci3] - s.x;
            const dy = candPos[ci3 + 1] - s.y;
            const dz = candPos[ci3 + 2] - s.z;
            if (dx * dx + dy * dy + dz * dz <= rSq) {
              sumDx += dx;
              sumDy += dy;
              sumDz += dz;
              nCnt += 1;
            }
          }
        }
      }
    }

    neighborCounts[i] = nCnt;
    countsForMedian.push(nCnt);
    if (nCnt > 0) {
      const avgDot = (sumDx * s.nx + sumDy * s.ny + sumDz * s.nz) / nCnt;
      const ridgeVal = -avgDot / R;
      rawRidge[i] = ridgeVal;
      absRidge.push(Math.abs(ridgeVal));
    }
  }

  absRidge.sort((a, b) => a - b);
  const p90 = absRidge.length > 0 ? absRidge[Math.floor(absRidge.length * 0.9)] || 1 : 1;
  countsForMedian.sort((a, b) => a - b);
  const medianCount =
    countsForMedian.length > 0 ? countsForMedian[Math.floor(countsForMedian.length * 0.5)] || 1 : 1;

  // 5. Placement into world space (x*2.8, y*2.8 - 0.68, z*2.8)
  const positions = new Float32Array(TOTAL_DOTS * 3);
  const normals = new Float32Array(TOTAL_DOTS * 3);
  const shade = new Float32Array(TOTAL_DOTS * 2);
  const part = new Float32Array(TOTAL_DOTS);
  const rand = new Float32Array(TOTAL_DOTS);

  let minGlintX = 999;
  let maxGlintX = -999;

  for (let i = 0; i < TOTAL_DOTS; i++) {
    const s = finalSamples[i % count];
    const wx = s.x * 2.8;
    const wy = s.y * 2.8 - 0.68;
    const wz = s.z * 2.8;
    const i3 = i * 3;
    const i2 = i * 2;

    positions[i3] = wx;
    positions[i3 + 1] = wy;
    positions[i3 + 2] = wz;

    normals[i3] = s.nx;
    normals[i3 + 1] = s.ny;
    normals[i3 + 2] = s.nz;

    const rNorm = clamp(rawRidge[i % count] / p90, -1, 1);
    const tNorm = clamp(1 - neighborCounts[i % count] / (0.55 * medianCount), 0, 1);
    shade[i2] = rNorm;
    shade[i2 + 1] = tNorm;

    part[i] = s.part;
    rand[i] = Math.random();

    if (s.part >= 2) {
      if (wx < minGlintX) minGlintX = wx;
      if (wx > maxGlintX) maxGlintX = wx;
    }
  }

  if (minGlintX > maxGlintX) {
    minGlintX = -0.6;
    maxGlintX = 0.8;
  }

  geo.dispose();
  return { positions, normals, shade, part, rand, minGlintX, maxGlintX };
}

export function SpatialDotsScene({
  tables,
  ready,
  spatialFocusMode,
  onReady,
}: SpatialDotsSceneProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  const tablesRef = useRef(tables);
  tablesRef.current = tables;

  const [progress, setProgress] = useState(0);
  const [phase, setPhase] = useState<"loading" | "ready">(ready ? "ready" : "loading");
  const [loadFailed, setLoadFailed] = useState(false);

  const cloudRef = useRef<BuiltCloud | null>(null);
  const assembleStartRef = useRef<number | null>(null);
  const mountSceneRef = useRef<((cloud: BuiltCloud) => void) | null>(null);

  const ringDots = useMemo(() => {
    return Array.from({ length: RING_DOT_COUNT }, (_, i) => {
      const angle = (i / RING_DOT_COUNT) * Math.PI * 2 - Math.PI / 2;
      const cx = Number((RING_RADIUS_PX * Math.cos(angle)).toFixed(2));
      const cy = Number((RING_RADIUS_PX * Math.sin(angle)).toFixed(2));
      return { i, cx, cy };
    });
  }, []);

  // Stream real GLB download with byte progress + probe VisionDine backend health
  useEffect(() => {
    let cancelled = false;
    let holdTimer: number | null = null;
    const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const runLoad = async () => {
      try {
        // Trigger backend health probe in parallel (non-blocking)
        void api.getHealth().catch(() => null);

        const response = await fetch(GLB_URL, { mode: "cors" });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }

        const contentLengthHeader = response.headers.get("Content-Length");
        const totalBytes = contentLengthHeader ? parseInt(contentLengthHeader, 10) : 0;

        let arrayBuffer: ArrayBuffer;
        if (response.body) {
          const reader = response.body.getReader();
          const chunks: Uint8Array[] = [];
          let received = 0;

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (cancelled) {
              await reader.cancel();
              return;
            }
            if (value) {
              chunks.push(value);
              received += value.byteLength;
              const p =
                totalBytes > 0
                  ? Math.min(0.99, received / totalBytes)
                  : Math.min(0.95, received / 1_500_000);
              setProgress(p);
            }
          }

          const combined = new Uint8Array(received);
          let offset = 0;
          for (const c of chunks) {
            combined.set(c, offset);
            offset += c.byteLength;
          }
          arrayBuffer = combined.buffer;
        } else {
          arrayBuffer = await response.arrayBuffer();
        }

        if (cancelled) return;

        const gltfLoader = new GLTFLoader();
        const gltf = await gltfLoader.parseAsync(arrayBuffer, "");
        if (cancelled) return;

        let firstMesh: THREE.Mesh | null = null;
        gltf.scene.traverse((obj) => {
          if (!firstMesh && (obj as THREE.Mesh).isMesh) {
            firstMesh = obj as THREE.Mesh;
          }
        });

        if (!firstMesh) {
          throw new Error("No mesh found in GLB.");
        }

        const built = buildDotsFromMesh(firstMesh);
        cloudRef.current = built;

        if (cancelled) return;
        setProgress(1);

        const holdMs = prefersReduced ? 0 : 380;
        holdTimer = window.setTimeout(() => {
          if (cancelled) return;
          assembleStartRef.current = performance.now();
          mountSceneRef.current?.(built);
        }, holdMs);
      } catch {
        if (!cancelled) {
          setLoadFailed(true);
        }
      }
    };

    runLoad();
    return () => {
      cancelled = true;
      if (holdTimer !== null) window.clearTimeout(holdTimer);
    };
  }, []);

  // Three.js WebGL Stage
  useEffect(() => {
    const container = stageRef.current;
    if (!container) return;

    const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
    } catch {
      onReadyRef.current();
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setClearColor(0x0f110d, 1);
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      30,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.1,
      100
    );
    const targetVec = new THREE.Vector3(0, -0.15, 0);

    const uniforms = {
      uTime: { value: 0 },
      uAssemble: { value: prefersReduced ? 1 : 0 },
      uSize: { value: 26 * dpr },
      uGlint: { value: -9 },
      uShine: { value: 99 },
      uHead: { value: new THREE.Vector2(0, 0) },
      uLight: { value: new THREE.Vector3(-1.4, 1.2, 1.6) },
      uRingCenter: { value: new THREE.Vector3(0, -0.15, 0) },
      uRingRadius: { value: 0.9 },
      uInk: { value: new THREE.Color("#c9d4b8") },
      uBlue: { value: new THREE.Color("#7fa8a3") },
      uCream: { value: new THREE.Color("#f0e5c8") },
    };

    let bustGeo: THREE.BufferGeometry | null = null;
    let bustMat: THREE.ShaderMaterial | null = null;
    let bustPoints: THREE.Points | null = null;
    let minGlintX = -0.6;
    let maxGlintX = 0.8;

    mountSceneRef.current = (cloud: BuiltCloud) => {
      if (bustPoints) return;
      minGlintX = cloud.minGlintX;
      maxGlintX = cloud.maxGlintX;

      bustGeo = new THREE.BufferGeometry();
      bustGeo.setAttribute("position", new THREE.BufferAttribute(cloud.positions, 3));
      bustGeo.setAttribute("aNormal", new THREE.BufferAttribute(cloud.normals, 3));
      bustGeo.setAttribute("aShade", new THREE.BufferAttribute(cloud.shade, 2));
      bustGeo.setAttribute("aPart", new THREE.BufferAttribute(cloud.part, 1));
      bustGeo.setAttribute("aRand", new THREE.BufferAttribute(cloud.rand, 1));

      bustMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms,
        vertexShader: `
          attribute vec3 aNormal;
          attribute vec2 aShade;
          attribute float aPart;
          attribute float aRand;

          uniform float uTime;
          uniform float uAssemble;
          uniform float uSize;
          uniform float uGlint;
          uniform float uShine;
          uniform vec2 uHead;
          uniform vec3 uLight;
          uniform vec3 uRingCenter;
          uniform float uRingRadius;

          varying float vAlpha;
          varying float vBright;
          varying float vShine;
          varying float vGlint;
          varying float vPart;

          mat3 rotY(float a) {
            float c = cos(a), s = sin(a);
            return mat3(c, 0.0, s, 0.0, 1.0, 0.0, -s, 0.0, c);
          }
          mat3 rotX(float a) {
            float c = cos(a), s = sin(a);
            return mat3(1.0, 0.0, 0.0, 0.0, c, -s, 0.0, s, c);
          }

          void main() {
            float r2 = fract(sin(aRand * 91.7) * 43758.5453);
            vec3 p = position;
            vec3 n = normalize(aNormal);

            // 1. Head turn around (0, -1, 0)
            float head = smoothstep(-1.3, -0.6, p.y);
            mat3 rot = rotY(uHead.x * (0.25 + 0.75 * head)) * rotX(uHead.y * head);
            vec3 pivot = vec3(0.0, -1.0, 0.0);
            vec3 homeTurned = rot * (p - pivot) + pivot;
            n = normalize(rot * n);

            // 2. Breathing
            vec3 home = homeTurned + n * (sin(uTime * 1.4 + aRand * 60.0) * 0.006);

            // 3. Entrance from 96-dot ring
            float t = clamp((uAssemble - aRand * 0.45) / 0.55, 0.0, 1.0);
            float e = t < 0.5 ? 4.0 * t * t * t : 1.0 - pow(-2.0 * t + 2.0, 3.0) / 2.0;

            float ringAngle = -1.5707963 + aRand * 6.2831853;
            float rr = uRingRadius * (1.0 + (r2 - 0.5) * 0.06);
            vec3 startPos = uRingCenter + vec3(cos(ringAngle) * rr, -sin(ringAngle) * rr, 0.0);

            vec3 arcOffset = vec3(
              sin(aRand * 40.0 + uTime * 0.3),
              cos(aRand * 31.0),
              0.9 + r2 * 1.4
            ) * sin(e * 3.1415926) * 0.45;

            vec3 worldPos = mix(startPos, home, e) + arcOffset;

            // 4. Light terms
            vec3 toLight = uLight - worldPos;
            float distSq = dot(toLight, toLight);
            float lit = max(dot(n, normalize(toLight)), 0.0) / (1.0 + distSq * 0.32);
            float key = max(dot(n, normalize(vec3(-0.5, 0.6, 0.7))), 0.0);

            vec3 viewN = normalize((viewMatrix * vec4(n, 0.0)).xyz);
            float facing = viewN.z;
            float rim = pow(1.0 - abs(facing), 3.0);

            // 5. Brightness
            float b = 0.3 + key * 0.22 + lit * 1.5 + rim * 0.14;
            b *= mix(0.55, 1.0, smoothstep(-0.3, 0.25, facing));

            // 6. Depth (ridge & thin)
            float ridge = aShade.x;
            float thin = aShade.y;
            b *= ridge > 0.0 ? (1.0 + ridge * 0.7) : (1.0 + ridge * 0.5);
            b += thin * (0.26 + key * 0.3);

            // 7. Parts
            if (aPart > 1.5 && aPart < 2.5) b *= 0.9;
            else if (aPart > 2.5 && aPart < 3.5) b *= 0.78;
            else if (aPart > 3.5) b *= 0.78 * 0.7;
            b *= (0.7 + r2 * 0.5);

            // 8. Glint (leaf and visor dots)
            float glint = (aPart > 1.5) ? smoothstep(0.09, 0.0, abs(position.x - uGlint)) : 0.0;
            b += glint * 1.2;

            // 9. Diagonal cream shine
            float band = homeTurned.y - homeTurned.x * 0.5 - uShine;
            float shine = exp(-band * band * 4.0);
            b += shine * 1.3;

            vec4 mvPosition = modelViewMatrix * vec4(worldPos, 1.0);
            float depth = max(0.5, -mvPosition.z);

            vAlpha = mix(0.75, 1.0, e);
            vBright = b;
            vShine = shine;
            vGlint = glint;
            vPart = aPart;

            gl_PointSize = uSize * (0.45 + r2 * r2 * 1.3) * (1.0 + shine * 0.6) / depth;
            gl_Position = projectionMatrix * mvPosition;
          }
        `,
        fragmentShader: `
          uniform vec3 uInk;
          uniform vec3 uBlue;
          uniform vec3 uCream;

          varying float vAlpha;
          varying float vBright;
          varying float vShine;
          varying float vGlint;
          varying float vPart;

          void main() {
            vec2 d = gl_PointCoord - vec2(0.5);
            float rSq = dot(d, d);
            if (rSq > 0.25) discard;
            float alpha = exp(-16.0 * rSq) * vAlpha;

            vec3 ink = uInk;
            ink = mix(ink, uCream, clamp(vShine * 0.6, 0.0, 1.0));
            if (vPart > 3.5) {
              ink = mix(ink, uBlue, 0.6);
            }
            ink = mix(ink, uBlue, clamp(vGlint * 0.7, 0.0, 1.0));

            gl_FragColor = vec4(ink * vBright * alpha, alpha);
          }
        `,
      });

      bustPoints = new THREE.Points(bustGeo, bustMat);
      bustPoints.frustumCulled = false;
      scene.add(bustPoints);
    };

    if (cloudRef.current) {
      mountSceneRef.current(cloudRef.current);
    }

    // 2. Cursor light point sprite
    const lightGeo = new THREE.BufferGeometry();
    lightGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, 0, 0]), 3));
    const lightUniforms = {
      uPos: { value: new THREE.Vector3(-1.4, 1.2, 1.6) },
      uSize: { value: 240 * dpr },
      uOn: { value: prefersReduced ? 1 : 0 },
      uCream: { value: new THREE.Color("#f0e5c8") },
      uBlue: { value: new THREE.Color("#7fa8a3") },
    };
    const lightMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: lightUniforms,
      vertexShader: `
        uniform vec3 uPos;
        uniform float uSize;
        uniform float uOn;
        void main() {
          vec4 mv = modelViewMatrix * vec4(uPos, 1.0);
          gl_PointSize = uSize * uOn / max(0.5, -mv.z);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform vec3 uCream;
        uniform vec3 uBlue;
        void main() {
          float r = length(gl_PointCoord - vec2(0.5)) * 2.0;
          if (r > 1.0) discard;
          float core = smoothstep(0.14, 0.08, r);
          float glow = exp(-4.0 * r) * 0.45 + exp(-12.0 * r) * 0.7;
          vec3 col = mix(uBlue, uCream, core) * (core * 0.8 + glow);
          gl_FragColor = vec4(col, core + glow * 0.7);
        }
      `,
    });
    const lightSprite = new THREE.Points(lightGeo, lightMat);
    lightSprite.frustumCulled = false;
    scene.add(lightSprite);

    // 3. 900 dust particles
    const dustPos = new Float32Array(DUST_COUNT * 3);
    const dustRand = new Float32Array(DUST_COUNT);
    for (let i = 0; i < DUST_COUNT; i++) {
      dustPos[i * 3] = (Math.random() - 0.5) * 18;
      dustPos[i * 3 + 1] = (Math.random() - 0.5) * 12;
      dustPos[i * 3 + 2] = -6 + Math.random() * 8;
      dustRand[i] = Math.random();
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPos, 3));
    dustGeo.setAttribute("aRand", new THREE.BufferAttribute(dustRand, 1));
    const dustUniforms = {
      uTime: { value: 0 },
      uSize: { value: 22 * dpr },
      uOn: { value: prefersReduced ? 1 : 0 },
      uInk: { value: new THREE.Color("#c9d4b8") },
    };
    const dustMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: dustUniforms,
      vertexShader: `
        attribute float aRand;
        uniform float uTime;
        uniform float uSize;
        varying float vBright;
        void main() {
          vec3 p = position;
          p.y = mod(p.y + uTime * (0.03 + aRand * 0.05) + 6.0, 12.0) - 6.0;
          p.x += sin(uTime * 0.2 + aRand * 40.0) * 0.15;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          vBright = 0.1 + aRand * 0.18;
          gl_PointSize = uSize * (0.5 + aRand) / max(0.5, -mv.z);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform float uOn;
        uniform vec3 uInk;
        varying float vBright;
        void main() {
          vec2 d = gl_PointCoord - vec2(0.5);
          float rSq = dot(d, d);
          if (rSq > 0.25) discard;
          float g = exp(-16.0 * rSq);
          gl_FragColor = vec4(uInk * vBright * uOn * g, g * uOn);
        }
      `,
    });
    const dustPoints = new THREE.Points(dustGeo, dustMat);
    dustPoints.frustumCulled = false;
    scene.add(dustPoints);

    // Resize calculation matching Section 7
    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth;
      const h = Math.max(1, container.clientHeight);
      const aspect = w / h;
      const halfFovRad = (15 * Math.PI) / 180;
      const tan15 = Math.tan(halfFovRad);
      const dist = Math.max(2.35 / tan15, 1.7 / (tan15 * aspect));

      camera.aspect = aspect;
      camera.position.set(0, -0.15, dist);
      camera.lookAt(targetVec);
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);

      const worldPerPx = (2 * dist * tan15) / h;
      uniforms.uRingRadius.value = RING_RADIUS_PX * worldPerPx;
      uniforms.uRingCenter.value.set(0, -0.15, 0);
    };
    handleResize();
    window.addEventListener("resize", handleResize);

    // Pointer raycast onto plane z = 2.6
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2(0, 0);
    const planeZ = new THREE.Plane(new THREE.Vector3(0, 0, 1), -2.6);
    const rayHit = new THREE.Vector3();
    let pointerActive = false;
    let lastTouchTime = 0;

    const onPointerMove = (e: PointerEvent) => {
      pointerActive = true;
      if (e.pointerType === "touch") lastTouchTime = performance.now();
      pointerNdc.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointerNdc.y = -(e.clientY / window.innerHeight) * 2 + 1;
    };
    const onPointerLeave = () => {
      pointerActive = false;
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerMove, { passive: true });
    document.addEventListener("mouseleave", onPointerLeave);

    let rafId = 0;
    let prevNow = performance.now();
    let readyNotified = false;
    const headSmooth = new THREE.Vector2(0, 0);
    const lightSmooth = new THREE.Vector3(-1.4, 1.2, 1.6);

    const animate = (now: number) => {
      rafId = window.requestAnimationFrame(animate);
      const dt = Math.min(0.05, Math.max(0.001, (now - prevNow) / 1000));
      prevNow = now;

      if (prefersReduced) {
        uniforms.uAssemble.value = 1;
        uniforms.uTime.value = 0;
        lightUniforms.uOn.value = 1;
        dustUniforms.uOn.value = 1;
        if (!readyNotified && assembleStartRef.current !== null) {
          readyNotified = true;
          setPhase("ready");
          onReadyRef.current();
        }
      } else if (assembleStartRef.current !== null) {
        const t = (now - assembleStartRef.current) / 1000;
        uniforms.uTime.value = t;
        uniforms.uAssemble.value = Math.min(1, t / 2.6);

        const lightTargetOn = Math.min(1, 1.6 * uniforms.uAssemble.value);
        lightUniforms.uOn.value += (lightTargetOn - lightUniforms.uOn.value) * (1 - Math.exp(-dt * 4));
        dustUniforms.uOn.value += (1 - dustUniforms.uOn.value) * (1 - Math.exp(-dt * 0.8));
        dustUniforms.uTime.value = t;

        if (uniforms.uAssemble.value > 0.55 && !readyNotified) {
          readyNotified = true;
          setPhase("ready");
          onReadyRef.current();
        }

        // Diagonal shine once at t = 2.34s -> 4.54s
        if (t >= 2.34 && t <= 4.54) {
          const s = (t - 2.34) / 2.2;
          uniforms.uShine.value = 2.8 - (1 - Math.pow(1 - s, 2)) * 7.4;
        } else {
          uniforms.uShine.value = 99;
        }

        // Periodic sage glint every 4.2s starting at 4.6s
        if (t >= 4.6) {
          const cycle = (t - 4.6) % 4.2;
          if (cycle <= 0.9) {
            const gFrac = cycle / 0.9;
            const gStart = minGlintX - 0.15;
            const gEnd = maxGlintX + 0.15;
            uniforms.uGlint.value = gStart + (gEnd - gStart) * gFrac;
          } else {
            uniforms.uGlint.value = -9;
          }
        }
      }

      const touchTimedOut = lastTouchTime > 0 && now - lastTouchTime > 1500;
      if (pointerActive && !touchTimedOut) {
        raycaster.setFromCamera(pointerNdc, camera);
        if (raycaster.ray.intersectPlane(planeZ, rayHit)) {
          const fLight = prefersReduced ? 1 : 1 - Math.exp(-dt * 5);
          lightSmooth.lerp(rayHit, fLight);
        }
        if (!prefersReduced) {
          const fHead = 1 - Math.exp(-dt * 3);
          headSmooth.x += (0.5 * pointerNdc.x - headSmooth.x) * fHead;
          headSmooth.y += (0.18 * pointerNdc.y - headSmooth.y) * fHead;
        }
      } else if (!prefersReduced) {
        const tSec = now / 1000;
        const orbitTarget = new THREE.Vector3(
          1.9 * Math.sin(0.45 * tSec),
          0.5 + 0.8 * Math.cos(0.33 * tSec),
          2.6
        );
        lightSmooth.lerp(orbitTarget, 1 - Math.exp(-dt * 2));
        const fHead = 1 - Math.exp(-dt * 1.5);
        headSmooth.x += (0.35 * Math.sin(0.45 * tSec) - headSmooth.x) * fHead;
        headSmooth.y += (0.12 * Math.cos(0.33 * tSec) - headSmooth.y) * fHead;
      }

      uniforms.uLight.value.copy(lightSmooth);
      lightUniforms.uPos.value.copy(lightSmooth);
      uniforms.uHead.value.set(headSmooth.x, -headSmooth.y);

      renderer.render(scene, camera);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerMove);
      document.removeEventListener("mouseleave", onPointerLeave);
      mountSceneRef.current = null;
      if (bustGeo) bustGeo.dispose();
      if (bustMat) bustMat.dispose();
      lightGeo.dispose();
      lightMat.dispose();
      dustGeo.dispose();
      dustMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  const pctRounded = Math.round(progress * 100);
  const pctStr = String(pctRounded).padStart(3, "0");

  return (
    <>
      <div
        ref={stageRef}
        aria-hidden="true"
        className={`fixed inset-0 transition-all duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          spatialFocusMode
            ? "z-10 scale-100 opacity-100"
            : "z-0 scale-[0.94] opacity-40"
        }`}
      />

      {!ready && (
        <div
          role="progressbar"
          aria-label="Loading the dots"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pctRounded}
          className={`pointer-events-none fixed inset-0 z-50 grid place-items-center transition-opacity duration-500 delay-150 ${
            phase === "ready" ? "opacity-0" : "opacity-100"
          }`}
        >
          <div className="relative h-[220px] w-[220px]">
            <svg viewBox="-110 -110 220 220" className="h-[220px] w-[220px] overflow-visible">
              {ringDots.map(({ i, cx, cy }) => {
                const isOn = i / RING_DOT_COUNT < progress;
                return (
                  <circle
                    key={i}
                    cx={cx}
                    cy={cy}
                    r={isOn ? 2.2 : 1.6}
                    data-on={isOn ? "true" : undefined}
                    className="vd-ring-dot"
                  />
                );
              })}
            </svg>

            <span className="font-mono-tech absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-[60%] whitespace-nowrap text-[34px] font-normal tracking-[0.02em] text-[#F0E5C8]">
              {loadFailed ? "Could not load" : pctStr}
            </span>
            <span className="font-mono-tech absolute left-1/2 top-1/2 -translate-x-1/2 translate-y-[26px] whitespace-nowrap text-[11px] uppercase tracking-[0.12em] text-[#F0E5C8]/50">
              {loadFailed ? "Refresh to try again" : "66,000 dots"}
            </span>

            {loadFailed && (
              <button
                onClick={() => {
                  setPhase("ready");
                  onReadyRef.current();
                }}
                className="pointer-events-auto absolute left-1/2 top-[240px] -translate-x-1/2 rounded-full border border-[rgba(201,212,184,0.2)] bg-[#151A14]/85 px-4 py-1.5 font-mono-tech text-[11px] uppercase tracking-wider text-[#F0E5C8]"
              >
                Enter Dashboard
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
