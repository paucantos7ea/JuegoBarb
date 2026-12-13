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

function ramp(shadow, mid) {
  const texture = new THREE.DataTexture(new Uint8Array([shadow, mid, 255]), 3, 1, THREE.RedFormat);
  texture.minFilter = texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

const portrait = ramp(219, 242);
const satin = ramp(163, 224);
const library = new Map();

// Los materiales del catálogo son inmutables para los rigs. Al recolorear
// se cambia la referencia en la malla, nunca el color de la instancia común.
export function material(role, hex) {
  const key = role + ':' + hex;
  if (library.has(key)) return library.get(key);
  const c = new THREE.Color(hex);
  const options = { vertexColors: true, name: role };
  let mat;
  if (role === 'white' || role === 'light') {
    mat = new THREE.MeshBasicMaterial({ ...options, color: c });
  } else if (role === 'gold' || role === 'gem' || role === 'tulle' || role === 'lens') {
    const gold = role === 'gold',
      gauze = role === 'tulle',
      glass = role === 'lens';
    mat = new THREE.MeshStandardMaterial({
      ...options,
      color: c,
      metalness: gold ? 0.78 : 0.12,
      roughness: gold ? 0.28 : gauze ? 0.6 : 0.21,
      envMapIntensity: gold ? 1.15 : 0.85,
      emissive: c,
      emissiveIntensity: gold ? 0.65 : gauze ? 0.25 : 0.4,
      transparent: gauze || glass,
      opacity: gauze ? 0.35 : glass ? 0.58 : 1,
      depthWrite: !gauze && !glass,
      side: gauze ? THREE.DoubleSide : THREE.FrontSide
    });
  } else {
    const skin = role === 'skin',
      hair = role === 'hair',
      cloth = role === 'silk';
    const blush = role === 'blush';
    if (role === 'silk' && hex === 0xff8fc4) c.setHex(0xff9cc6);
    if (role === 'silk' && hex === 0x19306e) c.setHex(0x293d75);
    if (hair && hex === 0x522e1d) c.setHex(0x673c35);
    const diffuse = c.clone().multiplyScalar(skin ? 1.58 : hair ? 1.82 : cloth ? 1.65 : 1.25);
    if (skin || hair) {
      diffuse.r *= skin ? 1.61 : 1.37;
      diffuse.g *= skin ? 1.07 : 1.04;
      diffuse.b *= skin ? 0.86 : 0.91;
    } else if (cloth) diffuse.r *= 1.34;
    mat = new THREE.MeshToonMaterial({
      ...options,
      color: diffuse,
      gradientMap: hair || cloth ? satin : portrait,
      emissive: c,
      emissiveIntensity: skin ? 0.19 : hair ? 0.11 : cloth ? 0.17 : 0.32,
      transparent: blush,
      opacity: blush ? 0.24 : 1,
      depthWrite: !blush,
      side: cloth ? THREE.DoubleSide : THREE.FrontSide
    });
  }
  if (role !== 'hair' && role !== 'silk' && role !== 'skin' && !mat.isMeshStandardMaterial) {
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -0.12;
    mat.polygonOffsetUnits = -1;
  }
  mat.userData.preserveEnvMapIntensity = true;
  mat.userData.preserveRoughness = true;
  library.set(key, mat);
  return mat;
}
