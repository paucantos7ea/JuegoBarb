import * as THREE from 'three';
import { CatalogData } from './catalog/CatalogData.js';
import {
  buildSkeleton,
  buildAnatomy,
  buildClothes,
  buildHair,
  buildAccessory,
  hairStyle,
  retint
} from './CharacterGeometry3D.js';
import { CharacterMotion, prepareRide, applyRideMorphs } from './CharacterMotion.js';

function normalize(old, config) {
  const avatar = CatalogData.getAvatar(config?.avatarId ?? old?.avatarId);
  const base = !old || avatar.id !== old.avatarId ? CatalogData.getDefaultAppearance(avatar.id) : old;
  const ap = { ...base };
  if (config) {
    for (const [k, v] of Object.entries(config)) if (v !== undefined) ap[k] = v;
  }
  ap.avatarId = avatar.id;
  ap.outfitId = CatalogData.getOutfit(ap.outfitId).id;
  ap.hairId = CatalogData.normalizeHairId(ap.hairId);
  ap.hairColorId = CatalogData.getHairColor(ap.hairColorId).id;
  ap.eyeColorId = CatalogData.getEyeColor(ap.eyeColorId).id;
  ap.skinId = CatalogData.getSkinTone(ap.skinId).id;
  const ids = Array.isArray(ap.accessories) ? ap.accessories : [];
  ap.accessories = CatalogData.ACCESSORIES.map((a) => a.id).filter(
    (id) => ids.includes(id) && !(id === 'tiara' && ids.includes('corona'))
  );
  return ap;
}

function localHand(hand, root, out) {
  out.set(0, 0, 0);
  for (let bone = hand; bone !== root; bone = bone.parent) {
    bone.updateMatrix();
    out.applyMatrix4(bone.matrix);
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
  #bones = null;
  #accessories = new Map();
  #appearance;
  #targets = null;

  constructor(initialAppearance = null, _textureFactory = null) {
    this.#appearance = normalize(null, initialAppearance);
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
    const prev = this.#appearance;
    this.#appearance = normalize(prev, config);
    if (this.#bones) this.#dress(prev);
  }

  #dress(prev) {
    const ap = this.#appearance,
      gender = CatalogData.getAvatar(ap.avatarId).gender;
    if (this.#bones?.gender !== gender) {
      this.#release();
      this.#bones = buildSkeleton(this.#body, gender);
      buildAnatomy(this.#bones, ap);
      prev = null;
    }
    const b = this.#bones;
    if (!prev || prev.heightScale !== ap.heightScale) this.#root.scale.setScalar(ap.heightScale ?? 1);
    const style = hairStyle(ap, b.male);
    if (!prev || style !== hairStyle(prev, b.male)) {
      b.locks?.dispose();
      buildHair(b, ap, style);
    }
    if (
      !prev ||
      ap.outfitId !== prev.outfitId ||
      ap.courtPalette !== prev.courtPalette ||
      ap.courtSilhouette !== prev.courtSilhouette ||
      ap.highRes !== prev.highRes
    ) {
      this.#targets = null;
      b.coat?.dispose();
      buildClothes(b, ap);
      if (this.#motion.riding) this.#mount();
    }
    if (
      prev &&
      (ap.skinId !== prev.skinId || ap.eyeColorId !== prev.eyeColorId || ap.hairColorId !== prev.hairColorId)
    )
      retint(b, ap);
    for (const [id, parts] of this.#accessories) {
      if (!ap.accessories.includes(id)) {
        parts.dispose();
        this.#accessories.delete(id);
      }
    }
    for (const id of ap.accessories) {
      if (!this.#accessories.has(id)) this.#accessories.set(id, buildAccessory(b, id));
    }
    if (!prev) this.update(0);
  }

  #mount() {
    if (this.#bones && !this.#targets) this.#targets = prepareRide(this.#bones);
    if (this.#targets) applyRideMorphs(this.#targets, this.#motion.getRideWeights());
  }
  setRidingMode(isRiding, horseData = null) {
    const m = this.#motion;
    m.horse = isRiding ? horseData : null;
    if (m.riding === isRiding) return;
    m.riding = isRiding;
    m.weights.T = isRiding ? 1 : 0;
    if (isRiding) this.#mount();
    else if (this.#targets) applyRideMorphs(this.#targets, m.weights);
  }
  update(dt, animState = 'idle', speed = 0, lod = 0) {
    if (!this.#bones) return;
    this.#motion.update(this.#bones, dt, animState, speed, lod);
    if (this.#targets) applyRideMorphs(this.#targets, this.#motion.getRideWeights());
  }
  getHandPositions(outL, outR) {
    if (!this.#bones) return false;
    localHand(this.#bones.arms[0].hand, this.#root, outL);
    localHand(this.#bones.arms[1].hand, this.#root, outR);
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
  getEmote() {
    return this.#motion.getEmote();
  }
  cancelEmote() {
    this.#motion.cancelEmote();
  }
  resetMotion() {
    this.#motion.resetMotion();
  }
  setOutlineEnabled(_enabled) {}
  setStickerOutlineEnabled(_enabled) {}

  #release() {
    if (!this.#bones) return;
    this.#targets = null;
    for (const parts of this.#accessories.values()) parts.dispose();
    this.#accessories.clear();
    const b = this.#bones;
    b.parts.dispose();
    b.locks.dispose();
    b.coat.dispose();
    this.#body.clear();
    this.#bones = null;
  }
  dispose() {
    this.#release();
    this.setRidingMode(false);
    this.setLookTarget(null);
    this.resetMotion();
  }
}
