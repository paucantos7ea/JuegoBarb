import * as THREE from 'three';
import { bakeProceduralVertexAO } from '../core/LumenArtPipeline.js';
import { initCharacterVertexAttributes, ensureOutwardWinding } from './CharacterAnatomy.js';
import { FACE_UV, FACE_ATLAS_METRICS, getFaceUV, drawAnimeEye, createFaceTextureSet } from './CharacterFaceAtlas.js';

export { FACE_UV, FACE_ATLAS_METRICS, getFaceUV, drawAnimeEye, createFaceTextureSet };

export const HEAD_UV_CONFIG = Object.freeze({
  ryUV: 0.114,
  ryUVMale: 0.116,
  yC: -0.006
});

export const SCALP_CAP_PARAMS = Object.freeze({
  female: Object.freeze({ rx: 0.134, ry: 0.150, rzBack: 0.138, rzFront: 0.106, yOffset: 0.006, zOffset: -0.004 }),
  male: Object.freeze({ rx: 0.136, ry: 0.153, rzBack: 0.140, rzFront: 0.108, yOffset: 0.006, zOffset: -0.004 })
});

export const BANGS_SHADOW_SPEC = Object.freeze({
  angleSpan: 1.15,
  xCoverageFactor: 0.97,
  peakCount: 7,
  yBottomCenter: 0.032,
  peakAmp: 0.015,
  partBias: 0.04,
  ryUV: 0.114,
  yC: -0.006,
  rx: 0.114
});

const TAU = Math.PI * 2;
const _tmpP = new THREE.Vector3();
const _tmpN = new THREE.Vector3();
const _tmpB = new THREE.Vector3();
const _tmpT = new THREE.Vector3();
const _tmpA = new THREE.Vector3();
const _tmpE1 = new THREE.Vector3();
const _tmpE2 = new THREE.Vector3();
const _tmpTriN = new THREE.Vector3();
const _tmpC = new THREE.Color();
const _rootCol = new THREE.Color();
const _midCol = new THREE.Color();
const _tipCol = new THREE.Color();

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(e0, e1, x) {
  const t = clamp01((x - e0) / Math.max(1e-6, e1 - e0));
  return t * t * (3 - 2 * t);
}

const HEAD_PARAMS = Object.freeze({
  female: Object.freeze({
    isMale: false,
    rx: 0.114,
    ryUpper: 0.130,
    ryLower: 0.098,
    rzBack: 0.118,
    rzFront: 0.094,
    jawStart: -0.30,
    jawTaper: 0.60,
    cheekBoostX: 0.0,
    cheekBoostZ: 0.0025,
    chinPushZ: 0.0022
  }),
  male: Object.freeze({
    isMale: true,
    rx: 0.116,
    ryUpper: 0.133,
    ryLower: 0.103,
    rzBack: 0.120,
    rzFront: 0.096,
    jawStart: -0.32,
    jawTaper: 0.54,
    cheekBoostX: 0.0,
    cheekBoostZ: 0.0015,
    chinPushZ: 0.0030
  })
});

function getHeadParams(archetype = 'female') {
  return archetype === 'male' ? HEAD_PARAMS.male : HEAD_PARAMS.female;
}

function evalHeadVertex(nx, ny, nz, p, out = [0, 0, 0]) {
  const frontBlend = smoothstep(-0.22, 0.22, nz);
  const rzEff = p.rzBack * (1.0 - frontBlend) + p.rzFront * frontBlend;
  const lowerBlend = 1.0 - smoothstep(-0.15, 0.15, ny);
  const ryEff = p.ryUpper * (1.0 - lowerBlend) + p.ryLower * lowerBlend;

  let x = nx * p.rx;
  let y = ny * ryEff;
  let z = nz * rzEff;

  // Bóveda craneal redondeada arriba sin efecto limón
  if (ny > 0.0) {
    const topK = smoothstep(0.0, 0.85, ny);
    x *= 1.0 + topK * 0.06;
    z *= 1.0 + topK * 0.02 * (1.0 - frontBlend);
  }

  // Sienes sutilmente recogidas para definir el óvalo anime
  if (nz > 0.1 && ny > 0.0 && ny < 0.55) {
    const temple = Math.exp(-Math.pow((ny - 0.25) / 0.22, 2)) * smoothstep(0.55, 0.92, Math.abs(nx));
    x *= 1.0 - temple * 0.032;
  }

  // Mejillas llenas sin ensanchamiento lateral artificial (cheekBoostX = 0)
  if (nz > 0.20 && ny > -0.35 && ny < 0.05) {
    const cheek = Math.exp(-Math.pow((ny + 0.15) / 0.20, 2)) * smoothstep(0.45, 0.82, Math.abs(nx));
    x *= 1.0 + cheek * p.cheekBoostX;
    z += cheek * p.cheekBoostZ;
  }

  // Mandíbula afinada en V hacia mentón corto y delicado (exponente 2.2 para mejilla baja llena)
  if (ny < p.jawStart) {
    const jawT = 1.0 - smoothstep(-1.0, p.jawStart, ny);
    x *= 1.0 - Math.pow(jawT, 2.2) * p.jawTaper;
    z *= 1.0 - Math.pow(jawT, 1.45) * (p.isMale ? 0.05 : 0.08);
    if (nz > 0.25 && Math.abs(x) < 0.036) {
      z += Math.pow(jawT, 1.8) * (1.0 - (1.0 - smoothstep(-1.0, -0.88, ny)) * 0.55) * p.chinPushZ;
    }
  }

  out[0] = x;
  out[1] = y;
  out[2] = z;
  return out;
}

/**
 * Evaluador matemático determinista de la superficie frontal real del cráneo anime.
 * Dados (x, y), devuelve las coordenadas exactas sobre la malla deformada y su normal saliente.
 *
 * @param {number} x
 * @param {number} y
 * @param {'female'|'male'} [archetype='female']
 * @returns {{ x: number, y: number, z: number, nx: number, ny: number, nz: number }}
 */
export function sampleHeadSurface(x, y, archetype = 'female') {
  const p = getHeadParams(archetype);
  let nx = Math.max(-0.98, Math.min(0.98, x / p.rx));
  let ny = Math.max(-0.98, Math.min(0.98, y / (y >= 0 ? p.ryUpper : p.ryLower)));
  const evalOut = [0, 0, 0];

  for (let iter = 0; iter < 10; iter++) {
    const r2 = nx * nx + ny * ny;
    if (r2 > 0.985) {
      const s = Math.sqrt(0.985 / r2);
      nx *= s;
      ny *= s;
    }
    const nz = Math.sqrt(Math.max(0.0, 1.0 - nx * nx - ny * ny));
    evalHeadVertex(nx, ny, nz, p, evalOut);
    nx += ((x - evalOut[0]) / p.rx) * 0.72;
    ny += ((y - evalOut[1]) / (y >= 0 ? p.ryUpper : p.ryLower)) * 0.72;
  }

  const r2 = nx * nx + ny * ny;
  if (r2 > 0.992) {
    const s = Math.sqrt(0.992 / r2);
    nx *= s;
    ny *= s;
  }
  const nz = Math.sqrt(Math.max(0.0, 1.0 - nx * nx - ny * ny));
  evalHeadVertex(nx, ny, nz, p, evalOut);

  // Normal aproximada saliente usando gradiente numérico tangente sobre el cráneo
  const eps = 0.004;
  const nx1 = Math.max(-0.99, Math.min(0.99, nx + eps));
  const nz1 = Math.sqrt(Math.max(0.0, 1.0 - nx1 * nx1 - ny * ny));
  const dxOut = evalHeadVertex(nx1, ny, nz1, p, [0, 0, 0]);
  const ny1 = Math.max(-0.99, Math.min(0.99, ny + eps));
  const nz2 = Math.sqrt(Math.max(0.0, 1.0 - nx * nx - ny1 * ny1));
  const dyOut = evalHeadVertex(nx, ny1, nz2, p, [0, 0, 0]);

  const txX = dxOut[0] - evalOut[0];
  const txY = dxOut[1] - evalOut[1];
  const txZ = dxOut[2] - evalOut[2];
  const tyX = dyOut[0] - evalOut[0];
  const tyY = dyOut[1] - evalOut[1];
  const tyZ = dyOut[2] - evalOut[2];

  let outNx = txY * tyZ - txZ * tyY;
  let outNy = txZ * tyX - txX * tyZ;
  let outNz = txX * tyY - txY * tyX;
  const nLen = Math.hypot(outNx, outNy, outNz);
  if (nLen > 1e-6) {
    outNx /= nLen;
    outNy /= nLen;
    outNz /= nLen;
    if (outNz < 0) {
      outNx = -outNx;
      outNy = -outNy;
      outNz = -outNz;
    }
  } else {
    outNx = nx;
    outNy = ny;
    outNz = nz;
  }

  return {
    x: evalOut[0],
    y: evalOut[1],
    z: evalOut[2],
    nx: outNx,
    ny: outNy,
    nz: outNz
  };
}

/**
 * Esculpe la geometría de cabeza anime/RPG 3D mirando hacia +Z
 * (frente plano anime, bóveda craneal equilibrada, mandíbula en V de mentón corto y cero bulto nasal)
 * con proyección UV frontal sincronizada con CharacterFaceAtlas y aSmoothNormal unitario.
 *
 * @param {'female'|'male'} [archetype='female']
 * @returns {THREE.BufferGeometry}
 */
export function createStylizedHeadGeometry(archetype = 'female') {
  const p = getHeadParams(archetype);
  const isMale = p.isMale;
  const ryUV = isMale ? HEAD_UV_CONFIG.ryUVMale : HEAD_UV_CONFIG.ryUV;
  const yC = HEAD_UV_CONFIG.yC;

  const baseGeo = new THREE.SphereGeometry(1.0, 36, 28);
  const pos = baseGeo.attributes.position;
  const uv = baseGeo.attributes.uv;
  const count = pos.count;
  const out = [0, 0, 0];

  for (let i = 0; i < count; i++) {
    const nx = pos.getX(i);
    const ny = pos.getY(i);
    const nz = pos.getZ(i);

    evalHeadVertex(nx, ny, nz, p, out);
    const x = out[0];
    const y = out[1];
    const z = out[2];

    pos.setXYZ(i, x, y, z);

    // Proyección UV frontal isotrópica 1:1 sincronizada con HEAD_UV_CONFIG y CharacterFaceAtlas
    const frontV = THREE.MathUtils.clamp(0.5 + (y - yC) / (2.0 * ryUV), 0.02, 0.98);
    if (z > 0.0) {
      const theta = Math.atan2(x, z * (p.rx / p.rzFront));
      const u = THREE.MathUtils.clamp(0.5 + (theta * p.rx) / (2.0 * ryUV), 0.02, 0.98);
      uv.setXY(i, u, frontV);
    } else {
      const u = x >= 0 ? 0.98 : 0.02;
      const backT = 1.0 - smoothstep(-0.02, 0.0, z);
      const v = frontV * (1.0 - backT) + 0.94 * backT;
      uv.setXY(i, u, v);
    }
  }

  baseGeo.computeVertexNormals();
  ensureOutwardWinding(baseGeo);

  // Atributo aSmoothNormal: vector unitario desde el centro de la cabeza (0, -0.004, 0) hacia cada vértice
  const smoothArr = new Float32Array(count * 3);
  const cx = 0.0;
  const cy = -0.004;
  const cz = 0.0;

  for (let i = 0; i < count; i++) {
    const sx = pos.getX(i) - cx;
    const sy = pos.getY(i) - cy;
    const sz = pos.getZ(i) - cz;
    const sl = Math.hypot(sx, sy, sz) || 1.0;
    smoothArr[i * 3] = sx / sl;
    smoothArr[i * 3 + 1] = sy / sl;
    smoothArr[i * 3 + 2] = sz / sl;
  }

  bakeProceduralVertexAO(baseGeo, {
    minAO: 0.90,
    aoStrength: 0.08,
    shadowTint: 0xebb0b2,
    shadowTintStrength: 0.15,
    cavityWeight: 0.0,
    undersideWeight: 0.10,
    noiseStrength: 0.0
  });
  baseGeo.setAttribute('aSmoothNormal', new THREE.BufferAttribute(smoothArr, 3));
  baseGeo.userData.isHeadGeometry = true;
  initCharacterVertexAttributes(baseGeo, 0, 0);
  baseGeo.computeBoundingBox();
  baseGeo.computeBoundingSphere();
  return baseGeo;
}

/**
 * Construye un mechón capilar 3D volumétrico sin torsión (twist-free, sin computeFrenetFrames),
 * winding exterior verificado contra `out`, gradiente raíz->puntas luminoso y atributos aSwayWeight / aStrandPhase.
 *
 * @param {Array<[number, number, number]>} curvePoints
 * @param {(t: number) => number} widthProfile
 * @param {(t: number) => number} thicknessProfile
 * @param {object} [options]
 * @returns {THREE.BufferGeometry}
 */
export function createHairStrandGeometry(curvePoints, widthProfile, thicknessProfile, options = {}) {
  const {
    segments = 16,
    swayMax = 1.0,
    phase = 0.0,
    rootTint = 0xe8cf9c,
    midTint = 0xffffff,
    tipTint = 0xfff6dc,
    outwardHint = null
  } = options;

  const vecPts = curvePoints.map((p) => (p.isVector3 ? p : new THREE.Vector3(p[0], p[1], p[2])));
  const curve = new THREE.CatmullRomCurve3(vecPts, false, 'centripetal');

  const ringCount = segments + 1;
  const vertsPerRing = 5;
  const vTotal = ringCount * vertsPerRing;
  const positions = new Float32Array(vTotal * 3);
  const uvs = new Float32Array(vTotal * 2);
  const colors = new Float32Array(vTotal * 3);
  const swayArr = new Float32Array(vTotal);
  const phaseArr = new Float32Array(vTotal);
  const ringOuts = new Float32Array(ringCount * 3);
  const indices = [];

  _rootCol.set(rootTint);
  _midCol.set(midTint);
  _tipCol.set(tipTint);

  const hint = outwardHint
    ? (outwardHint.isVector3 ? outwardHint : new THREE.Vector3(outwardHint[0], outwardHint[1], outwardHint[2]))
    : null;

  for (let i = 0; i < ringCount; i++) {
    const t = i / segments;
    curve.getPointAt(t, _tmpP);
    curve.getTangentAt(t, _tmpT).normalize();

    // Normal exterior libre de torsión
    if (hint) {
      _tmpN.copy(hint);
    } else {
      _tmpN.set(_tmpP.x, _tmpP.y > 0.08 ? (_tmpP.y - 0.04) * 0.65 : 0.0, _tmpP.z);
      if (_tmpN.lengthSq() < 1e-6) _tmpN.set(0, 0, 1);
    }
    _tmpN.normalize();
    // Ortogonalizar respecto a la tangente T
    _tmpN.addScaledVector(_tmpT, -_tmpN.dot(_tmpT));
    if (_tmpN.lengthSq() < 1e-6) {
      _tmpN.set(1, 0, 0).cross(_tmpT);
      if (_tmpN.lengthSq() < 1e-6) _tmpN.set(0, 0, 1).cross(_tmpT);
    }
    _tmpN.normalize();
    _tmpB.crossVectors(_tmpT, _tmpN).normalize();

    ringOuts[i * 3] = _tmpN.x;
    ringOuts[i * 3 + 1] = _tmpN.y;
    ringOuts[i * 3 + 2] = _tmpN.z;

    const rootEase = t < 0.12 ? 0.68 + 0.32 * (t / 0.12) : 1.0;
    const tipTaper = 1.0 - Math.pow(t, 2.4) * 0.90;
    const w = (typeof widthProfile === 'function' ? widthProfile(t) : widthProfile * tipTaper) * rootEase;
    const h = (typeof thicknessProfile === 'function' ? thicknessProfile(t) : thicknessProfile * tipTaper) * rootEase;

    if (t < 0.45) {
      _tmpC.copy(_rootCol).lerp(_midCol, t / 0.45);
    } else {
      _tmpC.copy(_midCol).lerp(_tipCol, (t - 0.45) / 0.55);
    }

    const swayW = clamp01(Math.pow(t, 1.35) * swayMax);
    const ringOffsets = [
      [-w, 0.0, 0.0],
      [0.0, h, 0.25],
      [w, 0.0, 0.5],
      [0.0, -h * 0.55, 0.75],
      [-w, 0.0, 1.0]
    ];

    for (let j = 0; j < vertsPerRing; j++) {
      const idx = i * vertsPerRing + j;
      const [ob, on, uCoord] = ringOffsets[j];
      positions[idx * 3] = _tmpP.x + _tmpB.x * ob + _tmpN.x * on;
      positions[idx * 3 + 1] = _tmpP.y + _tmpB.y * ob + _tmpN.y * on;
      positions[idx * 3 + 2] = _tmpP.z + _tmpB.z * ob + _tmpN.z * on;
      uvs[idx * 2] = uCoord;
      uvs[idx * 2 + 1] = t;
      colors[idx * 3] = _tmpC.r;
      colors[idx * 3 + 1] = _tmpC.g;
      colors[idx * 3 + 2] = _tmpC.b;
      swayArr[idx] = swayW;
      phaseArr[idx] = phase;
    }
  }

  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < vertsPerRing - 1; j++) {
      const a0 = i * vertsPerRing + j;
      const a1 = a0 + 1;
      const b0 = a0 + vertsPerRing;
      const b1 = b0 + 1;
      indices.push(a0, a1, b0, a1, b1, b0);
    }
  }

  // Comprobación explícita de producto punto contra `out` en la cresta frontal (j = 0, 1)
  let frontDotSum = 0;
  for (let i = 0; i < segments; i++) {
    _tmpN.set(ringOuts[i * 3], ringOuts[i * 3 + 1], ringOuts[i * 3 + 2]);
    for (let j = 0; j < 2; j++) {
      const a0 = i * vertsPerRing + j;
      const a1 = a0 + 1;
      const b0 = a0 + vertsPerRing;
      _tmpA.set(positions[a0 * 3], positions[a0 * 3 + 1], positions[a0 * 3 + 2]);
      _tmpE1.set(positions[a1 * 3], positions[a1 * 3 + 1], positions[a1 * 3 + 2]).sub(_tmpA);
      _tmpE2.set(positions[b0 * 3], positions[b0 * 3 + 1], positions[b0 * 3 + 2]).sub(_tmpA);
      _tmpTriN.crossVectors(_tmpE1, _tmpE2);
      frontDotSum += _tmpTriN.dot(_tmpN);
    }
  }

  if (frontDotSum < 0) {
    for (let k = 0; k < indices.length; k += 3) {
      const tmp = indices[k + 1];
      indices[k + 1] = indices[k + 2];
      indices[k + 2] = tmp;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aSwayWeight', new THREE.BufferAttribute(swayArr, 1));
  geo.setAttribute('aStrandPhase', new THREE.BufferAttribute(phaseArr, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  initCharacterVertexAttributes(geo, 0, phase);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function evalScalpCapPoint(az, phi, scalpParams, out = [0, 0, 0]) {
  const { rx, ry, rzBack, rzFront, yOffset = 0.006, zOffset = -0.004 } = scalpParams;
  const sx = Math.sin(az);
  const sz = Math.cos(az);
  const frontness = smoothstep(-0.22, 0.22, sz);
  const rzEff = rzBack * (1.0 - frontness) + rzFront * frontness;
  const sinP = Math.sin(phi);
  const cosP = Math.cos(phi);
  // Volumen anime en coronilla y sienes: máximo de anchura en y ∈ [+3.5, +5.0] cm
  const crownBouffant = Math.exp(-Math.pow((cosP - 0.30) / 0.28, 2));
  const lowerTuck = (1.0 - smoothstep(-0.20, 0.28, cosP)) * 0.085;
  out[0] = sx * sinP * rx * (1.0 + crownBouffant * 0.075 - lowerTuck);
  out[1] = cosP * ry + yOffset;
  out[2] = sz * sinP * rzEff * (1.0 + crownBouffant * 0.035) + zOffset;
  return out;
}

/**
 * Muestrea exactamente la superficie exterior del casco capilar anime para ajustar tiaras y coronas.
 *
 * @param {number} x
 * @param {number} z
 * @param {object} [scalpParams]
 * @returns {{ x: number, y: number, z: number, nx: number, ny: number, nz: number }}
 */
export function sampleScalpCapSurface(x, z, scalpParams = SCALP_CAP_PARAMS.female) {
  const zOffset = scalpParams.zOffset ?? -0.004;
  const dz = z - zOffset;
  const az = Math.atan2(x, dz);
  const rTarget = Math.hypot(x, dz);
  let lo = 0.0;
  let hi = 1.48;
  const tmp = [0, 0, 0];

  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) * 0.5;
    evalScalpCapPoint(az, mid, scalpParams, tmp);
    const r = Math.hypot(tmp[0], tmp[2] - zOffset);
    if (r < rTarget) lo = mid;
    else hi = mid;
  }

  const phi = (lo + hi) * 0.5;
  const p0 = evalScalpCapPoint(az, phi, scalpParams, [0, 0, 0]);
  const eps = 0.003;
  const pPhi = evalScalpCapPoint(az, Math.min(1.52, phi + eps), scalpParams, [0, 0, 0]);
  const pAz = evalScalpCapPoint(az + eps, phi, scalpParams, [0, 0, 0]);

  const ax = pPhi[0] - p0[0];
  const ay = pPhi[1] - p0[1];
  const azd = pPhi[2] - p0[2];
  const bx = pAz[0] - p0[0];
  const by = pAz[1] - p0[1];
  const bzd = pAz[2] - p0[2];

  let nx = ay * bzd - azd * by;
  let ny = azd * bx - ax * bzd;
  let nz = ax * by - ay * bx;
  if (ny < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  const len = Math.hypot(nx, ny, nz) || 1.0;
  return {
    x: p0[0],
    y: p0[1],
    z: p0[2],
    nx: nx / len,
    ny: ny / len,
    nz: nz / len
  };
}

/**
 * Construye una base craneal orgánica con volumen anime real (+1.8 a +2.0 cm en coronilla y sienes),
 * cubriendo coronilla, sienes y nuca sin costuras ni rendijas.
 */
function createScalpCapGeometry(isMale, rootTint = 0xe8cf9c, midTint = 0xffffff) {
  const scalpParams = SCALP_CAP_PARAMS[isMale ? 'male' : 'female'];
  const cols = 32;
  const rows = 18;
  const stride = cols + 1;
  const vTotal = (rows + 1) * stride;
  const positions = new Float32Array(vTotal * 3);
  const uvs = new Float32Array(vTotal * 2);
  const colors = new Float32Array(vTotal * 3);
  const sway = new Float32Array(vTotal);
  const phase = new Float32Array(vTotal);
  const indices = [];
  const ptOut = [0, 0, 0];

  _rootCol.set(rootTint);
  _midCol.set(midTint);

  for (let r = 0; r <= rows; r++) {
    const v = r / rows;
    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      const az = u * TAU;
      const sx = Math.sin(az);
      const sz = Math.cos(az);

      // En frente (+Z) el límite inferior queda sobre las cejas; en nuca (-Z) baja al cuello
      const frontness = smoothstep(-0.22, 0.22, sz);
      const phiMax = 2.02 * (1.0 - frontness) + 1.02 * frontness;
      const phi = v * phiMax;

      evalScalpCapPoint(az, phi, scalpParams, ptOut);
      const x = ptOut[0];
      let y = ptOut[1];
      const z = ptOut[2];

      if (z > 0.008) {
        const hairlineMin = 0.064 + (1.0 - Math.min(1.0, Math.abs(sx))) * 0.012;
        if (y < hairlineMin && v > 0.68) {
          y = hairlineMin;
        }
      }

      const idx = r * stride + c;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = 1.0 - v;

      const mixK = smoothstep(-0.04, 0.14, y);
      _tmpC.copy(_rootCol).lerp(_midCol, 0.25 + mixK * 0.75);
      colors[idx * 3] = _tmpC.r;
      colors[idx * 3 + 1] = _tmpC.g;
      colors[idx * 3 + 2] = _tmpC.b;
    }
  }

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a00 = r * stride + c;
      const a10 = a00 + 1;
      const a01 = a00 + stride;
      const a11 = a01 + 1;
      indices.push(a00, a01, a10, a10, a01, a11);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aSwayWeight', new THREE.BufferAttribute(sway, 1));
  geo.setAttribute('aStrandPhase', new THREE.BufferAttribute(phase, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  ensureOutwardWinding(geo);
  initCharacterVertexAttributes(geo, 0, 0);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Construye una cascada continua volumétrica de cabello trasero (34 cols x 22 rows)
 * con forro interior de grosor real, ondas en S suaves detrás de hombros/brazos
 * y un borde festoneado continuo de 9 puntas redondeadas conectadas (sin tentáculos).
 *
 * @param {object} [options]
 * @returns {THREE.BufferGeometry}
 */
export function createHairMantleGeometry(options = {}) {
  const {
    cols = 34,
    rows = 22,
    yTop = 0.095,
    yBot = -0.60,
    spanAngle = Math.PI * 1.12,
    flareX = 0.092,
    flareZ = 0.056,
    swayMax = 0.95,
    phase = 0.4,
    rootTint = 0xe8cf9c,
    midTint = 0xffffff,
    tipTint = 0xfff6dc
  } = options;

  const stride = cols + 1;
  const shellVerts = (rows + 1) * stride;
  const vTotal = shellVerts * 2;
  const positions = new Float32Array(vTotal * 3);
  const uvs = new Float32Array(vTotal * 2);
  const colors = new Float32Array(vTotal * 3);
  const swayArr = new Float32Array(vTotal);
  const phaseArr = new Float32Array(vTotal);
  const indices = [];

  _rootCol.set(rootTint);
  _midCol.set(midTint);
  _tipCol.set(tipTint);

  for (let r = 0; r <= rows; r++) {
    const t = r / rows;
    const rx = 0.130 + smoothstep(0.28, 0.72, t) * (flareX * 0.62) + smoothstep(0.60, 1.0, t) * (flareX * 0.38);
    const rz = 0.134 + smoothstep(0.24, 0.78, t) * flareZ;
    const zBias = -0.006 - smoothstep(0.08, 0.95, t) * 0.052;
    const sWaveZ = Math.sin(t * Math.PI * 2.2 - 0.35) * 0.020 * smoothstep(0.08, 0.92, t);

    if (t < 0.45) {
      _tmpC.copy(_rootCol).lerp(_midCol, t / 0.45);
    } else {
      _tmpC.copy(_midCol).lerp(_tipCol, (t - 0.45) / 0.55);
    }

    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      const ang = Math.PI + (u - 0.5) * spanAngle;
      const sx = Math.sin(ang);
      const sz = Math.cos(ang);
      const sideMask = Math.sin(u * Math.PI);

      // 9 puntas redondeadas conectadas en el borde inferior
      const lobe = Math.pow(Math.sin(u * Math.PI * 9.0), 2.0);
      const sideArch = 1.0 - 0.18 * Math.pow(2.0 * u - 1.0, 2.0);
      const y = yTop + (yBot - yTop) * t * sideArch - Math.pow(t, 2.2) * lobe * 0.048;

      const sWaveX = Math.sin(t * Math.PI * 1.8) * 0.012 * t * sideMask;
      const ripple = Math.cos(u * Math.PI * 18.0) * 0.0085 * smoothstep(0.12, 0.85, t) * (1.0 - 0.30 * t);

      const ox = sx * (rx + ripple) + sWaveX;
      const oy = y;
      const oz = sz * (rz + ripple) + zBias + sWaveZ;

      _tmpN.set(sx, (1.0 - t) * 0.10, sz).normalize();
      const thick = (0.017 * (1.0 - 0.65 * t) + 0.004) * (0.28 + 0.72 * sideMask);

      const outerIdx = r * stride + c;
      const innerIdx = shellVerts + outerIdx;

      positions[outerIdx * 3] = ox;
      positions[outerIdx * 3 + 1] = oy;
      positions[outerIdx * 3 + 2] = oz;

      positions[innerIdx * 3] = ox - _tmpN.x * thick;
      positions[innerIdx * 3 + 1] = oy - _tmpN.y * thick * 0.35;
      positions[innerIdx * 3 + 2] = oz - _tmpN.z * thick;

      uvs[outerIdx * 2] = u;
      uvs[outerIdx * 2 + 1] = t;
      uvs[innerIdx * 2] = u;
      uvs[innerIdx * 2 + 1] = t;

      colors[outerIdx * 3] = _tmpC.r;
      colors[outerIdx * 3 + 1] = _tmpC.g;
      colors[outerIdx * 3 + 2] = _tmpC.b;

      colors[innerIdx * 3] = _tmpC.r * 0.94;
      colors[innerIdx * 3 + 1] = _tmpC.g * 0.94;
      colors[innerIdx * 3 + 2] = _tmpC.b * 0.94;

      const swayW = clamp01(Math.pow(t, 1.35) * swayMax);
      const strandP = phase + Math.sin(u * Math.PI * 3.0) * 0.35;
      swayArr[outerIdx] = swayW;
      swayArr[innerIdx] = swayW;
      phaseArr[outerIdx] = strandP;
      phaseArr[innerIdx] = strandP;
    }
  }

  // Caras exteriores (winding saliente) y forro interior (winding invertido)
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a00 = r * stride + c;
      const a10 = a00 + 1;
      const a01 = a00 + stride;
      const a11 = a01 + 1;
      indices.push(a00, a01, a10, a10, a01, a11);

      const b00 = shellVerts + a00;
      const b10 = b00 + 1;
      const b01 = b00 + stride;
      const b11 = b01 + 1;
      indices.push(b00, b10, b01, b10, b11, b01);
    }
  }

  // Costura del borde superior, borde inferior festoneado y bordes laterales para volumen cerrado
  for (let c = 0; c < cols; c++) {
    const tA0 = c;
    const tA1 = c + 1;
    const tB0 = shellVerts + tA0;
    const tB1 = shellVerts + tA1;
    indices.push(tA0, tA1, tB0, tA1, tB1, tB0);

    const a0 = rows * stride + c;
    const a1 = a0 + 1;
    const b0 = shellVerts + a0;
    const b1 = b0 + 1;
    indices.push(a0, b0, a1, a1, b0, b1);
  }
  for (let r = 0; r < rows; r++) {
    const lA0 = r * stride;
    const lA1 = lA0 + stride;
    const lB0 = shellVerts + lA0;
    const lB1 = shellVerts + lA1;
    indices.push(lA0, lB0, lA1, lA1, lB0, lB1);

    const rA0 = r * stride + cols;
    const rA1 = rA0 + stride;
    const rB0 = shellVerts + rA0;
    const rB1 = shellVerts + rA1;
    indices.push(rA0, rA1, rB0, rA1, rB1, rB0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aSwayWeight', new THREE.BufferAttribute(swayArr, 1));
  geo.setAttribute('aStrandPhase', new THREE.BufferAttribute(phaseArr, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  ensureOutwardWinding(geo);
  initCharacterVertexAttributes(geo, 0, phase);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Aplica límite radial estricto en cabello corto masculino para garantizar <= maxRadius (0.166m).
 */
function clampHairGeometriesRadius(geometries, maxRadius = 0.132 * 1.26) {
  for (const geo of geometries) {
    const pos = geo.attributes.position;
    if (!pos) continue;
    let changed = false;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const r = Math.hypot(x, y, z);
      if (r > maxRadius) {
        const s = maxRadius / r;
        pos.setXYZ(i, x * s, y * s, z * s);
        changed = true;
      }
    }
    if (changed) {
      pos.needsUpdate = true;
      geo.computeVertexNormals();
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
    }
  }
}

/**
 * Construye el flequillo delantero como una lámina continua delgada (<= 3.8 mm de grosor)
 * ceñida matemáticamente a +6..10 mm sobre la superficie real sampleHeadSurface(),
 * con 5–7 puntas en zigzag anime y sin contorno oscuro (userData.noOutline = true).
 *
 * @param {string} styleId
 * @param {object} [options]
 * @returns {THREE.BufferGeometry}
 */
export function createConformingBangsSheet(styleId = 'princess_imperial_waves', options = {}) {
  const {
    archetype = 'female',
    rootTint = 0xe8cf9c,
    midTint = 0xffffff,
    tipTint = 0xfff6dc
  } = options;

  const p = getHeadParams(archetype);
  const cols = 56;
  const rows = 12;
  const stride = cols + 1;
  const shellVerts = (rows + 1) * stride;
  const vTotal = shellVerts * 2;

  const positions = new Float32Array(vTotal * 3);
  const uvs = new Float32Array(vTotal * 2);
  const colors = new Float32Array(vTotal * 3);
  const swayArr = new Float32Array(vTotal);
  const phaseArr = new Float32Array(vTotal);
  const indices = [];

  _rootCol.set(rootTint);
  _midCol.set(midTint);
  _tipCol.set(tipTint);

  const isMaleStyle = styleId === 'prince_royal_tousled' || styleId === 'court_noble_short' || archetype === 'male';
  const peakCount = styleId === 'court_noble_short' ? 6.0 : BANGS_SHADOW_SPEC.peakCount;
  const angleSpan = BANGS_SHADOW_SPEC.angleSpan;
  const xCoverage = BANGS_SHADOW_SPEC.xCoverageFactor;
  const partBias = styleId === 'princess_imperial_waves'
    ? BANGS_SHADOW_SPEC.partBias
    : styleId === 'prince_royal_tousled'
      ? -0.04
      : styleId === 'court_noble_short'
        ? -0.08
        : 0.0;

  for (let r = 0; r <= rows; r++) {
    const v = r / rows;
    if (v < 0.45) {
      _tmpC.copy(_rootCol).lerp(_midCol, v / 0.45);
    } else {
      _tmpC.copy(_midCol).lerp(_tipCol, (v - 0.45) / 0.55);
    }

    const offset = 0.0060 + 0.0035 * Math.pow(v, 1.15);
    const thickness = 0.0036 * (1.0 - v) + 0.0012 * v;
    const swayW = v <= 0.35 ? 0.0 : clamp01(Math.pow((v - 0.35) / 0.65, 1.35) * 0.16);

    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      const angle = -angleSpan + u * angleSpan * 2.0;
      const uCentered = (u - 0.5) * 2.0; // -1..+1
      const templeDrop = Math.pow(Math.abs(uCentered), 2.2);

      const yTop = (isMaleStyle ? 0.124 : 0.120) - templeDrop * 0.026;

      // 7 puntas en zigzag anime cubriendo todo el ancho de la frente sin forma de ^
      const wavePhase = (u - 0.5 - partBias) * Math.PI * peakCount;
      const tipFactor = Math.pow(Math.abs(Math.sin(wavePhase)), 1.30);
      const asymMod = 0.0022 * Math.sin(u * Math.PI * 3.0 + 0.4);

      let yBottomBase = BANGS_SHADOW_SPEC.yBottomCenter;
      let peakAmp = BANGS_SHADOW_SPEC.peakAmp;
      if (styleId === 'court_updo_bun' || styleId === 'coleta_alta') {
        const centerPart = Math.exp(-Math.pow((u - 0.52) / 0.18, 2));
        yBottomBase = 0.036 + centerPart * 0.018;
        peakAmp = 0.013;
      } else if (styleId === 'court_half_up' || styleId === 'trenza_lateral') {
        yBottomBase = 0.034 + Math.exp(-Math.pow((u - 0.46) / 0.20, 2)) * 0.012;
        peakAmp = 0.014;
      } else if (styleId === 'court_noble_short') {
        yBottomBase = 0.036 + (u - 0.5) * 0.008;
        peakAmp = 0.014;
      }

      const yBottom = Math.max(0.0308, yBottomBase + (1.0 - tipFactor) * peakAmp + asymMod);
      const y = yTop * (1.0 - v) + yBottom * v;

      // X cubre el frente completo hasta las sienes compensando topK * 0.06 del cráneo superior
      const yNorm = Math.min(0.92, Math.max(-0.85, y / (y >= 0 ? p.ryUpper : p.ryLower)));
      const topK = y > 0 ? smoothstep(0.0, 0.85, y / p.ryUpper) : 0.0;
      const xMaxAtY = Math.sqrt(Math.max(0.08, 1.0 - yNorm * yNorm)) * p.rx * (1.0 + topK * 0.06) * xCoverage;
      const x = Math.sin(angle) * xMaxAtY;

      const surf = sampleHeadSurface(x, y, archetype);
      const backZ = surf.z + offset;
      const frontZ = surf.z + offset + thickness;

      const strandShade = 0.93 + 0.07 * Math.cos(wavePhase * 2.0);
      const frontIdx = r * stride + c;
      const backIdx = shellVerts + frontIdx;

      positions[frontIdx * 3] = surf.x;
      positions[frontIdx * 3 + 1] = surf.y;
      positions[frontIdx * 3 + 2] = frontZ;

      positions[backIdx * 3] = surf.x;
      positions[backIdx * 3 + 1] = surf.y;
      positions[backIdx * 3 + 2] = backZ;

      uvs[frontIdx * 2] = u;
      uvs[frontIdx * 2 + 1] = v;
      uvs[backIdx * 2] = u;
      uvs[backIdx * 2 + 1] = v;

      colors[frontIdx * 3] = _tmpC.r * strandShade;
      colors[frontIdx * 3 + 1] = _tmpC.g * strandShade;
      colors[frontIdx * 3 + 2] = _tmpC.b * strandShade;

      colors[backIdx * 3] = _tmpC.r * strandShade * 0.92;
      colors[backIdx * 3 + 1] = _tmpC.g * strandShade * 0.92;
      colors[backIdx * 3 + 2] = _tmpC.b * strandShade * 0.92;

      const ph = u * 2.4;
      swayArr[frontIdx] = swayW;
      swayArr[backIdx] = swayW;
      phaseArr[frontIdx] = ph;
      phaseArr[backIdx] = ph;
    }
  }

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a00 = r * stride + c;
      const a10 = a00 + 1;
      const a01 = a00 + stride;
      const a11 = a01 + 1;
      indices.push(a00, a01, a10, a10, a01, a11);

      const b00 = shellVerts + a00;
      const b10 = b00 + 1;
      const b01 = b00 + stride;
      const b11 = b01 + 1;
      indices.push(b00, b10, b01, b10, b11, b01);
    }
  }

  // Costura limpia de bordes superior, inferior zigzag y sienes
  for (let c = 0; c < cols; c++) {
    const tA0 = c;
    const tA1 = c + 1;
    const tB0 = shellVerts + tA0;
    const tB1 = shellVerts + tA1;
    indices.push(tA0, tA1, tB0, tA1, tB1, tB0);

    const a0 = rows * stride + c;
    const a1 = a0 + 1;
    const b0 = shellVerts + a0;
    const b1 = b0 + 1;
    indices.push(a0, b0, a1, a1, b0, b1);
  }
  for (let r = 0; r < rows; r++) {
    const lA0 = r * stride;
    const lA1 = lA0 + stride;
    const lB0 = shellVerts + lA0;
    const lB1 = shellVerts + lA1;
    indices.push(lA0, lB0, lA1, lA1, lB0, lB1);

    const rA0 = r * stride + cols;
    const rA1 = rA0 + stride;
    const rB0 = shellVerts + rA0;
    const rB1 = shellVerts + rA1;
    indices.push(rA0, rA1, rB0, rA1, rB1, rB0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aSwayWeight', new THREE.BufferAttribute(swayArr, 1));
  geo.setAttribute('aStrandPhase', new THREE.BufferAttribute(phaseArr, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  ensureOutwardWinding(geo);
  initCharacterVertexAttributes(geo, 0, 0.25);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  geo.userData.isBangsSheet = true;
  return geo;
}

/**
 * Construye un sistema completo de cabello volumétrico cohesivo (lámina frontal ceñida sin contorno,
 * mantos continuos traseros y mechones laterales ceñidos a sampleHeadSurface).
 * Soporta los 5 estilos del catálogo + variantes de la Biblia de Arte.
 *
 * @param {string} styleId
 * @param {object} [options]
 * @returns {{ group: THREE.Group, crownAnchorY: number, geometries: THREE.BufferGeometry[] }}
 */
export function buildVolumetricHair(styleId = 'princess_imperial_waves', options = {}) {
  const {
    materials = {},
    isMale = false
  } = options;

  const archetype = isMale ? 'male' : 'female';
  const hairMat = materials.hair;
  const goldMat = materials.roseGold || materials.hair;
  const gemMat = materials.crystal || materials.roseGold || materials.hair;
  const ribbonMat = materials.secondary || materials.roseGold || materials.hair;

  const group = new THREE.Group();
  const geometries = [];
  const addMesh = (geo, mat = hairMat, swayGroup = false) => {
    geometries.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = mat !== gemMat;
    mesh.receiveShadow = true;
    if (swayGroup) mesh.userData.isLongHair = true;
    group.add(mesh);
    return mesh;
  };

  // Gradiente luminoso raíz cálida -> cuerpo -> puntas sedosas (luminancia mínima >= 0.78)
  const rootTint = 0xe8cf9c;
  const midTint = 0xffffff;
  const tipTint = 0xfff6dc;

  // Normaliza alias entre Biblia de Arte y CatalogData
  let normalized = styleId;
  if (normalized === 'melena_ondulada') normalized = 'princess_imperial_waves';
  if (normalized === 'principe_tupe' || (isMale && normalized !== 'court_noble_short')) {
    if (normalized !== 'court_noble_short') normalized = 'prince_royal_tousled';
  }
  if (normalized === 'recogido_mono') normalized = 'court_updo_bun';
  if (normalized === 'media_melena') normalized = 'court_half_up';

  addMesh(createScalpCapGeometry(isMale, rootTint, midTint), hairMat);

  const addConformingBangs = () => {
    const bangsGeo = createConformingBangsSheet(normalized, {
      archetype,
      rootTint,
      midTint,
      tipTint
    });
    const bangsMesh = addMesh(bangsGeo, hairMat, false);
    bangsMesh.name = 'hair_bangs_sheet';
    bangsMesh.userData.noOutline = true;
    bangsMesh.userData.isBangsSheet = true;
    return bangsMesh;
  };

  const strand = (pts, w0, w1, thick0, thick1, segs, swayMax, phase, outHint = null) => {
    const geo = createHairStrandGeometry(
      pts,
      (t) => w0 * (1 - t) + w1 * t,
      (t) => thick0 * (1 - t) + thick1 * t,
      { segments: segs, swayMax, phase, rootTint, midTint, tipTint, outwardHint: outHint }
    );
    return addMesh(geo, hairMat, swayMax > 0.4);
  };

  const surfacePt = (x, y, outGap = 0.008) => {
    const s = sampleHeadSurface(x, y, archetype);
    return [s.x + s.nx * outGap, y, s.z + s.nz * outGap];
  };

  const scalpParams = SCALP_CAP_PARAMS[archetype];
  const crownAnchorY = scalpParams.ry + scalpParams.yOffset;

  if (normalized === 'prince_royal_tousled' || normalized === 'court_noble_short') {
    // Nuca continua ceñida al cráneo para evitar huecos traseros
    addMesh(
      createHairMantleGeometry({
        cols: 20,
        rows: 10,
        yTop: 0.092,
        yBot: -0.090,
        spanAngle: Math.PI * 1.04,
        flareX: 0.008,
        flareZ: 0.008,
        swayMax: 0.14,
        phase: 0.2,
        rootTint,
        midTint,
        tipTint
      }),
      hairMat
    );

    // Flequillo delantero en lámina continua ceñida (+6-10 mm, <= 3.6 mm grosor, sin contorno)
    addConformingBangs();

    // 4 cuñas superiores/posteriores en S suave desde la coronilla hacia los laterales y nuca
    const crownWedges = [
      { a: -0.78, w0: 0.036, w1: 0.009, swayX: -0.014 },
      { a: -0.26, w0: 0.040, w1: 0.009, swayX: -0.008 },
      { a: 0.26, w0: 0.040, w1: 0.009, swayX: 0.008 },
      { a: 0.78, w0: 0.036, w1: 0.009, swayX: 0.014 }
    ];
    for (let i = 0; i < crownWedges.length; i++) {
      const cw = crownWedges[i];
      const sx = Math.sin(cw.a);
      const cz = -Math.cos(cw.a * 0.60);
      strand(
        [
          [sx * 0.044, 0.152, 0.004],
          [sx * 0.098 + cw.swayX * 0.4, 0.132, cz * 0.082],
          [sx * 0.122 - cw.swayX * 0.3, 0.062, cz * 0.126],
          [sx * 0.114 + cw.swayX, -0.036, cz * 0.128]
        ],
        cw.w0,
        cw.w1,
        0.011,
        0.004,
        14,
        0.18,
        2.4 + i * 0.65,
        [sx * 0.65, 0.42, cz * 0.65]
      );
    }

    // 2 patillas despejadas fuera de la mejilla (|x| >= 0.098 en y ∈ [-0.06, +0.03])
    for (const s of [-1, 1]) {
      strand(
        [
          surfacePt(s * 0.112, 0.058, 0.012),
          surfacePt(s * 0.116, 0.006, 0.012),
          surfacePt(s * 0.108, -0.046, 0.014)
        ],
        0.015,
        0.005,
        0.0065,
        0.0025,
        10,
        0.14,
        s * 1.3,
        [s * 0.94, 0.0, 0.34]
      );
    }

    // Límite radial estricto en mechones masculinos respetando el nuevo casco anime
    clampHairGeometriesRadius(geometries, 0.1658);
    return { group, crownAnchorY, scalpParams, geometries };
  }

  // Flequillo delantero ceñido común para todos los peinados femeninos
  addConformingBangs();

  // Mechones de sien despejados fuera de las mejillas (|x| >= 0.098 en y ∈ [-0.06, +0.03])
  const templeLocks = () => {
    for (const s of [-1, 1]) {
      strand(
        [
          surfacePt(s * 0.108, 0.060, 0.012),
          surfacePt(s * 0.112, 0.000, 0.012),
          surfacePt(s * 0.104, -0.050, 0.014),
          [s * 0.106, -0.105, 0.034]
        ],
        0.015,
        0.005,
        0.0065,
        0.0025,
        12,
        0.24,
        s * 0.95,
        [s * 0.94, 0.0, 0.34]
      );
    }
  };

  // Casco capilar (0) + lámina de flequillo (1) + manto trasero arriba (y >= -0.02)
  // Ahora los mechones traseros mantienen ancho ceñido en la zona craneal (y > -0.10) y florecen bajo los hombros
  if (normalized === 'princess_imperial_waves') {
    // 1. Manto trasero base continuo limpio y ceñido al nuevo casco (rx=0.130)
    addMesh(
      createHairMantleGeometry({
        cols: 34,
        rows: 22,
        yTop: 0.098,
        yBot: -0.58,
        spanAngle: Math.PI * 1.10,
        flareX: 0.072,
        flareZ: 0.050,
        swayMax: 0.92,
        phase: 0.4,
        rootTint,
        midTint,
        tipTint
      }),
      hairMat,
      true
    );

    templeLocks();

    // 2. 2 mechones laterales en S (izq/der) rodeando por fuera la mejilla (x = ±0.110..0.126, w <= 0.017 en cara)
    for (const s of [-1, 1]) {
      const sideLockGeo = createHairStrandGeometry(
        [
          surfacePt(s * 0.110, 0.058, 0.013),
          [s * 0.124, -0.028, 0.020],
          [s * 0.130, -0.188, 0.094],
          [s * 0.156, -0.352, 0.114],
          [s * 0.136, -0.502, 0.100]
        ],
        (t) => {
          if (t < 0.28) return 0.015;
          if (t < 0.52) return 0.015 + ((t - 0.28) / 0.24) * 0.013;
          return 0.028 * (1.0 - ((t - 0.52) / 0.48) * 0.75);
        },
        (t) => 0.0085 * (1.0 - t) + 0.004 * t,
        {
          segments: 20,
          swayMax: 0.85,
          phase: 1.3 * s,
          rootTint,
          midTint,
          tipTint,
          outwardHint: [s * 0.90, 0.04, 0.43]
        }
      );
      addMesh(sideLockGeo, hairMat, true);
    }

    // 3. 8 mechones traseros grandes en S en cascada elegante hasta debajo de la cintura (yBot ~ -0.60)
    const backStrandCount = 8;
    const spanAngle = Math.PI * 1.10;
    const flareX = 0.074;
    const flareZ = 0.052;
    const tNodes = [0.04, 0.28, 0.54, 0.78, 1.0];

    for (let i = 0; i < backStrandCount; i++) {
      const u = (i + 0.5) / backStrandCount;
      const ang = Math.PI + (u - 0.5) * spanAngle * 0.92;
      const sx = Math.sin(ang);
      const sz = Math.cos(ang);
      const sideArch = 1.0 - 0.16 * Math.pow(2.0 * u - 1.0, 2.0);
      const offsetOut = 0.007 + (i % 2) * 0.002;
      const pts = [];

      for (let k = 0; k < tNodes.length; k++) {
        const t = tNodes[k];
        const rx = 0.120 + smoothstep(0.32, 0.76, t) * (flareX * 0.62) + smoothstep(0.64, 1.0, t) * (flareX * 0.38);
        const rz = 0.128 + smoothstep(0.28, 0.80, t) * flareZ;
        const zBias = -0.006 - smoothstep(0.08, 0.95, t) * 0.052;
        const sWaveZ = Math.sin(t * Math.PI * 2.2 - 0.35) * 0.026 * smoothstep(0.06, 0.92, t);
        const sWaveX = Math.sin(t * Math.PI * 1.9 + (i % 2) * 0.30) * 0.010 * smoothstep(0.30, 0.95, t) * Math.sin(u * Math.PI);
        const y = 0.098 + (-0.605 - 0.098) * t * sideArch;
        pts.push([
          sx * (rx + offsetOut) + sWaveX,
          y,
          sz * (rz + offsetOut) + zBias + sWaveZ
        ]);
      }

      const w0 = i === 3 || i === 4 ? 0.048 : (i === 2 || i === 5 ? 0.042 : 0.022);
      const w1 = i % 2 === 0 ? 0.007 : 0.008;
      strand(
        pts,
        w0,
        w1,
        0.014,
        0.004,
        22,
        0.95,
        0.4 + i * 0.68,
        [sx, 0.06, sz]
      );
    }

    return { group, crownAnchorY, scalpParams, geometries };
  }

  if (normalized === 'court_updo_bun') {
    templeLocks();

    // Base trasera continua barrida hacia el moño alto (sin huecos en nuca)
    addMesh(
      createHairMantleGeometry({
        cols: 24,
        rows: 10,
        yTop: 0.098,
        yBot: -0.070,
        spanAngle: Math.PI * 1.06,
        flareX: 0.008,
        flareZ: 0.008,
        swayMax: 0.10,
        phase: 0.1,
        rootTint,
        midTint,
        tipTint
      }),
      hairMat
    );

    // Barridos laterales ceñidos subiendo hacia el moño por fuera de la mejilla
    for (const s of [-1, 1]) {
      strand(
        [
          surfacePt(s * 0.112, 0.062, 0.012),
          [s * 0.108, 0.112, -0.058],
          [s * 0.036, 0.158, -0.098]
        ],
        0.034,
        0.015,
        0.012,
        0.006,
        12,
        0.05,
        2.0 + s,
        [s * 0.65, 0.55, -0.52]
      );
    }

    // Núcleo sólido del moño alto + 6 cintas anchas limpias envolventes para lineart
    const bunGeo = new THREE.SphereGeometry(0.066, 22, 16);
    bunGeo.scale(1.04, 0.88, 1.0);
    bunGeo.translate(0, 0.180, -0.098);
    const bunPos = bunGeo.attributes.position;
    const bunCol = new Float32Array(bunPos.count * 3);
    _rootCol.set(rootTint);
    _midCol.set(midTint);
    for (let i = 0; i < bunPos.count; i++) {
      const k = smoothstep(0.12, 0.24, bunPos.getY(i));
      _tmpC.copy(_rootCol).lerp(_midCol, 0.35 + k * 0.65);
      bunCol[i * 3] = _tmpC.r;
      bunCol[i * 3 + 1] = _tmpC.g;
      bunCol[i * 3 + 2] = _tmpC.b;
    }
    bunGeo.setAttribute('color', new THREE.BufferAttribute(bunCol, 3));
    bunGeo.computeVertexNormals();
    ensureOutwardWinding(bunGeo);
    initCharacterVertexAttributes(bunGeo, 0.04, 0);
    addMesh(bunGeo, hairMat);

    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TAU;
      const r0 = 0.056;
      const r1 = 0.070;
      strand(
        [
          [Math.cos(a) * r0, 0.142, -0.098 + Math.sin(a) * r0],
          [Math.cos(a + 0.85) * r1, 0.180, -0.098 + Math.sin(a + 0.85) * r1],
          [Math.cos(a + 1.75) * r0 * 0.78, 0.216, -0.098 + Math.sin(a + 1.75) * r0 * 0.78],
          [Math.cos(a + 2.55) * 0.024, 0.228, -0.098 + Math.sin(a + 2.55) * 0.024]
        ],
        0.040,
        0.014,
        0.013,
        0.006,
        12,
        0.06,
        k * 1.04,
        [Math.cos(a + 0.9), 0.35, Math.sin(a + 0.9)]
      );
    }

    const bunRing = addMesh(new THREE.TorusGeometry(0.068, 0.007, 8, 22), goldMat);
    bunRing.position.set(0, 0.153, -0.098);
    bunRing.rotation.x = Math.PI / 2;
    const pin = addMesh(new THREE.OctahedronGeometry(0.017, 0), gemMat);
    pin.position.set(0.068, 0.196, -0.115);
    return { group, crownAnchorY, scalpParams, geometries };
  }

  if (normalized === 'court_half_up') {
    templeLocks();

    // Cascada continua a media espalda
    addMesh(
      createHairMantleGeometry({
        cols: 34,
        rows: 22,
        yTop: 0.096,
        yBot: -0.34,
        spanAngle: Math.PI * 1.06,
        flareX: 0.048,
        flareZ: 0.040,
        swayMax: 0.74,
        phase: 0.3,
        rootTint,
        midTint,
        tipTint
      }),
      hairMat,
      true
    );

    // Bandas laterales semirrecogidas hacia atrás + mechones frontales en S fuera de mejillas
    for (const s of [-1, 1]) {
      strand(
        [
          surfacePt(s * 0.112, 0.062, 0.012),
          [s * 0.132, 0.036, -0.056],
          [s * 0.064, 0.018, -0.146],
          [0, 0.012, -0.160]
        ],
        0.032,
        0.014,
        0.012,
        0.006,
        12,
        0.12,
        s * 1.1,
        [s * 0.55, 0.25, -0.78]
      );
      const halfSideGeo = createHairStrandGeometry(
        [
          surfacePt(s * 0.110, 0.054, 0.013),
          [s * 0.124, -0.032, 0.018],
          [s * 0.128, -0.132, 0.068],
          [s * 0.136, -0.212, 0.068]
        ],
        (t) => (t < 0.35 ? 0.016 : 0.016 + (t - 0.35) * 0.014) * (1.0 - Math.pow(t, 2.2) * 0.65),
        (t) => 0.0085 * (1.0 - t) + 0.004 * t,
        {
          segments: 14,
          swayMax: 0.60,
          phase: 2.4 + s,
          rootTint,
          midTint,
          tipTint,
          outwardHint: [s * 0.90, 0.04, 0.43]
        }
      );
      addMesh(halfSideGeo, hairMat, true);
    }

    // 5 mechones anchos limpios en S sobre la cascada trasera
    for (let i = 0; i < 5; i++) {
      const u = (i + 0.5) / 5;
      const ang = Math.PI + (u - 0.5) * Math.PI * 0.84;
      const sx = Math.sin(ang);
      const sz = Math.cos(ang);
      const wave = Math.sin(i * 1.7) * 0.016;
      strand(
        [
          [sx * 0.134, 0.058, sz * 0.136 - 0.008],
          [sx * 0.150, -0.065, sz * 0.154 - 0.018],
          [sx * 0.164 + wave, -0.205, sz * 0.170 - 0.030],
          [sx * 0.158 - wave * 0.6, -0.335, sz * 0.164 - 0.036]
        ],
        0.048,
        0.009,
        0.013,
        0.004,
        16,
        0.74,
        i * 0.61,
        [sx, 0.05, sz]
      );
    }

    const bow = addMesh(new THREE.TorusGeometry(0.024, 0.006, 8, 16), ribbonMat);
    bow.position.set(0, 0.014, -0.162);
    bow.scale.set(1.3, 0.75, 0.8);
    const jewel = addMesh(new THREE.OctahedronGeometry(0.016, 0), gemMat);
    jewel.position.set(0, 0.014, -0.170);
    return { group, crownAnchorY, scalpParams, geometries };
  }

  if (normalized === 'coleta_alta') {
    templeLocks();

    // Base trasera continua barrida hacia la coleta alta
    addMesh(
      createHairMantleGeometry({
        cols: 24,
        rows: 10,
        yTop: 0.098,
        yBot: -0.072,
        spanAngle: Math.PI * 1.06,
        flareX: 0.008,
        flareZ: 0.008,
        swayMax: 0.12,
        phase: 0.15,
        rootTint,
        midTint,
        tipTint
      }),
      hairMat
    );

    const claspRing = addMesh(new THREE.TorusGeometry(0.034, 0.010, 8, 18), goldMat);
    claspRing.position.set(0, 0.118, -0.134);
    claspRing.rotation.x = 0.65;
    const claspGem = addMesh(new THREE.OctahedronGeometry(0.016, 0), gemMat);
    claspGem.position.set(0, 0.132, -0.160);

    // 8 mechones anchos limpios en S formando la cascada de la coleta alta
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      const sx = Math.cos(a) * 0.026;
      const sy = Math.sin(a) * 0.022;
      const outX = Math.cos(a) * 0.084;
      const outZ = -0.205 - Math.abs(Math.sin(a)) * 0.028;
      strand(
        [
          [sx * 0.5, 0.122 + sy * 0.4, -0.132],
          [outX * 0.65, 0.088 + sy * 0.7, outZ],
          [outX * 1.06, -0.115, outZ - 0.026],
          [outX * 0.84, -0.325, outZ + 0.016],
          [outX * 0.62, -0.480, outZ + 0.024]
        ],
        0.046,
        0.009,
        0.014,
        0.004,
        18,
        0.96,
        i * 0.78,
        [Math.cos(a) * 0.65, 0.15, -0.75]
      );
    }
    return { group, crownAnchorY, scalpParams, geometries };
  }

  // 'trenza_lateral'
  templeLocks();
  addMesh(
    createHairMantleGeometry({
      cols: 24,
      rows: 10,
      yTop: 0.098,
      yBot: -0.092,
      spanAngle: Math.PI * 1.06,
      flareX: 0.010,
      flareZ: 0.010,
      swayMax: 0.16,
      phase: 0.2,
      rootTint,
      midTint,
      tipTint
    }),
    hairMat
  );

  for (let i = 0; i < 4; i++) {
    const u = i / 3;
    const ang = Math.PI * (0.64 + u * 0.72);
    const sx = Math.sin(ang);
    const sz = Math.cos(ang);
    strand(
      [
        [sx * 0.122, 0.068, sz * 0.126 - 0.008],
        [sx * 0.132 + 0.036, -0.025, sz * 0.136 - 0.010],
        [0.108 + u * 0.024, -0.105, -0.020 + u * 0.050]
      ],
      0.044,
      0.018,
      0.013,
      0.006,
      12,
      0.16,
      i * 0.85,
      [sx * 0.5 + 0.4, 0.1, sz * 0.6]
    );
  }

  // Trenza en 3 ramales anchos entrelazados en S sobre el hombro (+X)
  for (let b = 0; b < 3; b++) {
    const phaseOff = (b / 3) * TAU;
    const pts = [];
    for (let k = 0; k <= 8; k++) {
      const t = k / 8;
      pts.push([
        0.126 + Math.sin(t * 10.5 + phaseOff) * 0.019 * (1 - t * 0.45),
        -0.105 - t * 0.36,
        0.046 + Math.cos(t * 10.5 + phaseOff) * 0.015 * (1 - t * 0.45) + Math.sin(t * Math.PI) * 0.030
      ]);
    }
    strand(pts, 0.034, 0.008, 0.013, 0.004, 18, 0.74, b * 1.9, [0.65, 0.05, 0.75]);
  }
  const braidTie = addMesh(new THREE.TorusGeometry(0.020, 0.006, 8, 14), goldMat);
  braidTie.position.set(0.128, -0.395, 0.050);
  braidTie.rotation.x = Math.PI / 2;
  const braidGem = addMesh(new THREE.OctahedronGeometry(0.013, 0), gemMat);
  braidGem.position.set(0.128, -0.395, 0.070);
  return { group, crownAnchorY, scalpParams, geometries };
}

/**
 * Construye una tiara fina de oro rosa y cristales ceñida a +4 mm sobre la superficie real
 * del casco capilar activo (sampleScalpCapSurface), o corona imperial esculpida.
 */
export function buildRoyalHeadpiece(type = 'tiara', materials = {}, options = {}) {
  const goldMat = materials.roseGold;
  const gemMat = materials.crystal;
  const geometries = [];
  const track = options.track || ((g) => { geometries.push(g); return g; });
  const scalpParams = options.scalpParams || SCALP_CAP_PARAMS[options.archetype === 'male' ? 'male' : 'female'];
  const anchorOffsetY = options.localToCrownAnchor
    ? (options.crownAnchorY ?? (scalpParams.ry + scalpParams.yOffset))
    : 0.0;
  const group = new THREE.Group();

  const capPt = (x, z, gap = 0.004) => {
    const s = sampleScalpCapSurface(x, z, scalpParams);
    return {
      pos: new THREE.Vector3(
        s.x + s.nx * gap,
        s.y + s.ny * gap - anchorOffsetY,
        s.z + s.nz * gap
      ),
      surf: s
    };
  };

  if (type === 'tiara') {
    const bandSamples = [];
    const bandPoints = [];
    const bandCount = 8;
    for (let i = 0; i <= bandCount; i++) {
      const t = (i / bandCount) * 2.0 - 1.0;
      const ang = t * 1.48;
      const tx = Math.sin(ang) * (scalpParams.rx * 0.85);
      const tz = Math.cos(ang) * (scalpParams.rzFront * 0.54) + (scalpParams.zOffset ?? -0.004);
      const pt = capPt(tx, tz, 0.004);
      bandSamples.push(pt);
      bandPoints.push(pt.pos);
    }

    const bandCurve = new THREE.CatmullRomCurve3(bandPoints, false, 'centripetal');
    const bandMesh = new THREE.Mesh(track(new THREE.TubeGeometry(bandCurve, 32, 0.0038, 8, false)), goldMat);
    bandMesh.name = 'tiara_band';
    group.add(bandMesh);
    group.userData.bandPoints = bandPoints;

    // 5 arcos de filigrana bajos y proporcionados anclados directamente al aro
    const archSpecs = [
      { t0: -0.72, t1: -0.40, h: 0.009 },
      { t0: -0.42, t1: -0.14, h: 0.015 },
      { t0: -0.16, t1: 0.16, h: 0.022 },
      { t0: 0.14, t1: 0.42, h: 0.015 },
      { t0: 0.40, t1: 0.72, h: 0.009 }
    ];
    for (const a of archSpecs) {
      const tm = (a.t0 + a.t1) * 0.5;
      const p0 = bandCurve.getPointAt((a.t0 + 1.0) * 0.5);
      const pm = bandCurve.getPointAt((tm + 1.0) * 0.5);
      const p1 = bandCurve.getPointAt((a.t1 + 1.0) * 0.5);
      const arcCurve = new THREE.CatmullRomCurve3([
        p0,
        new THREE.Vector3(pm.x, pm.y + a.h, pm.z + 0.003),
        p1
      ]);
      group.add(new THREE.Mesh(track(new THREE.TubeGeometry(arcCurve, 14, 0.0028, 6, false)), goldMat));
    }

    // Gema central compacta (+1.8 cm sobre el punto central del aro) y 4 cristales laterales
    const centerPt = bandCurve.getPointAt(0.5);
    const centerGem = new THREE.Mesh(track(new THREE.OctahedronGeometry(0.013, 1)), gemMat);
    centerGem.scale.set(0.72, 1.22, 0.55);
    centerGem.position.set(centerPt.x, centerPt.y + 0.018, centerPt.z + 0.003);
    group.add(centerGem);

    const sideGeo = track(new THREE.OctahedronGeometry(0.0085, 0));
    for (const s of [-1, 1]) {
      const p1 = bandCurve.getPointAt(0.5 + s * 0.14);
      const g1 = new THREE.Mesh(sideGeo, gemMat);
      g1.position.set(p1.x, p1.y + 0.013, p1.z + 0.002);
      const p2 = bandCurve.getPointAt(0.5 + s * 0.28);
      const g2 = new THREE.Mesh(sideGeo, gemMat);
      g2.scale.setScalar(0.78);
      g2.position.set(p2.x, p2.y + 0.008, p2.z + 0.001);
      group.add(g1, g2);
    }
    return { group, geometries };
  }

  // Corona Imperial ceñida a +4 mm sobre la bóveda del casco capilar activo
  const rimPts = [];
  const zOff = scalpParams.zOffset ?? -0.004;
  const ringRx = scalpParams.rx * 0.68;
  const ringRz = scalpParams.rzBack * 0.68;
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * TAU;
    const pt = capPt(Math.sin(a) * ringRx, Math.cos(a) * ringRz + zOff, 0.004);
    rimPts.push(pt.pos);
  }
  const rimCurve = new THREE.CatmullRomCurve3(rimPts, true);
  const baseBand = new THREE.Mesh(track(new THREE.TubeGeometry(rimCurve, 32, 0.006, 8, true)), goldMat);
  baseBand.name = 'corona_band';
  group.add(baseBand);
  group.userData.bandPoints = rimPts;

  const gemGeo = track(new THREE.OctahedronGeometry(0.011, 0));
  for (let i = 0; i < 6; i++) {
    const u0 = ((i - 0.36) / 6 + 1.0) % 1.0;
    const um = i / 6;
    const u1 = (i + 0.36) / 6 % 1.0;
    const p0 = rimCurve.getPointAt(u0);
    const pm = rimCurve.getPointAt(um);
    const p1 = rimCurve.getPointAt(u1);
    const arch = new THREE.CatmullRomCurve3([
      p0,
      new THREE.Vector3(pm.x * 1.04, pm.y + 0.034, pm.z * 1.04),
      p1
    ]);
    group.add(new THREE.Mesh(track(new THREE.TubeGeometry(arch, 12, 0.0034, 6, false)), goldMat));
    const gem = new THREE.Mesh(gemGeo, gemMat);
    gem.position.set(pm.x * 1.04, pm.y + 0.040, pm.z * 1.04);
    group.add(gem);
  }
  return { group, geometries };
}

/**
 * Construye los 5 accesorios acoplables 3D (tiara, corona, gafas, bolso, cetro)
 * compatibles con el catálogo y CharacterRig.
 */
export function buildStylizedAccessories(pivots, materials, track, options = {}) {
  const nodes = {};
  const headVisual = pivots.headVisual || pivots.head;
  const crownAnchor = pivots.crownAnchor || headVisual;
  const leftForearm = pivots.forearmL;
  const rightForearm = pivots.forearmR;
  const includeHeadpieces = options.includeHeadpieces !== false;

  if (includeHeadpieces) {
    const archetype = options.archetype || (options.isMale ? 'male' : 'female');
    const scalpParams = options.scalpParams || SCALP_CAP_PARAMS[archetype];
    const crownAnchorY = options.crownAnchorY ?? (scalpParams.ry + scalpParams.yOffset);
    if (pivots.crownAnchor) {
      pivots.crownAnchor.position.y = crownAnchorY;
    }

    const tiaraRes = buildRoyalHeadpiece('tiara', materials, {
      track,
      scalpParams,
      archetype,
      crownAnchorY,
      localToCrownAnchor: Boolean(pivots.crownAnchor)
    });
    crownAnchor.add(tiaraRes.group);
    nodes.tiara = tiaraRes.group;

    const coronaRes = buildRoyalHeadpiece('corona', materials, {
      track,
      scalpParams,
      archetype,
      crownAnchorY,
      localToCrownAnchor: Boolean(pivots.crownAnchor)
    });
    crownAnchor.add(coronaRes.group);
    nodes.corona = coronaRes.group;
  }

  // Gafas Chic con montura oro rosa curvada ceñida al nuevo plano frontal (z ~ 0.099-0.105)
  const gafas = new THREE.Group();
  const frameGeo = track(new THREE.TorusGeometry(0.027, 0.0042, 8, 20));
  const lensGeo = track(new THREE.CylinderGeometry(0.025, 0.025, 0.004, 16));
  for (const s of [-1, 1]) {
    const lens = new THREE.Mesh(lensGeo, materials.dark);
    lens.rotation.x = Math.PI / 2;
    lens.scale.set(1.18, 1, 0.82);
    lens.position.set(s * 0.041, -0.002, 0.099);
    const frame = new THREE.Mesh(frameGeo, materials.roseGold);
    frame.scale.set(1.18, 0.82, 1);
    frame.position.set(s * 0.041, -0.002, 0.101);
    gafas.add(lens, frame);
  }
  const bridgeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.012, 0.004, 0.103),
    new THREE.Vector3(0, 0.008, 0.105),
    new THREE.Vector3(0.012, 0.004, 0.103)
  ]);
  gafas.add(new THREE.Mesh(track(new THREE.TubeGeometry(bridgeCurve, 8, 0.0032, 6, false)), materials.roseGold));
  headVisual.add(gafas);
  nodes.gafas = gafas;

  // Bolso de Mano Imperial (en mano izquierda)
  const bolso = new THREE.Group();
  const bagGeo = track(new THREE.BoxGeometry(0.125, 0.098, 0.056));
  const bag = new THREE.Mesh(bagGeo, materials.roseGold);
  bag.position.set(0.016, -0.32, 0.018);
  bag.castShadow = true;
  const clasp = new THREE.Mesh(track(new THREE.OctahedronGeometry(0.015, 0)), materials.crystal);
  clasp.position.set(0.016, -0.295, 0.048);
  const strap = new THREE.Mesh(track(new THREE.TorusGeometry(0.042, 0.006, 6, 14, Math.PI)), materials.roseGold);
  strap.position.set(0.016, -0.272, 0.018);
  bolso.add(bag, clasp, strap);
  leftForearm.add(bolso);
  nodes.bolso = bolso;

  // Cetro Estelar (en mano derecha)
  const cetro = new THREE.Group();
  const rodCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.008, -0.34, -0.14),
    new THREE.Vector3(-0.008, -0.24, 0.16),
    new THREE.Vector3(-0.008, -0.12, 0.46)
  ]);
  const rod = new THREE.Mesh(track(new THREE.TubeGeometry(rodCurve, 14, 0.010, 8, false)), materials.roseGold);
  rod.castShadow = true;
  const halo = new THREE.Mesh(track(new THREE.TorusGeometry(0.068, 0.007, 8, 22)), materials.roseGold);
  halo.position.set(-0.008, -0.105, 0.485);
  const star = new THREE.Mesh(track(new THREE.OctahedronGeometry(0.048, 0)), materials.crystal);
  star.position.set(-0.008, -0.105, 0.485);
  cetro.add(rod, halo, star);
  rightForearm.add(cetro);
  nodes.cetro = cetro;

  return nodes;
}
