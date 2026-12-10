import * as THREE from 'three';
import { GraphicsSync } from '../core/Engine.js';
import { getCharacterSwayGLSL } from './CharacterShader.js';

const _neutralVec3 = new THREE.Vector3(0, 0, 0);
const _tmpColor = new THREE.Color();
const _tmpHSL = { h: 0, s: 0, l: 0 };

/**
 * Paleta de contornos anime coloreados por preset de material (nunca negro puro #000000).
 */
export const OUTLINE_PALETTE = Object.freeze({
  skin: 0x6e3b38,
  face: 0x6e3b38,
  hair: 0x6b451f,
  hairDark: 0x1e141c,
  silk: 0x782b4c,
  velvet: 0x0a1229,
  goldFiligree: 0x5c3a12,
  crystalGem: 0x5a2450
});

export const BASE_THICKNESS = Object.freeze({
  face: 0.0022,
  skin: 0.0024,
  goldFiligree: 0.0030,
  crystalGem: 0.0030,
  silk: 0.0044,
  velvet: 0.0044,
  hair: 0.0024,
  hairDark: 0.0024
});

const WARM_SHIFT_PRESETS = new Set(['skin', 'face', 'hair', 'goldFiligree']);

function getMotionRef(motionUniforms) {
  if (motionUniforms) return motionUniforms;
  return {
    uMoveVel: { value: _neutralVec3 },
    uSwayAmp: { value: 0.12 },
    uTurnVel: { value: 0.0 },
    uRideFactor: { value: 0.0 }
  };
}

function lerpHue(h, targetH, t) {
  let d = targetH - h;
  if (d > 0.5) d -= 1.0;
  if (d < -0.5) d += 1.0;
  return (h + d * t + 1.0) % 1.0;
}

/**
 * Deriva un color de contorno anime a partir de un color base:
 * oscurece luminancia ~32% (mínimo 0.08), sube saturación +15% y desplaza el matiz
 * sutilmente hacia cálido (piel/pelo/oro) o violeta (sedas/terciopelo/gemas).
 *
 * @param {number|string|THREE.Color} baseHex
 * @param {string} [preset='silk']
 * @param {THREE.Color|null} [outColor=null]
 * @returns {THREE.Color}
 */
export function deriveOutlineColor(baseHex, preset = 'silk', outColor = null) {
  const target = outColor || _tmpColor;
  if (baseHex && baseHex.isColor) {
    target.copy(baseHex);
  } else {
    target.set(baseHex ?? OUTLINE_PALETTE[preset] ?? OUTLINE_PALETTE.silk);
  }

  target.getHSL(_tmpHSL);
  const l = Math.max(0.08, _tmpHSL.l * 0.68);
  const s = Math.min(1.0, _tmpHSL.s * 1.15);
  const isWarm = WARM_SHIFT_PRESETS.has(preset);
  const targetHue = isWarm ? 0.04 : 0.81;
  const h = lerpHue(_tmpHSL.h, targetHue, isWarm ? 0.12 : 0.14);

  target.setHSL(h, s, l);
  return target;
}

/**
 * Calcula y cachea en `geometry.attributes.aOutlineNormal` normales promediadas por
 * posición cuantizada para extrusión de contorno sin grietas en aristas duras (0 GC/frame).
 * En geometrías de cabeza reutiliza `aSmoothNormal` si está disponible.
 *
 * @param {THREE.BufferGeometry} geometry
 * @returns {THREE.BufferGeometry}
 */
export function computeSmoothOutlineNormals(geometry) {
  if (!geometry || !geometry.attributes?.position) return geometry;
  if (geometry.attributes.aOutlineNormal) return geometry;

  const posAttr = geometry.attributes.position;
  const count = posAttr.count;

  if (geometry.userData?.isHeadGeometry && geometry.attributes.aSmoothNormal) {
    const smoothAttr = geometry.attributes.aSmoothNormal;
    if (smoothAttr.isInterleavedBufferAttribute) {
      const copied = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        copied[i3] = smoothAttr.getX(i);
        copied[i3 + 1] = smoothAttr.getY(i);
        copied[i3 + 2] = smoothAttr.getZ(i);
      }
      geometry.setAttribute('aOutlineNormal', new THREE.BufferAttribute(copied, 3));
    } else {
      geometry.setAttribute(
        'aOutlineNormal',
        new THREE.BufferAttribute(new Float32Array(smoothAttr.array), 3)
      );
    }
    return geometry;
  }

  if (!geometry.attributes.normal) {
    geometry.computeVertexNormals();
  }
  const normAttr = geometry.attributes.normal;

  const sumBuf = new Float32Array(count * 3);
  const vertSlot = new Int32Array(count);
  const keyToSlot = new Map();
  let nextSlot = 0;

  for (let i = 0; i < count; i++) {
    const qx = Math.round(posAttr.getX(i) * 1e4);
    const qy = Math.round(posAttr.getY(i) * 1e4);
    const qz = Math.round(posAttr.getZ(i) * 1e4);
    const key = `${qx},${qy},${qz}`;
    let slot = keyToSlot.get(key);
    if (slot === undefined) {
      slot = nextSlot++;
      keyToSlot.set(key, slot);
    }
    vertSlot[i] = slot;
    const s3 = slot * 3;
    sumBuf[s3] += normAttr.getX(i);
    sumBuf[s3 + 1] += normAttr.getY(i);
    sumBuf[s3 + 2] += normAttr.getZ(i);
  }

  const outArr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const s3 = vertSlot[i] * 3;
    let nx = sumBuf[s3];
    let ny = sumBuf[s3 + 1];
    let nz = sumBuf[s3 + 2];
    const len = Math.hypot(nx, ny, nz);

    if (len < 1e-6) {
      nx = normAttr.getX(i);
      ny = normAttr.getY(i);
      nz = normAttr.getZ(i);
      const gLen = Math.hypot(nx, ny, nz);
      if (gLen >= 1e-6) {
        const invG = 1.0 / gLen;
        nx *= invG;
        ny *= invG;
        nz *= invG;
      } else {
        nx = 0;
        ny = 1;
        nz = 0;
      }
    } else {
      const inv = 1.0 / len;
      nx *= inv;
      ny *= inv;
      nz *= inv;
    }

    const i3 = i * 3;
    outArr[i3] = nx;
    outArr[i3 + 1] = ny;
    outArr[i3 + 2] = nz;
  }

  geometry.setAttribute('aOutlineNormal', new THREE.BufferAttribute(outArr, 3));
  return geometry;
}

function buildOutlineMaterialInternal(preset, options, motionUniforms, isSticker) {
  const isHair = preset === 'hair' || preset === 'hairDark';
  const isSilk = preset === 'silk';
  const isVelvet = preset === 'velvet';
  const enableSway = isHair || isSilk || isVelvet;
  const useFaceMask = !isSticker && preset === 'face';

  const defaultColor = isSticker
    ? 0xf5ebf2
    : (OUTLINE_PALETTE[preset] ?? OUTLINE_PALETTE.silk);
  const color = options.color ?? defaultColor;

  const defaultThickness = isSticker
    ? 0.0105
    : (BASE_THICKNESS[preset] ?? 0.0044);
  const thickness = options.thickness ?? defaultThickness;

  const mat = new THREE.MeshBasicMaterial({
    color,
    side: THREE.BackSide,
    fog: false,
    depthWrite: isSticker ? false : (options.depthWrite ?? true),
    depthTest: true,
    polygonOffset: true,
    polygonOffsetFactor: options.polygonOffsetFactor ?? (isSticker ? 2.5 : 1.0),
    polygonOffsetUnits: options.polygonOffsetUnits ?? (isSticker ? 2.5 : 1.0)
  });

  mat.userData.isOutline = true;
  mat.userData.preserveRoughness = true;
  mat.userData.preserveEnvMapIntensity = true;
  if (isSticker) {
    mat.userData.isStickerOutline = true;
  }

  const motion = getMotionRef(motionUniforms);
  const uSwayScaleRef = { value: options.swayScale ?? 1.0 };
  const uSwayFreqRef = { value: options.swayFreq ?? 2.4 };
  const uOutlineThicknessRef = { value: thickness };
  mat.userData.uOutlineThickness = uOutlineThicknessRef;

  const cacheKey = `char_outline_${preset}_sway${enableSway ? 1 : 0}_hair${isHair ? 1 : 0}_sticker${isSticker ? 1 : 0}_v2`;
  mat.customProgramCacheKey = () => cacheKey;

  const swayGLSL =
    enableSway && typeof getCharacterSwayGLSL === 'function'
      ? getCharacterSwayGLSL(isHair)
      : '';
  const maxOut = isSticker ? '0.784' : '0.780';

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = GraphicsSync.uTime;
    shader.uniforms.uWindStrength = GraphicsSync.uWindStrength;
    shader.uniforms.uMoveVel = motion.uMoveVel;
    shader.uniforms.uSwayAmp = motion.uSwayAmp;
    shader.uniforms.uTurnVel = motion.uTurnVel;
    shader.uniforms.uRideFactor = motion.uRideFactor;
    shader.uniforms.uSwayScale = uSwayScaleRef;
    shader.uniforms.uSwayFreq = uSwayFreqRef;
    shader.uniforms.uOutlineThickness = uOutlineThicknessRef;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        ${useFaceMask ? '#define USE_OUTLINE_FACE_MASK' : ''}
        attribute vec3 aOutlineNormal;
        attribute float aSwayWeight;
        attribute float aStrandPhase;

        uniform float uTime;
        uniform float uWindStrength;
        uniform vec3 uMoveVel;
        uniform float uSwayAmp;
        uniform float uTurnVel;
        uniform float uRideFactor;
        uniform float uSwayScale;
        uniform float uSwayFreq;
        uniform float uOutlineThickness;
        `
      )
      .replace(
        '#include <morphtarget_vertex>',
        /* glsl */ `
        #include <morphtarget_vertex>
        #if !defined( USE_ENVMAP ) && !defined( USE_SKINNING )
          vec3 objectNormal = vec3( normal );
          #include <morphnormal_vertex>
        #endif
        ${swayGLSL}
        vec4 outlineMv = modelViewMatrix * vec4(transformed, 1.0);
        float dist = length(outlineMv.xyz);
        float distScale = clamp(dist * 0.14, 0.60, 1.20);
        vec3 outN = length(aOutlineNormal) > 0.01 ? normalize(aOutlineNormal) : normalize(objectNormal);
        float weight = 1.0;
        #ifdef USE_OUTLINE_FACE_MASK
          float noseMask = smoothstep(0.015, 0.045, length(transformed.xy - vec2(0.0, -0.022)));
          weight *= mix(0.25, 1.0, noseMask);
        #endif
        transformed += outN * (uOutlineThickness * distScale * weight);
        `
      );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `
      float outlineMaxC = max(outgoingLight.r, max(outgoingLight.g, outgoingLight.b));
      if (outlineMaxC > ${maxOut}) {
        outgoingLight *= ${maxOut} / outlineMaxC;
      }
      #include <opaque_fragment>
      `
    );
  };

  return mat;
}

/**
 * Crea un material de contorno anime (Inverted Hull) basado en MeshBasicMaterial (r160)
 * compatible con morphtargets y sway GPU sincronizado con CharacterShader.
 *
 * @param {'skin'|'face'|'hair'|'hairDark'|'silk'|'velvet'|'goldFiligree'|'crystalGem'} [preset='silk']
 * @param {object} [options]
 * @param {object|null} [motionUniforms=null]
 * @returns {THREE.MeshBasicMaterial}
 */
export function createOutlineMaterial(preset = 'silk', options = {}, motionUniforms = null) {
  return buildOutlineMaterialInternal(preset, options, motionUniforms, false);
}

/**
 * Crea el material de contorno blanco tipo pegatina (Sticker Outline) para silueta exterior.
 *
 * @param {object} [options]
 * @param {object|null} [motionUniforms=null]
 * @returns {THREE.MeshBasicMaterial}
 */
export function createStickerOutlineMaterial(options = {}, motionUniforms = null) {
  const preset = options.preset ?? 'static';
  return buildOutlineMaterialInternal(preset, options, motionUniforms, true);
}

function resolveColorHex(rawColor, fallbackHex) {
  if (rawColor === undefined || rawColor === null) return fallbackHex;
  if (typeof rawColor === 'number') return rawColor;
  if (rawColor.isColor) return rawColor.getHex();
  return _tmpColor.set(rawColor).getHex();
}

function isNoOutlineChain(node, stopRoot) {
  let cur = node;
  while (cur) {
    if (cur.userData?.noOutline === true) return true;
    if (cur === stopRoot) break;
    cur = cur.parent;
  }
  return false;
}

function hasTransparentMaterial(material) {
  if (!material) return false;
  if (Array.isArray(material)) {
    for (let i = 0; i < material.length; i++) {
      if (material[i]?.transparent) return true;
    }
    return false;
  }
  return Boolean(material.transparent);
}

/**
 * Recorre `rigRoot`, calcula normales suaves `aOutlineNormal`, adjunta mallas de contorno
 * invertido (y opcionalmente silueta tipo pegatina) y devuelve un handle 100% GC-free.
 *
 * @param {THREE.Object3D} rigRoot
 * @param {object} [options]
 * @returns {{
 *   outlineMeshes: THREE.Mesh[],
 *   stickerMeshes: THREE.Mesh[],
 *   outlineMaterials: THREE.MeshBasicMaterial[],
 *   setOutlineVisible: (visible: boolean) => void,
 *   setStickerVisible: (visible: boolean) => void,
 *   syncMorphTargets: () => void,
 *   dispose: () => void
 * }}
 */
export function attachOutlinesToRig(rigRoot, options = {}) {
  const outlineMeshes = [];
  const stickerMeshes = [];
  const outlineMaterials = [];
  const stickerMaterials = [];
  const pairs = [];

  let outlineVisible =
    options.defaultOutlineVisible !== undefined ? Boolean(options.defaultOutlineVisible) : true;
  let stickerVisible = Boolean(options.defaultStickerVisible);

  if (!rigRoot) {
    return {
      outlineMeshes,
      stickerMeshes,
      outlineMaterials,
      setOutlineVisible() {},
      setStickerVisible() {},
      syncMorphTargets() {},
      dispose() {}
    };
  }

  const createSticker = options.createSticker !== false;
  const isDarkHair = Boolean(options.isDarkHair);
  const motionUniforms = options.motionUniforms ?? null;

  const eligibleMeshes = [];
  rigRoot.traverse((node) => {
    if (!node.isMesh || !node.geometry || node.isSprite) return;
    if (node.userData?.isOutline || node.userData?.isVfx) return;
    if (isNoOutlineChain(node, rigRoot)) return;

    const mat = Array.isArray(node.material) ? node.material[0] : node.material;
    if (hasTransparentMaterial(node.material)) return;

    const preset = node.userData?.outlinePreset || mat?.userData?.charPreset || 'silk';
    if (preset === 'tulleSparkle') return;

    eligibleMeshes.push({ mesh: node, mat, preset });
  });

  const outlineMatCache = new Map();
  const stickerMatCache = new Map();

  for (let i = 0; i < eligibleMeshes.length; i++) {
    const { mesh, preset } = eligibleMeshes[i];
    const paletteKey = preset === 'hair' && isDarkHair ? 'hairDark' : preset;
    const fallbackColor = OUTLINE_PALETTE[paletteKey] ?? OUTLINE_PALETTE.silk;
    const colorHex = resolveColorHex(mesh.userData?.outlineColor, fallbackColor);

    const matKey = `${preset}:${colorHex}`;
    let outlineMat = outlineMatCache.get(matKey);
    if (!outlineMat) {
      outlineMat = createOutlineMaterial(
        preset,
        {
          color: colorHex,
          thickness: options.thickness,
          swayScale: options.swayScale,
          swayFreq: options.swayFreq
        },
        motionUniforms
      );
      outlineMatCache.set(matKey, outlineMat);
      outlineMaterials.push(outlineMat);
    }

    computeSmoothOutlineNormals(mesh.geometry);

    const outlineMesh = new THREE.Mesh(mesh.geometry, outlineMat);
    outlineMesh.name = mesh.name ? `${mesh.name}_outline` : 'outline_hull';
    outlineMesh.castShadow = false;
    outlineMesh.receiveShadow = false;
    outlineMesh.frustumCulled = mesh.frustumCulled;
    outlineMesh.visible = outlineVisible;
    outlineMesh.userData = { isOutline: true, noOutline: true, noMerge: true };
    mesh.add(outlineMesh);
    outlineMeshes.push(outlineMesh);

    let stickerMesh = null;
    if (createSticker) {
      const stickerPreset =
        preset === 'hair' || preset === 'hairDark'
          ? 'hair'
          : preset === 'silk' || preset === 'velvet'
            ? 'silk'
            : 'static';
      let stickerMat = stickerMatCache.get(stickerPreset);
      if (!stickerMat) {
        stickerMat = createStickerOutlineMaterial(
          {
            preset: stickerPreset,
            color: options.stickerColor,
            thickness: options.stickerThickness,
            swayScale: options.swayScale,
            swayFreq: options.swayFreq
          },
          motionUniforms
        );
        stickerMatCache.set(stickerPreset, stickerMat);
        stickerMaterials.push(stickerMat);
      }

      stickerMesh = new THREE.Mesh(mesh.geometry, stickerMat);
      stickerMesh.name = mesh.name ? `${mesh.name}_sticker` : 'sticker_hull';
      stickerMesh.castShadow = false;
      stickerMesh.receiveShadow = false;
      stickerMesh.frustumCulled = mesh.frustumCulled;
      stickerMesh.renderOrder = -1;
      stickerMesh.visible = stickerVisible;
      stickerMesh.userData = {
        isOutline: true,
        isStickerOutline: true,
        noOutline: true,
        noMerge: true
      };
      mesh.add(stickerMesh);
      stickerMeshes.push(stickerMesh);
    }

    const srcInf = mesh.morphTargetInfluences;
    if (srcInf && srcInf.length > 0) {
      outlineMesh.updateMorphTargets();
      outlineMesh.morphTargetInfluences = srcInf;
      if (stickerMesh) {
        stickerMesh.updateMorphTargets();
        stickerMesh.morphTargetInfluences = srcInf;
      }
    }

    pairs.push({ source: mesh, outline: outlineMesh, sticker: stickerMesh });
  }

  return {
    outlineMeshes,
    stickerMeshes,
    outlineMaterials,

    setOutlineVisible(visible) {
      const next = Boolean(visible);
      if (next === outlineVisible) return;
      outlineVisible = next;
      for (let i = 0; i < outlineMeshes.length; i++) {
        outlineMeshes[i].visible = next;
      }
    },

    setStickerVisible(visible) {
      const next = Boolean(visible);
      if (next === stickerVisible) return;
      stickerVisible = next;
      for (let i = 0; i < stickerMeshes.length; i++) {
        stickerMeshes[i].visible = next;
      }
    },

    syncMorphTargets() {
      for (let i = 0; i < pairs.length; i++) {
        const pair = pairs[i];
        const inf = pair.source.morphTargetInfluences;
        if (inf && inf.length > 0) {
          pair.outline.updateMorphTargets();
          pair.outline.morphTargetInfluences = inf;
          if (pair.sticker) {
            pair.sticker.updateMorphTargets();
            pair.sticker.morphTargetInfluences = inf;
          }
        }
      }
    },

    dispose() {
      for (let i = 0; i < outlineMeshes.length; i++) {
        const m = outlineMeshes[i];
        if (m.parent) m.parent.remove(m);
      }
      for (let i = 0; i < stickerMeshes.length; i++) {
        const m = stickerMeshes[i];
        if (m.parent) m.parent.remove(m);
      }
      for (let i = 0; i < outlineMaterials.length; i++) {
        outlineMaterials[i].dispose();
      }
      for (let i = 0; i < stickerMaterials.length; i++) {
        stickerMaterials[i].dispose();
      }
      outlineMeshes.length = 0;
      stickerMeshes.length = 0;
      outlineMaterials.length = 0;
      stickerMaterials.length = 0;
      pairs.length = 0;
    }
  };
}
