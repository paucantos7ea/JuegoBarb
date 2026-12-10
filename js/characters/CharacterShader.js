import * as THREE from 'three';
import { GraphicsSync } from '../core/Engine.js';
import { FACE_UV } from './CharacterFaceAtlas.js';

const _neutralVec3 = new THREE.Vector3(0, 0, 0);
const _fallbackToonLightDir = { value: new THREE.Vector3(0.24, 0.62, 0.75).normalize() };

/**
 * Crea un bloque prealocado de uniforms por personaje (0 GC por frame).
 * Compartido entre todos los materiales cel-shaded del mismo personaje.
 */
export function createMotionUniforms() {
  return {
    uMoveVel: { value: new THREE.Vector3(0, 0, 0) },
    uSwayAmp: { value: 0.16 },
    uTurnVel: { value: 0.0 },
    uBlink: { value: 0.0 },
    uRideFactor: { value: 0.0 }
  };
}

function getMotionRef(motionUniforms) {
  if (motionUniforms) return motionUniforms;
  return {
    uMoveVel: { value: _neutralVec3 },
    uSwayAmp: { value: 0.12 },
    uTurnVel: { value: 0.0 },
    uBlink: { value: 0.0 },
    uRideFactor: { value: 0.0 }
  };
}

/**
 * Devuelve el fragmento GLSL exacto del desplazamiento post-`#include <morphtarget_vertex>`
 * para compartirlo sin desfase entre CharacterShader.js y CharacterOutline.js.
 *
 * @param {boolean} [isHair=false]
 * @returns {string}
 */
export function getCharacterSwayGLSL(isHair = false) {
  return /* glsl */ `
        float charSwayW = clamp(aSwayWeight, 0.0, 1.0);
        if (charSwayW > 0.001) {
          float phase = aStrandPhase;
          float wCurve = charSwayW * charSwayW;
          float dampRide = ${isHair ? '1.0' : '(1.0 - clamp(uRideFactor, 0.0, 1.0) * 0.85)'};
          float amp = uSwayAmp * uSwayScale * dampRide;

          float breeze = sin(uTime * uSwayFreq + phase + transformed.y * 4.2 + transformed.x * 2.5);
          float ripple = cos(uTime * (uSwayFreq * 1.47) + phase * 1.7 + transformed.z * 5.0);

          // Arrastre hacia atrás al caminar/correr/galopar + brisa orgánica sin penetrar piernas
          vec3 drag = vec3(-uMoveVel.x * 0.024, 0.0, -uMoveVel.z * 0.026);
          float maxDrag = ${isHair ? '0.085' : '0.065'};
          float dragLen = length(drag);
          if (dragLen > maxDrag) {
            drag *= maxDrag / dragLen;
          }

          vec2 radialDir = vec2(transformed.x, transformed.z);
          float radLen = length(radialDir);
          vec2 outXZ = radLen > 0.005 ? radialDir / radLen : vec2(0.0, -1.0);

          float outPush = (0.006 + 0.008 * breeze) * (0.35 + uWindStrength * 0.65 + amp);
          ${isHair
            ? `transformed.x += (breeze * 0.009 * (0.4 + amp) + drag.x - uTurnVel * 0.008) * wCurve;
               transformed.z += (ripple * 0.007 * (0.4 + amp) + drag.z - abs(uTurnVel) * 0.005) * wCurve;`
            : `transformed.x += (outXZ.x * max(0.0, outPush) + ripple * 0.006 * (0.3 + amp) + drag.x * dampRide - uTurnVel * 0.007 * dampRide) * wCurve;
               transformed.z += (outXZ.y * max(0.0, outPush) + breeze * 0.006 * (0.3 + amp) + drag.z * dampRide) * wCurve;`
          }
        }
        `;
}

/**
 * Fábrica unificada de materiales anime cel-shaded estilizados para personajes (Three.js r160 / WebGL2).
 * Anula el look PBR plástico, aplica cel-shading en 2-3 bandas nítidas con sombras pintadas a mano,
 * precompensación pastel ACES, ojos 100% unlit, Angel Ring de borde duro y soft-clamps anti-bloom.
 *
 * @param {'skin'|'face'|'eyes'|'hair'|'silk'|'velvet'|'tulleSparkle'|'goldFiligree'|'crystalGem'} preset
 * @param {object} [params]
 * @param {object|null} [motionUniforms]
 * @returns {THREE.MeshStandardMaterial}
 */
export function createCharacterMaterial(preset, params = {}, motionUniforms = null) {
  const {
    blinkMap = null,
    faceUV = FACE_UV,
    swayScale = 1.0,
    swayFreq = 2.4,
    sheenColor = null,
    sheenStrength = null,
    shadowTint = null,
    sparkleDensity = 1.0,
    isDarkHair = false,
    toonThreshold = null,
    toonSmooth = null,
    ...stdParams
  } = params;

  const isFace = preset === 'face';
  const isSkin = preset === 'skin' || isFace;
  const isEyes = preset === 'eyes';
  const isHair = preset === 'hair';
  const isSilk = preset === 'silk';
  const isVelvet = preset === 'velvet';
  const isTulle = preset === 'tulleSparkle';
  const isGold = preset === 'goldFiligree';
  const isGem = preset === 'crystalGem';
  const isToonPreset = isSkin || isHair || isSilk || isVelvet || isGold;

  const defaults = {};
  if (isSkin) {
    defaults.roughness = 0.92;
    defaults.metalness = 0.0;
    defaults.envMapIntensity = 0.04;
    defaults.vertexColors = stdParams.vertexColors ?? true;
  } else if (isEyes) {
    defaults.roughness = stdParams.roughness ?? 0.45;
    defaults.metalness = 0.0;
    defaults.envMapIntensity = 0.04;
  } else if (isHair) {
    defaults.roughness = 0.92;
    defaults.metalness = 0.0;
    defaults.envMapIntensity = 0.04;
    defaults.side = stdParams.side ?? THREE.DoubleSide;
    defaults.vertexColors = stdParams.vertexColors ?? true;
  } else if (isSilk) {
    defaults.roughness = 0.92;
    defaults.metalness = 0.0;
    defaults.envMapIntensity = 0.04;
    defaults.vertexColors = stdParams.vertexColors ?? true;
  } else if (isVelvet) {
    defaults.roughness = 0.92;
    defaults.metalness = 0.0;
    defaults.envMapIntensity = 0.04;
    defaults.vertexColors = stdParams.vertexColors ?? true;
  } else if (isTulle) {
    defaults.roughness = 0.92;
    defaults.metalness = 0.0;
    defaults.envMapIntensity = 0.04;
    defaults.transparent = true;
    defaults.depthWrite = false;
    defaults.side = stdParams.side ?? THREE.FrontSide;
    defaults.opacity = stdParams.opacity ?? 0.36;
  } else if (isGold) {
    defaults.roughness = 0.26;
    defaults.metalness = stdParams.metalness ?? 0.78;
    defaults.envMapIntensity = 0.35;
    defaults.vertexColors = stdParams.vertexColors ?? true;
  } else if (isGem) {
    defaults.roughness = 0.14;
    defaults.metalness = stdParams.metalness ?? 0.12;
    defaults.envMapIntensity = 0.35;
    defaults.emissiveIntensity = stdParams.emissiveIntensity ?? 0.92;
  }

  const matParams = { ...defaults, ...stdParams };
  if (isSkin || isHair || isSilk || isVelvet) {
    matParams.metalness = 0.0;
    matParams.roughness = 0.92;
    matParams.envMapIntensity = 0.04;
  } else if (isGold) {
    matParams.roughness = 0.26;
    matParams.envMapIntensity = 0.35;
  } else if (isGem) {
    matParams.roughness = 0.14;
    matParams.envMapIntensity = 0.35;
  } else if (isTulle || isEyes) {
    matParams.metalness = 0.0;
    matParams.envMapIntensity = 0.04;
  }

  const mat = new THREE.MeshStandardMaterial(matParams);
  mat.userData.preserveRoughness = true;
  mat.userData.preserveEnvMapIntensity = true;
  mat.userData.charPreset = preset;

  const defaultShadowTint = isSkin
    ? 0xe0abb0
    : isSilk
      ? 0xc28fb8
      : isVelvet
        ? 0x7380c7
        : isHair
          ? (isDarkHair ? 0x94758f : 0xc99e70)
          : isGold
            ? 0xc28547
            : 0xc28fb8;

  const defaultToonThreshold = isSkin ? 0.02 : (isHair || isSilk) ? 0.08 : (isVelvet || isGold) ? 0.10 : 0.05;
  const defaultToonSmooth = (isSkin || isGold) ? 0.025 : 0.035;

  const motion = getMotionRef(motionUniforms);
  const uBlinkMapRef = { value: blinkMap };
  const uHasBlinkMapRef = { value: blinkMap ? 1.0 : 0.0 };
  const uSwayScaleRef = { value: swayScale };
  const uSwayFreqRef = { value: swayFreq };
  const uSparkleDensityRef = { value: sparkleDensity };
  const uIsDarkHairRef = { value: isDarkHair ? 1.0 : 0.0 };
  const uToonThresholdRef = { value: toonThreshold ?? defaultToonThreshold };
  const uToonSmoothRef = { value: toonSmooth ?? defaultToonSmooth };
  const uShadowTintRef = {
    value: new THREE.Color(shadowTint ?? defaultShadowTint)
  };
  const uSheenColRef = {
    value: new THREE.Color(
      sheenColor ??
        (isSkin ? 0xffd8ea : isHair ? 0xffe8c6 : isVelvet ? 0x9aaeff : isTulle ? 0xffe8fc : 0xffd6ec)
    )
  };
  const uSheenStrengthRef = {
    value: sheenStrength ?? (isSilk ? 0.34 : isVelvet ? 0.28 : isTulle ? 0.48 : isHair ? 0.32 : 0.22)
  };

  mat.userData.uBlinkMap = uBlinkMapRef;
  mat.userData.uHasBlinkMap = uHasBlinkMapRef;
  mat.userData.uSheenCol = uSheenColRef;
  mat.userData.uShadowTint = uShadowTintRef;
  mat.userData.uShadowColor = uShadowTintRef;
  mat.userData.uIsDarkHair = uIsDarkHairRef;
  mat.userData.uToonThreshold = uToonThresholdRef;
  mat.userData.uToonSmooth = uToonSmoothRef;

  const resolvedFaceUV = faceUV || FACE_UV;
  const uEyeCenterURef = { value: resolvedFaceUV.eyeCenterU ?? 0.5 };
  const uEyeCenterVRef = { value: resolvedFaceUV.eyeCenterV ?? resolvedFaceUV.eyeV };
  const uEyeDxURef = { value: resolvedFaceUV.eyeDxU ?? ((resolvedFaceUV.eyeUR - resolvedFaceUV.eyeUL) * 0.5) };
  const uEyeHalfURef = { value: resolvedFaceUV.eyeHalfU };
  const uEyeHalfVRef = { value: resolvedFaceUV.eyeHalfV };

  mat.userData.uEyeCenterU = uEyeCenterURef;
  mat.userData.uEyeCenterV = uEyeCenterVRef;
  mat.userData.uEyeDxU = uEyeDxURef;
  mat.userData.uEyeHalfU = uEyeHalfURef;
  mat.userData.uEyeHalfV = uEyeHalfVRef;

  const cacheKey = `char_cel_${preset}_v5`;
  mat.customProgramCacheKey = () => cacheKey;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = GraphicsSync.uTime;
    shader.uniforms.uNightFactor = GraphicsSync.uNightFactor;
    shader.uniforms.uMoonDir = GraphicsSync.uMoonDir;
    shader.uniforms.uMoonColor = GraphicsSync.uMoonColor;
    shader.uniforms.uWindDir = GraphicsSync.uWindDir;
    shader.uniforms.uWindStrength = GraphicsSync.uWindStrength;
    shader.uniforms.uToonLightDir =
      GraphicsSync?.uToonLightDir || GraphicsSync?.uMoonDir || _fallbackToonLightDir;

    shader.uniforms.uMoveVel = motion.uMoveVel;
    shader.uniforms.uSwayAmp = motion.uSwayAmp;
    shader.uniforms.uTurnVel = motion.uTurnVel;
    shader.uniforms.uBlink = motion.uBlink;
    shader.uniforms.uRideFactor = motion.uRideFactor;

    shader.uniforms.uBlinkMap = uBlinkMapRef;
    shader.uniforms.uHasBlinkMap = uHasBlinkMapRef;
    shader.uniforms.uSwayScale = uSwayScaleRef;
    shader.uniforms.uSwayFreq = uSwayFreqRef;
    shader.uniforms.uSparkleDensity = uSparkleDensityRef;
    shader.uniforms.uIsDarkHair = uIsDarkHairRef;
    shader.uniforms.uToonThreshold = uToonThresholdRef;
    shader.uniforms.uToonSmooth = uToonSmoothRef;
    shader.uniforms.uShadowTint = uShadowTintRef;
    shader.uniforms.uShadowColor = uShadowTintRef;
    shader.uniforms.uSheenCol = uSheenColRef;
    shader.uniforms.uSheenStrength = uSheenStrengthRef;
    shader.uniforms.uEyeCenterU = uEyeCenterURef;
    shader.uniforms.uEyeCenterV = uEyeCenterVRef;
    shader.uniforms.uEyeDxU = uEyeDxURef;
    shader.uniforms.uEyeHalfU = uEyeHalfURef;
    shader.uniforms.uEyeHalfV = uEyeHalfVRef;

    const enableVertexSway = isHair || isSilk || isVelvet || isTulle;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        ${isFace ? '#define USE_FLAT_ANIME_FACE_NORMAL' : (isSkin ? '#define USE_SMOOTH_NORMAL' : '')}
        attribute vec3 aSmoothNormal;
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

        varying vec3 vCharVertexColor;
        varying vec3 vCharViewPos;
        varying vec3 vCharViewNormal;
        varying vec3 vCharWorldPos;
        varying vec3 vCharWorldNormal;
        varying vec2 vCharUv;
        varying float vCharSway;
        `
      )
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `
        #include <beginnormal_vertex>
        #ifdef USE_FLAT_ANIME_FACE_NORMAL
          float faceFrontMask = smoothstep(-0.05, 0.45, objectNormal.z);
          vec3 flatAnimeNormal = normalize(vec3(0.0, 0.2, 1.0));
          objectNormal = normalize(mix(objectNormal, flatAnimeNormal, 0.85 * faceFrontMask));
        #elif defined(USE_SMOOTH_NORMAL)
          if (length(aSmoothNormal) > 0.01) {
            float skinFrontMask = smoothstep(-0.1, 0.45, objectNormal.z);
            objectNormal = normalize(mix(objectNormal, normalize(aSmoothNormal), 0.82 * skinFrontMask));
          }
        #endif
        `
      )
      .replace(
        '#include <morphtarget_vertex>',
        /* glsl */ `
        #include <morphtarget_vertex>
        ${enableVertexSway ? getCharacterSwayGLSL(isHair) : ''}
        `
      )
      .replace(
        '#include <project_vertex>',
        /* glsl */ `
        #include <project_vertex>
        vCharViewPos = mvPosition.xyz;
        #if defined( USE_COLOR_ALPHA )
          vCharVertexColor = color.rgb;
        #elif defined( USE_COLOR )
          vCharVertexColor = color.rgb;
        #else
          vCharVertexColor = vec3(1.0);
        #endif

        vec4 charWp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          charWp = instanceMatrix * charWp;
        #endif
        charWp = modelMatrix * charWp;
        vCharWorldPos = charWp.xyz;

        vec3 charLocalN = objectNormal;
        #ifdef USE_INSTANCING
          charLocalN = mat3(instanceMatrix) * charLocalN;
        #endif
        vec3 charWorldN = mat3(modelMatrix) * charLocalN;
        vCharWorldNormal = length(charWorldN) > 1e-5 ? normalize(charWorldN) : vec3(0.0, 1.0, 0.0);
        vCharViewNormal = length(transformedNormal) > 1e-5 ? normalize(transformedNormal) : vec3(0.0, 0.0, 1.0);
        vCharSway = clamp(aSwayWeight, 0.0, 1.0);

        #ifdef USE_UV
          vCharUv = uv;
        #else
          vCharUv = vec2(0.5 + atan(transformed.x, transformed.z) * 0.15915, clamp((transformed.y + 0.5) * 0.85, 0.0, 1.0));
        #endif
        `
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uTime;
        uniform float uNightFactor;
        uniform vec3 uMoonDir;
        uniform vec3 uMoonColor;
        uniform vec3 uToonLightDir;
        uniform float uToonThreshold;
        uniform float uToonSmooth;
        uniform float uBlink;
        uniform sampler2D uBlinkMap;
        uniform float uHasBlinkMap;
        uniform float uSparkleDensity;
        uniform float uIsDarkHair;
        uniform vec3 uShadowTint;
        uniform vec3 uSheenCol;
        uniform float uSheenStrength;
        uniform float uEyeCenterU;
        uniform float uEyeCenterV;
        uniform float uEyeDxU;
        uniform float uEyeHalfU;
        uniform float uEyeHalfV;

        varying vec3 vCharVertexColor;
        varying vec3 vCharViewPos;
        varying vec3 vCharViewNormal;
        varying vec3 vCharWorldPos;
        varying vec3 vCharWorldNormal;
        varying vec2 vCharUv;
        varying float vCharSway;

        vec3 precompensateACESPastel(vec3 col) {
          float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
          float satBoost = mix(1.12, 1.18, smoothstep(0.18, 0.72, luma));
          vec3 sat = max(mix(vec3(luma), col, satBoost), vec3(0.0));
          float pinkRange = clamp((sat.r - sat.g) * 1.15, 0.0, 1.0) * smoothstep(0.22, 0.78, sat.r);
          float isRose = smoothstep(sat.g * 0.55, sat.g * 1.05 + 0.02, sat.b);
          sat.b += pinkRange * isRose * 0.055 * luma + pinkRange * 0.012;
          sat.g = max(0.0, sat.g - pinkRange * isRose * 0.025 * luma);
          return sat;
        }

        vec3 softClampCharLum(vec3 col, float knee, float maxLum, float strength) {
          float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
          if (lum > knee) {
            float over = lum - knee;
            float target = knee + over / (1.0 + over * strength);
            col *= min(1.0, min(target, maxLum) / max(lum, 1e-4));
          }
          return col;
        }
        `
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        ${isFace ? /* glsl */ `
        #ifdef USE_MAP
          vec4 sampledDiffuseColor = texture2D( map, vMapUv, -0.75 );
          #ifdef DECODE_VIDEO_TEXTURE
            sampledDiffuseColor = sRGBTransferEOTF( sampledDiffuseColor );
          #endif
          diffuseColor *= sampledDiffuseColor;
        #endif
        ` : '#include <map_fragment>'}
        ${isFace ? /* glsl */ `
        if (uHasBlinkMap > 0.5 && uBlink > 0.002) {
          // Ventana UV simétrica sincronizada dinámicamente con FACE_UV (uEyeCenterU, uEyeDxU, uEyeCenterV)
          float eyeUL = uEyeCenterU - uEyeDxU;
          float eyeUR = uEyeCenterU + uEyeDxU;
          float blinkHalfU = uEyeHalfU * 1.25;
          float blinkHalfV = uEyeHalfV * 1.25;
          float dxL = abs(vCharUv.x - eyeUL);
          float dxR = abs(vCharUv.x - eyeUR);
          float dxEye = min(dxL, dxR);
          float dyEye = abs(vCharUv.y - uEyeCenterV);
          if (dxEye < blinkHalfU && dyEye < blinkHalfV) {
            float maskX = 1.0 - smoothstep(uEyeHalfU, blinkHalfU, dxEye);
            float maskY = 1.0 - smoothstep(uEyeHalfV, blinkHalfV, dyEye);
            float eyeMask = maskX * maskY;
            vec4 blinkSample = texture2D(uBlinkMap, vCharUv, -0.75);
            float blinkBlend = smoothstep(0.18, 0.72, uBlink);
            diffuseColor.rgb = mix(diffuseColor.rgb, blinkSample.rgb, eyeMask * blinkBlend);
          }
        }
        vec3 rawFaceAlbedo = diffuseColor.rgb;
        ` : ''}
        `
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `
        vec3 viewN = normalize(vCharViewNormal);
        if (!gl_FrontFacing) viewN = -viewN;
        vec3 viewV = length(vCharViewPos) > 1e-5 ? normalize(-vCharViewPos) : vec3(0.0, 0.0, 1.0);

        float nightF = clamp(uNightFactor, 0.0, 1.0);
        vec3 viewToonDir = normalize((viewMatrix * vec4(normalize(uToonLightDir), 0.0)).xyz);
        vec3 portraitDir = normalize(vec3(0.28, 0.52, 0.80));
        vec3 toonL = normalize(mix(portraitDir, viewToonDir, 0.65));

        float ndl = dot(viewN, toonL);
        float litBand = smoothstep(uToonThreshold - uToonSmooth, uToonThreshold + uToonSmooth, ndl);

        float aoLum = dot(vCharVertexColor, vec3(0.2126, 0.7152, 0.0722));
        float backNdl = 1.0 - smoothstep(-0.20, -0.12, ndl);
        float aoCavity = 1.0 - smoothstep(0.76, 0.90, aoLum);
        float deepCrevice = clamp(max(backNdl * 0.78, aoCavity * 0.92), 0.0, 1.0) * (1.0 - litBand * 0.75);

        vec3 baseAlbedo = diffuseColor.rgb;
        float albedoLum = max(dot(baseAlbedo, vec3(0.2126, 0.7152, 0.0722)), 1e-4);
        float directLum = dot(reflectedLight.directDiffuse, vec3(0.2126, 0.7152, 0.0722));
        float threeDirectFactor = clamp(directLum / albedoLum, 0.0, 1.15);

        vec3 nightLitTint = mix(vec3(1.0), mix(vec3(0.96, 0.94, 1.0), uMoonColor, 0.45), 0.35 * nightF);
        vec3 litColor = nightLitTint * (0.90 + 0.14 * min(threeDirectFactor, 1.0));

        float rimEdge = smoothstep(0.68, 0.76, 1.0 - max(dot(viewN, viewV), 0.0));
        float rimLit = smoothstep(-0.1, 0.3, ndl);
        float animeRim = rimEdge * rimLit;

        ${isToonPreset ? /* glsl */ `
        vec3 midShadowCol = baseAlbedo * uShadowTint;
        vec3 deepTint = pow(max(uShadowTint, vec3(0.02)), vec3(1.22)) * 0.84;
        vec3 deepShadowCol = baseAlbedo * deepTint;
        vec3 shadowZone = mix(midShadowCol, deepShadowCol, deepCrevice);
        vec3 litZone = baseAlbedo * litColor;

        ${isFace ? /* glsl */ `
        float fDx = min(abs(vCharUv.x - (uEyeCenterU - uEyeDxU)), abs(vCharUv.x - (uEyeCenterU + uEyeDxU)));
        float fDy = abs(vCharUv.y - uEyeCenterV);
        float eyeEllipDist = length(vec2(fDx / max(uEyeHalfU, 1e-4), fDy / max(uEyeHalfV, 1e-4)));
        float irisWin = 1.0 - smoothstep(0.84, 1.00, eyeEllipDist);
        float eyeUnlitMask = irisWin * (1.0 - smoothstep(0.25, 0.65, uBlink));

        // Cara anime plana/ultra-suave: sin banda toon dura cruzando mejillas ni "gafas"
        float faceLit = mix(0.94, 1.0, smoothstep(-0.35, 0.25, ndl));
        float sideShade = smoothstep(0.72, 0.96, abs(viewN.x)) * 0.10;
        float faceShadeFactor = clamp(faceLit - sideShade, 0.84, 1.0);
        vec3 faceShadowCol = mix(baseAlbedo, baseAlbedo * uShadowTint, 0.55);
        vec3 celOut = mix(faceShadowCol, litZone, faceShadeFactor);
        celOut += min(reflectedLight.directDiffuse, baseAlbedo * 0.14) * 0.18;
        ` : /* glsl */ `
        vec3 celOut = mix(shadowZone, litZone, litBand);
        // Leve aporte controlado de iluminación directa Three.js para sombras proyectadas limpias sin look plástico
        celOut += min(reflectedLight.directDiffuse, baseAlbedo * 0.22) * 0.26;
        `}
        ` : ''}

        ${isSkin ? /* glsl */ `
        // Rim light fino anime en bordes iluminados + precompensación pastel ACES
        celOut += animeRim * uSheenCol * mix(0.14, 0.24, nightF);
        outgoingLight = precompensateACESPastel(celOut);
        ${isFace ? /* glsl */ `
        outgoingLight = softClampCharLum(outgoingLight, 0.54, 0.715, 4.80);

        // Esclerótica luminosa separada de la piel (0.815 < 0.82 bloom) + pico 0.86 solo en catchlights
        vec3 eyePre = precompensateACESPastel(rawFaceAlbedo) * 1.06;
        float eyeRawLum = dot(rawFaceAlbedo, vec3(0.2126, 0.7152, 0.0722));
        float catchlightMask = smoothstep(0.94, 0.97, eyeRawLum);
        float eyeMaxLum = mix(0.815, 0.860, catchlightMask);
        vec3 unlitEyeColor = softClampCharLum(eyePre, 0.74, eyeMaxLum, 3.2);
        outgoingLight = mix(outgoingLight, unlitEyeColor, eyeUnlitMask);
        ` : /* glsl */ `
        outgoingLight = softClampCharLum(outgoingLight, 0.56, 0.774, 4.65);
        `}
        ` : ''}

        ${isEyes ? /* glsl */ `
        outgoingLight = mix(outgoingLight, precompensateACESPastel(baseAlbedo) * 1.04, 0.88);
        outgoingLight = softClampCharLum(outgoingLight, 0.58, 0.784, 5.0);
        ` : ''}

        ${isHair ? /* glsl */ `
        float darkHairF = max(uIsDarkHair, 1.0 - smoothstep(0.08, 0.24, albedoLum));
        // Lift caoba/lavanda controlado en cabello oscuro para conservar lectura de mechones
        vec3 darkHairLift = baseAlbedo * vec3(1.24, 0.98, 0.94) * 0.34 + vec3(0.018, 0.010, 0.014);
        celOut = mix(celOut, max(celOut, darkHairLift), darkHairF * (0.35 + 0.30 * nightF));

        // Angel Ring de borde duro (smoothstep(0.58, 0.64, angelMask))
        vec3 hairViewT = normalize(vec3(0.0, 1.0, 0.0) - viewN * viewN.y + vec3(1e-4, 0.0, 0.0));
        vec3 hairViewH = normalize(toonL * 0.55 + vec3(0.0, 0.35, 0.85));
        float tDotH = dot(hairViewT, hairViewH);
        float strandShift = sin(vCharUv.x * 44.0) * 0.045 + cos(vCharUv.x * 18.0) * 0.03;
        float angelBand = exp(-pow((tDotH - 0.18 + strandShift) * 5.2, 2.0));
        float crownMask = smoothstep(0.08, 0.42, 1.0 - vCharUv.y) * smoothstep(0.0, 0.28, vCharUv.y);
        float strandNoise = 0.78 + 0.22 * sin(vCharUv.x * 74.0 + vCharUv.y * 5.0);
        float angelMask = angelBand * crownMask * strandNoise;
        float angelRing = smoothstep(0.58, 0.64, angelMask) * (0.35 + 0.65 * litBand);

        vec3 angelCol = mix(vec3(1.0, 0.93, 0.76), vec3(0.76, 0.70, 0.90), darkHairF);
        celOut += angelRing * angelCol * mix(0.24, 0.34, nightF) * (0.50 + 0.50 * baseAlbedo);

        // Rim light fino anime en bordes iluminados
        celOut += animeRim * uSheenCol * mix(0.20, 0.34, nightF);

        outgoingLight = precompensateACESPastel(celOut);
        outgoingLight = softClampCharLum(outgoingLight, 0.58, 0.784, 5.0);
        ` : ''}

        ${(isSilk || isVelvet) ? /* glsl */ `
        ${isVelvet ? /* glsl */ `
        // Preserva volumen sutil en terciopelo azul medianoche/oscuro sin ensuciar
        float velvetDarkF = 1.0 - smoothstep(0.03, 0.24, albedoLum);
        celOut += baseAlbedo * uShadowTint * (0.14 + 0.14 * nightF) * velvetDarkF;
        ` : ''}

        // Rim light fino anime + sheen controlado en bordes iluminados
        celOut += animeRim * mix(baseAlbedo, uSheenCol, 0.65) * (0.20 + uSheenStrength * 0.55) * mix(0.65, 1.0, nightF);

        outgoingLight = precompensateACESPastel(celOut);
        outgoingLight = softClampCharLum(outgoingLight, 0.58, 0.784, 5.1);
        ` : ''}

        ${isTulle ? /* glsl */ `
        // Tul estelar: transparencia Fresnel limpia + cel-shading suave + micro-destellos duros tipo estrella anime
        float tNdotV = max(dot(viewN, viewV), 0.0);
        float tFresnel = pow(1.0 - tNdotV, 2.3);
        diffuseColor.a = mix(0.14, 0.42, tFresnel);

        vec3 tulleBase = mix(baseAlbedo * uShadowTint, baseAlbedo * litColor, litBand);
        outgoingLight = tulleBase + animeRim * uSheenCol * uSheenStrength * mix(0.55, 0.85, nightF);

        vec2 cell = floor(vCharUv * vec2(120.0, 88.0) * uSparkleDensity);
        vec2 fCell = fract(vCharUv * vec2(120.0, 88.0) * uSparkleDensity) - 0.5;
        float h = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
        if (h > 0.945) {
          float tw = 0.55 + 0.45 * sin(uTime * 3.4 + h * 40.0 + dot(viewV, vec3(4.0, 3.0, 5.0)));
          vec2 af = abs(fCell);
          float starCross = min(af.x, af.y) * 2.6 + max(af.x, af.y) * 0.55;
          float starCore = length(fCell);
          float starShape = 1.0 - smoothstep(0.10, 0.16, min(starCross, starCore * 1.15));
          float sparkle = starShape * tw * smoothstep(0.945, 0.992, h);
          outgoingLight += vec3(1.0, 0.92, 0.98) * sparkle * (0.42 + 0.28 * nightF);
          diffuseColor.a = max(diffuseColor.a, sparkle * 0.72);
        }

        outgoingLight = softClampCharLum(outgoingLight, 0.58, 0.784, 5.0);
        ` : ''}

        ${isGold ? /* glsl */ `
        vec3 H = normalize(toonL + viewV);
        float goldSpec = smoothstep(0.86, 0.90, pow(max(dot(viewN, H), 0.0), 28.0));
        celOut += reflectedLight.indirectSpecular * 0.35;
        celOut += goldSpec * vec3(1.0, 0.94, 0.74) * 0.58;
        celOut += animeRim * vec3(1.0, 0.88, 0.62) * mix(0.16, 0.26, nightF);

        outgoingLight = softClampCharLum(celOut, 0.72, 0.95, 4.5);
        ` : ''}

        ${isGem ? /* glsl */ `
        float gemFresnel = pow(1.0 - max(dot(viewN, viewV), 0.0), 2.2);
        outgoingLight += gemFresnel * uSheenCol * (0.30 + 0.36 * nightF);
        outgoingLight = softClampCharLum(outgoingLight, 0.88, 1.08, 5.0);
        ` : ''}

        #include <opaque_fragment>
        `
      );
  };

  return mat;
}
