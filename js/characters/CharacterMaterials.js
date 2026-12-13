import { GraphicsSync } from '../core/Engine.js';
import * as THREE from 'three';

export const COURT_PALETTES = Object.freeze({
  imperial_lavender: Object.freeze({
    id: 'imperial_lavender',
    primary: 0xc299f5,
    secondary: 0xf9f2ff,
    accent: 0xf2ca78,
    deep: 0x6f46b2,
    tulle: 0xe3ccff,
    shadowTint: 0x8b6eb8,
    outlineColor: 0x4d2d7a
  }),
  champagne_gold: Object.freeze({
    id: 'champagne_gold',
    primary: 0xfad8b6,
    secondary: 0xfffaf2,
    accent: 0xf0c26b,
    deep: 0xd19366,
    tulle: 0xffedd4,
    shadowTint: 0xc7927a,
    outlineColor: 0x6e4228
  }),
  petal_rose: Object.freeze({
    id: 'petal_rose',
    primary: 0xff8fc4,
    secondary: 0xfff7fa,
    accent: 0xf2c968,
    deep: 0xd95898,
    tulle: 0xffd9ec,
    shadowTint: 0xc28fb8,
    outlineColor: 0x782b4c
  }),
  starlight_sapphire: Object.freeze({
    id: 'starlight_sapphire',
    primary: 0x19306e,
    secondary: 0xf2f7ff,
    accent: 0xf0c45c,
    deep: 0x10204d,
    tulle: 0xaad2ff,
    shadowTint: 0x7380c7,
    outlineColor: 0x0a1229
  }),
  palace_emerald: Object.freeze({
    id: 'palace_emerald',
    primary: 0x2a8e74,
    secondary: 0xf0fff9,
    accent: 0xf0c772,
    deep: 0x165445,
    tulle: 0xa6edd4,
    shadowTint: 0x4c8a88,
    outlineColor: 0x113d34
  }),
  velvet_burgundy: Object.freeze({
    id: 'velvet_burgundy',
    primary: 0x942456,
    secondary: 0xfcf0f5,
    accent: 0xf0c46c,
    deep: 0x571132,
    tulle: 0xf0a6c8,
    shadowTint: 0x8a527c,
    outlineColor: 0x450d28
  })
});

export const COURT_STYLE_MAP = Object.freeze({
  princess_light: 'ballgown',
  empire_shawl: 'ice_gown',
  court_tiered: 'tiered_gown',
  court_starry: 'starry_gown',
  court_chic: 'chic_midi'
});

const gala = {
  gala_rosa: { primary: 0xff8fc4, secondary: 0xfff7fa, accent: 0xf2c968, deep: 0xd95898 },
  principe_gala: { primary: 0x19306e, secondary: 0xf7f3ed, accent: 0xf0c45c, deep: 0x10204d }
};

export function wardrobe(ap, outfit) {
  const court = typeof ap.courtPalette === 'string' ? COURT_PALETTES[ap.courtPalette] : ap.courtPalette;
  const hero = ap.highRes && outfit.style === 'prince' && court?.id === 'starlight_sapphire';
  return {
    ...outfit,
    ...gala[outfit.id],
    ...court,
    ...(hero ? gala.principe_gala : null),
    style: COURT_STYLE_MAP[ap.courtSilhouette] || outfit.style
  };
}

export function motionUniforms() {
  return {
    uTime: GraphicsSync.uTime,
    uWindDir: GraphicsSync.uWindDir,
    uWindStrength: GraphicsSync.uWindStrength,
    uMoveVel: { value: new THREE.Vector2() },
    uTurnVel: { value: 0 },
    uVerticalVel: { value: 0 },
    uSwayAmp: { value: 1 },
    uRideFactor: { value: 0 }
  };
}

const declarations = `
attribute float aClothWeight, aClothPhase;
uniform vec2 uMoveVel, uWindDir;
uniform float uTime, uWindStrength, uTurnVel, uVerticalVel, uSwayAmp, uRideFactor;
`;

// Mismos campos en las costuras, la tela y sus bordados. No sustituir el morph de monta.
const deformation = `
float angle = atan(position.x, position.z + 0.00001);
vec2 radial = vec2(sin(angle),cos(angle));
vec2 tangent = vec2(radial.y,-radial.x);
float pace = min(length(uMoveVel)*0.20,1.0);
float fall = clamp(-uVerticalVel*0.2,-0.5,1.0);
float spin = abs(uTurnVel);
float wave = sin(3.0*angle - uTime*2.4 + aClothPhase);
float ripple = sin(6.0*angle + aClothPhase + uTime*5.6);
float flex = aClothWeight * uSwayAmp * (1.0 - uRideFactor * RIDE_DAMP) * FLEX;
float flare = spin*0.018 + max(fall,0.0)*0.086;
vec2 breeze = (uWindDir * mat2(modelMatrix[0].xz,modelMatrix[2].xz)) * uWindStrength;
transformed.xz += flex * (radial * (flare + wave*(0.012+0.011*pace) + ripple*0.004)
 - tangent * (0.014*uTurnVel) - uMoveVel*0.012 + breeze*(0.017+0.012*wave));
transformed.y += flex * (0.46*flare + fall*0.059 + (wave+0.45*ripple)*(0.006+pace*0.012));
`;
const flexibility = { skirt: 1, petal: 0.21, ribbon: 0.68, tail: 0.62, hair: 0.34, fringe: 0.015 };
function animateMaterial(mat, preset, uniforms) {
  const scale = flexibility[preset];
  mat.userData.motion = uniforms;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      declarations +
      shader.vertexShader.replace(
        '#include <morphtarget_vertex>',
        '#include <morphtarget_vertex>\n' +
          deformation
            .replace('FLEX', scale.toFixed(3))
            .replace('RIDE_DAMP', preset === 'hair' || preset === 'fringe' ? '0.48' : '1.0')
      );
  };
  mat.customProgramCacheKey = () => 'royal-v27-' + preset;
}

function finish(role, c) {
  switch (role) {
    case 'skin':
      return {
        roughness: 0.52,
        metalness: 0,
        sheen: 0.45,
        sheenRoughness: 0.72,
        sheenColor: 0xffb5c0,
        envMapIntensity: 0.42,
        emissive: c,
        emissiveIntensity: 0.13
      };
    case 'sclera':
      return {
        color: 0xf4f6fc,
        roughness: 0.18,
        clearcoat: 1,
        clearcoatRoughness: 0.06,
        emissive: 0xdbe6ff,
        emissiveIntensity: 0.22
      };
    case 'iris':
      return { roughness: 0.22, emissive: 0x101b34, emissiveIntensity: 0.25 };
    case 'cornea':
      return {
        transparent: true,
        opacity: 0.16,
        roughness: 0.04,
        clearcoat: 1,
        clearcoatRoughness: 0.03,
        envMapIntensity: 1.8,
        depthWrite: false
      };
    case 'spark':
      return { roughness: 0.09, emissive: 0xf9fcff, emissiveIntensity: 1.2 };
    case 'silk':
      return {
        roughness: 0.42,
        metalness: 0.04,
        sheen: 0.85,
        sheenRoughness: 0.38,
        sheenColor: c.clone().lerp(new THREE.Color(0xffe7f6), 0.38),
        envMapIntensity: 0.65,
        emissive: c,
        emissiveIntensity: 0.15,
        side: THREE.DoubleSide
      };
    case 'velvet':
      return {
        roughness: 0.68,
        metalness: 0.02,
        sheen: 0.92,
        sheenRoughness: 0.48,
        sheenColor: c.getHex() === 0x1b3478 ? 0x5c84e8 : c.clone().multiplyScalar(2.1),
        envMapIntensity: 0.5,
        emissive: c,
        emissiveIntensity: 0.12,
        side: THREE.DoubleSide
      };
    case 'hair':
      return {
        roughness: 0.34,
        metalness: 0.08,
        sheen: 0.65,
        sheenRoughness: 0.32,
        sheenColor: c.r > 0.55 ? 0xffdfa4 : 0x994836,
        clearcoat: 0.28,
        clearcoatRoughness: 0.35,
        envMapIntensity: 0.75,
        emissive: c,
        emissiveIntensity: 0.09
      };
    case 'tulle':
      return {
        transparent: true,
        opacity: 0.34,
        roughness: 0.25,
        sheen: 1,
        sheenColor: 0xffd6ee,
        depthWrite: false,
        side: THREE.DoubleSide
      };
    case 'gold':
      return {
        metalness: 0.9,
        roughness: 0.22,
        clearcoat: 0.35,
        envMapIntensity: 1.55,
        emissive: c,
        emissiveIntensity: 0.19
      };
    case 'gem':
      return { metalness: 0.15, roughness: 0.06, clearcoat: 1, emissive: c, emissiveIntensity: 0.42 };
    case 'lip':
      return { roughness: 0.4, clearcoat: 0.13, emissive: c, emissiveIntensity: 0.16 };
    case 'lens':
      return { transparent: true, opacity: 0.65, depthWrite: false, roughness: 0.08, clearcoat: 1 };
    case 'leather':
      return { roughness: 0.37, metalness: 0.12 };
    default:
      return { roughness: 0.59, envMapIntensity: 0.32 };
  }
}

// Cada lote posee sus materiales. El renderer comparte los programas entre todos los lotes.
export function makeMaterial(role, hex, mode, uniforms) {
  const color = new THREE.Color(hex);
  if (role === 'skin') {
    color.r *= 1.33;
    color.g *= 1.12;
    color.b *= 1.04;
  }
  if (role === 'silk' && hex === 0xff8fc4) color.setHex(0xff77bc).multiplyScalar(1.16);
  if (role === 'velvet' && hex === 0x19306e) color.setHex(0x1b3478);
  const Type = role === 'ink' || role === 'leather' ? THREE.MeshStandardMaterial : THREE.MeshPhysicalMaterial;
  const mat = new Type({ name: role, color, vertexColors: true, ...finish(role, color) });
  mat.userData.preserveEnvMapIntensity = true;
  mat.userData.preserveRoughness = true;
  if (mode) animateMaterial(mat, mode, uniforms);
  return mat;
}
