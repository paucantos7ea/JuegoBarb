import * as THREE from 'three';
import { CatalogData } from './catalog/CatalogData.js';
import {
  buildSkeleton,
  buildBody,
  buildFace,
  changeIris,
  buildHair,
  hairStyle,
  buildClothes,
  buildAccessory
} from './CharacterGeometry3D.js';
import { CharacterMotion, prepareRide, applyRideMorphs } from './CharacterMotion.js';

function appearance(previous, config) {
  const avatar = CatalogData.getAvatar(config?.avatarId ?? previous?.avatarId);
  const a = previous?.avatarId === avatar.id ? { ...previous } : CatalogData.getDefaultAppearance(avatar.id);
  if (config) for (const [key, value] of Object.entries(config)) if (value !== undefined) a[key] = value;
  a.avatarId = avatar.id;
  a.outfitId = CatalogData.getOutfit(a.outfitId).id;
  a.skinId = CatalogData.getSkinTone(a.skinId).id;
  a.hairColorId = CatalogData.getHairColor(a.hairColorId).id;
  a.eyeColorId = CatalogData.getEyeColor(a.eyeColorId).id;
  a.hairId = CatalogData.normalizeHairId(a.hairId);
  const ids = Array.isArray(a.accessories) ? a.accessories : [];
  a.accessories = CatalogData.ACCESSORIES.map((item) => item.id).filter(
    (id) => ids.includes(id) && !(id === 'tiara' && ids.includes('corona'))
  );
  return a;
}
function handPosition(hand, root, out) {
  out.set(0, 0, 0);
  for (let node = hand; node !== root; node = node.parent) {
    node.updateMatrix();
    out.applyMatrix4(node.matrix);
  }
}
export class CharacterRig {
  static AVATARS = CatalogData.AVATARS;
  static OUTFITS = CatalogData.OUTFITS;
  static HAIRSTYLES = CatalogData.HAIRSTYLES;
  static HAIR_COLORS = CatalogData.HAIR_COLORS;
  static SKIN_TONES = CatalogData.SKIN_TONES;
  static EYE_COLORS = CatalogData.EYE_COLORS;
  static ACCESSORIES = CatalogData.ACCESSORIES;

  #root = new THREE.Group();
  #body = new THREE.Group();
  #motion = new CharacterMotion(this.#root);
  #appearance;
  #bones = null;
  #targets = null;
  #extras = new Map();
  constructor(initialAppearance = null, _textureFactory = null) {
    this.#appearance = appearance(null, initialAppearance);
    this.#root.rotation.order = 'YXZ';
    this.#root.userData.isCharacter = true;
    this.#body.name = 'bodyGroup';
    this.#root.add(this.#body);
  }
  init() {
    if (!this.#bones) this.#dress(null);
    return this.#root;
  }
  getRoot() {
    return this.#root;
  }
  getAppearance() {
    const { avatarId, outfitId, hairId, hairColorId, skinId, eyeColorId, accessories } = this.#appearance;
    return { avatarId, outfitId, hairId, hairColorId, skinId, eyeColorId, accessories: accessories.slice() };
  }
  applyAppearance(config) {
    if (!config) return;
    const old = this.#appearance;
    this.#appearance = appearance(old, config);
    if (this.#bones) this.#dress(old);
  }
  #dress(old) {
    const a = this.#appearance,
      gender = CatalogData.getAvatar(a.avatarId).gender;
    if (this.#bones?.gender !== gender) {
      this.#release();
      this.#bones = buildSkeleton(this.#body, gender, this.#motion.uniforms);
      old = null;
    }
    const b = this.#bones;
    if (!old || old.heightScale !== a.heightScale) this.#root.scale.setScalar(a.heightScale ?? 1);
    if (!old || old.skinId !== a.skinId) {
      b.skin?.dispose();
      b.face?.dispose();
      b.skin = buildBody(b, a);
      b.face = buildFace(b, a);
    } else if (old.eyeColorId !== a.eyeColorId) changeIris(b, a.eyeColorId);
    const style = hairStyle(a, b.male);
    if (!old || style !== hairStyle(old, b.male) || a.hairColorId !== old.hairColorId) {
      b.hair?.dispose();
      b.hair = buildHair(b, a, style);
    }
    if (
      !old ||
      a.outfitId !== old.outfitId ||
      a.courtPalette !== old.courtPalette ||
      a.courtSilhouette !== old.courtSilhouette ||
      a.highRes !== old.highRes
    ) {
      this.#targets = null;
      b.coat?.dispose();
      b.coat = buildClothes(b, a);
      if (this.#motion.riding) this.#mount();
    }
    for (const [id, part] of this.#extras) {
      if (a.accessories.includes(id)) continue;
      part.dispose();
      this.#extras.delete(id);
    }
    for (const id of a.accessories) if (!this.#extras.has(id)) this.#extras.set(id, buildAccessory(b, id));
    if (!old) this.update(0);
  }
  #mount() {
    if (this.#bones && !this.#targets) this.#targets = prepareRide(this.#bones);
    if (this.#targets) applyRideMorphs(this.#targets, this.#motion.weights);
  }
  setRidingMode(isRiding, horseData = null) {
    const m = this.#motion;
    m.horse = isRiding ? horseData : null;
    if (m.riding === isRiding) return;
    m.riding = isRiding;
    m.weights.T = isRiding ? 1 : 0;
    this.#motion.uniforms.uRideFactor.value = m.weights.T;
    if (isRiding) this.#mount();
    else if (this.#targets) applyRideMorphs(this.#targets, m.weights);
  }
  update(dt, animState = 'idle', speed = 0, lod = 0) {
    if (!this.#bones) return;
    this.#motion.update(this.#bones, dt, animState, speed, lod);
    if (this.#targets) applyRideMorphs(this.#targets, this.#motion.weights);
  }
  getHandPositions(outL, outR) {
    if (!this.#bones) return false;
    handPosition(this.#bones.arms[0].hand, this.#root, outL);
    handPosition(this.#bones.arms[1].hand, this.#root, outR);
    return true;
  }
  setWading(active) {
    this.#motion.wading = active;
  }
  setLookTarget(pos) {
    this.#motion.setLookTarget(pos);
  }
  playEmote(id) {
    return this.#motion.playEmote(id);
  }
  cancelEmote() {
    this.#motion.cancelEmote();
  }
  getEmote() {
    return this.#motion.getEmote();
  }
  resetMotion() {
    this.#motion.resetMotion();
    this.update(0);
  }
  setOutlineEnabled(_enabled) {}
  setStickerOutlineEnabled(_enabled) {}
  #release() {
    if (!this.#bones) return;
    for (const extra of this.#extras.values()) extra.dispose();
    this.#extras.clear();
    const b = this.#bones;
    b.skin.dispose();
    b.face.dispose();
    b.hair.dispose();
    b.coat.dispose();
    this.#body.clear();
    this.#bones = null;
    this.#targets = null;
  }
  dispose() {
    this.#release();
    this.setRidingMode(false);
    this.setLookTarget(null);
    this.resetMotion();
  }
}
