import { blink } from './CharacterGeometry3D.js';
import { GraphicsSync } from '../core/Engine.js';
import * as THREE from 'three';
import { RIDER_POSE as P } from '../world/HorseAnatomy.js';
import { RIDER_LEAN_RANGE, RIDE_MORPH, buildRidingMorphs } from './RidingDrape.js';

export const EMOTE_DEFS = Object.freeze({
  wave: { duration: 2.2, label: 'Saludo Real', fadeIn: 0.25, fadeOut: 0.35 },
  spin: { duration: 1.5, label: 'Giro de Princesa', fadeIn: 0.2, fadeOut: 0.3 },
  curtsy: { duration: 2.4, label: 'Reverencia de Gala', fadeIn: 0.6, fadeOut: 0.65 },
  star: { duration: 2.8, label: 'Pose de Estrella', fadeIn: 0.35, fadeOut: 0.45 }
});

const { sin, cos, abs, min, max, exp } = Math;
const { clamp, smoothstep } = THREE.MathUtils;

function legCapsules(b) {
  const { m, male } = b;
  const list = [];
  for (const leg of b.legs) {
    const s = leg.s;
    const thigh = new THREE.Euler(P.legX, 0, s * P.legZ);
    const shin = new THREE.Euler(P.shinX, 0, s * P.shinZ);
    const hip = new THREE.Vector3(s * m.hipHalfW, m.hipY, 0);
    const knee = new THREE.Vector3(0, -m.thighLen, 0).applyEuler(thigh).add(hip);
    const ankle = new THREE.Vector3(0, -m.shinLen, 0).applyEuler(shin).applyEuler(thigh).add(knee);
    const toe = new THREE.Vector3(0, -0.015, 0.113).applyEuler(shin).applyEuler(thigh).add(ankle);
    list.push(
      { a: hip, b: knee, r: (male ? 0.08 : 0.068) + 0.014 },
      { a: knee, b: ankle, r: (male ? 0.062 : 0.05) + 0.014 },
      { a: ankle, b: toe, r: 0.05 }
    );
  }
  return list;
}

// Cerca de la rodilla el empuje radial puede enviar dos puntos contiguos
// a lados opuestos de la pierna. Se conserva la rama exterior en el mismo
// desplazamiento relativo, sin añadir otra copia del tejido ni otro morph.
function drapeOverKnees(geo, legs, bias, shell) {
  const pos = geo.attributes.position,
    delta = geo.morphAttributes.position[0];
  const dn = geo.morphAttributes.normal[0],
    normal = geo.attributes.normal;
  const draped = new THREE.Float32BufferAttribute(new Float32Array(pos.count * 3), 3);
  const p = new THREE.Vector3(),
    axis = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i).add(axis.fromBufferAttribute(delta, i));
    if (shell) {
      // El forro comparte el patrón de costura. Por debajo de la cadera
      // se mantiene dentro de la campana incluso en una curva cerrada.
      const surface = shell.attributes.position,
        drape = shell.morphAttributes.position[0];
      p.fromBufferAttribute(surface, i).add(axis.fromBufferAttribute(drape, i));
      p.x *= 0.957;
      p.z *= 0.974;
      p.y -= 0.012 * (1 - smoothstep(abs(p.x), 0.07, 0.27));
      delta.setXYZ(i, p.x - pos.getX(i), p.y - pos.getY(i), p.z - pos.getZ(i));
      draped.setXYZ(i, p.x, p.y, p.z);
      continue;
    }
    const s = Math.sign(p.x);
    let x = abs(p.x);
    if (p.y < 0.945 && x > 0.085) {
      for (const { a, b, r } of legs) {
        if (s * a.x < 0) continue;
        axis.subVectors(b, a);
        const t = clamp(((p.y - a.y) * axis.y + (p.z - a.z) * axis.z) / (axis.y ** 2 + axis.z ** 2), 0, 1);
        const d = Math.hypot(p.y - a.y - t * axis.y, p.z - a.z - t * axis.z);
        const radius = r + 0.033 + bias;
        const outside = s * (a.x + t * axis.x) + radius - 0.29 * d;
        const weight = (1 - smoothstep(d, radius * 0.68, radius + 0.105)) * smoothstep(x, 0.085, 0.2);
        x += weight * max(0, outside - x);
      }
      p.x = s * x;
      delta.setX(i, p.x - pos.getX(i));
    }
    draped.setXYZ(i, p.x, p.y, p.z);
  }
  const posed = new THREE.BufferGeometry().setIndex(geo.index).setAttribute('position', draped);
  posed.computeVertexNormals();
  for (let i = 0; i < dn.array.length; i++) dn.array[i] = posed.attributes.normal.array[i] - normal.array[i];
  posed.dispose();
  geo.computeBoundingSphere();
}

export function prepareRide(b) {
  const legs = legCapsules(b),
    targets = [];
  const pelvis = { c: new THREE.Vector3(0, 0.95, 0), r: new THREE.Vector3(0.165, 0.1, 0.125) };
  for (const mesh of b.coat.meshes) {
    const skirt = mesh.parent === b.skirtInner && mesh.userData.skirtPart;
    if (!skirt) {
      if (mesh.parent !== b.outfitGroup) continue;
      mesh.geometry.computeBoundingBox();
      if (mesh.geometry.boundingBox.min.y >= 0.98) continue;
    }
    const role = mesh.material.name;
    const bias =
      mesh.userData.rideBias ?? (role === 'tulle' ? 0.018 : role === 'gold' || role === 'gem' ? 0.006 : 0);
    if (bias) mesh.userData.noMerge = true;
    buildRidingMorphs(mesh, skirt ? 'skirt' : 'spine', legs, pelvis, bias);
    if (skirt)
      drapeOverKnees(
        mesh.geometry,
        legs,
        bias,
        mesh.name === 'petticoat' ? b.skirtInner.getObjectByName('skirt').geometry : null
      );
    targets.push(mesh.morphTargetInfluences);
  }
  return targets;
}

export function applyRideMorphs(targets, w) {
  for (let i = 0; i < targets.length; i++) {
    const weights = targets[i];
    weights[RIDE_MORPH.DRAPE] = w.T;
    weights[RIDE_MORPH.LIFT] = w.T * w.lift;
    weights[RIDE_MORPH.WAVE_S] = w.T * w.waveS;
    weights[RIDE_MORPH.WAVE_C] = w.T * w.waveC;
    weights[RIDE_MORPH.OUT_POS] = w.T * w.outPos;
    weights[RIDE_MORPH.OUT_NEG] = w.T * w.outNeg;
  }
}

export class CharacterMotion {
  riding = false;
  wading = false;
  horse = null;
  weights = { T: 0, lift: 0, waveS: 0, waveC: 0, outPos: 0, outNeg: 0 };
  target = null;
  #local = new THREE.Vector3();
  #inverse = new THREE.Quaternion();
  #events = Array.from({ length: 8 }, () => ({ id: '', seq: 0 }));
  #seq = 0;
  #event = null;
  #age = 0;

  constructor(root) {
    this.root = root;
    this.resetMotion();
  }
  resetMotion() {
    this.time = this.phase = this.gait = this.yaw = this.pitch = 0;
    this.nextBlink = 2.8 + 2.4 * Math.random();
    this.cancelEmote();
  }
  getRideWeights() {
    return this.weights;
  }
  setLookTarget(pos) {
    this.target = pos;
  }
  playEmote(id) {
    if (!Object.hasOwn(EMOTE_DEFS, id)) return false;
    this.#event = this.#events[++this.#seq % this.#events.length];
    this.#event.seq = this.#seq;
    this.#event.id = id;
    this.#age = 0;
    return true;
  }
  cancelEmote() {
    this.#event = null;
  }
  getEmote() {
    return this.#event;
  }

  #gaze(b, dt, lod) {
    let pitch = 0,
      yaw = 0;
    if (this.target && lod < 2) {
      const r = this.root;
      const p = this.#local
        .copy(this.target)
        .sub(r.position)
        .applyQuaternion(this.#inverse.copy(r.quaternion).invert())
        .divide(r.scale);
      yaw = clamp(Math.atan2(p.x, p.z), -0.8, 0.8);
      pitch = clamp(Math.atan2(b.m.headY - p.y, Math.hypot(p.x, p.z)), -0.36, 0.42);
    }
    const k = 1 - exp(-9 * dt);
    this.pitch += (pitch - this.pitch) * k;
    this.yaw += (yaw - this.yaw) * k;
    const elapsed = this.time - this.nextBlink;
    if (elapsed >= 0.14) this.nextBlink = this.time + 2.66 + 2.4 * Math.random();
    blink(b, lod === 0 ? smoothstep(0.07 - abs(elapsed - 0.07), 0, 0.063) : 0);
  }

  #ride(active, speed) {
    const h = this.horse,
      w = this.weights;
    const v = active ? min(1, abs(h?.speed ?? speed) * 0.1) : 0;
    const turn = active ? clamp((h?.yawRate ?? 0) * 0.44, -1, 1) : 0;
    w.T = active ? 1 : 0;
    w.lift = 0.58 * v + (h?.airborne ? 0.25 : 0);
    w.waveS = 0.24 * v * sin(this.time * 7.2);
    w.waveC = 0.24 * v * cos(this.time * 7.2);
    w.outNeg = max(0, turn);
    w.outPos = max(0, -turn);
    return clamp(
      0.028 + 0.14 * v + 0.012 * (h?.accel ?? 0) - 0.5 * (h?.pitch ?? 0),
      RIDER_LEAN_RANGE.min,
      RIDER_LEAN_RANGE.max
    );
  }

  update(b, dt, state, speed, lod) {
    b.parts.setLod(lod);
    b.coat.setLod(lod);
    const ride = this.riding || state === 'riding';
    const run = state === 'run',
      moving = run || state === 'walk';
    const jump = state === 'jump',
      dance = state === 'dance';
    const talk = state === 'talk',
      pose = state === 'pose';
    const t = (this.time += dt);
    this.phase += dt * (run ? 9.6 : 5.9) * (this.wading ? 0.71 : 1) * (1 + 0.025 * min(10, speed));
    this.gait += ((moving && !ride ? 1 : 0) - this.gait) * (1 - exp(-dt * 13));
    const step = sin(this.phase) * this.gait;
    const beat = sin(3.55 * t),
      breath = lod ? 0 : 0.009 * sin(2.4 * t);
    const id = this.#event?.id;
    let spin = 0,
      pulse = 0;
    if (id) {
      const def = EMOTE_DEFS[id],
        age = (this.#age += dt);
      pulse = smoothstep(age, 0, def.fadeIn) * smoothstep(def.duration - age, 0, def.fadeOut);
      if (id === 'spin') spin = 2 * Math.PI * smoothstep(age, 0, def.duration);
      if (age >= def.duration) this.cancelEmote();
    }
    const bow = id === 'curtsy' ? pulse : 0;
    const star = id === 'star' ? pulse : 0;
    const lean = this.#ride(ride, speed);
    this.#gaze(b, dt, lod);
    const sway = dance ? 0.115 * beat : pose ? 0.089 : breath * 0.6;
    b.body.position.y = ride
      ? 0
      : (run ? 0.046 : 0.022) * abs(step) - 0.081 * bow + (dance ? 0.039 * abs(beat) : 0);
    b.body.rotation.set(0, ride ? 0 : spin + (dance ? 0.49 * beat : 0), 0);
    // El crupier suma su inclinación y resuelve ambos brazos tras este paso.
    b.spine.rotation.set(
      ride ? lean : 0.32 * bow + breath * 0.4 + this.gait * (run ? 0.14 : 0.042),
      ride ? 0 : 0.095 * step + (pose ? 0.29 : 0),
      ride ? -0.36 * (this.horse?.bank ?? 0) : sway
    );
    b.head.rotation.set(
      this.pitch + (ride ? -0.52 * lean : talk ? 0.063 * sin(t * 7) : 0),
      this.yaw + (lod || ride || this.target ? 0 : 0.03 * sin(t * 1.3)),
      ride ? 0 : -0.68 * sway
    );
    b.skirt.rotation.set(ride ? 0 : -0.053 * abs(step), ride ? 0 : 0.06 * step, ride ? 0 : -0.3 * sway);
    const wind = GraphicsSync.uWindStrength.value,
      clock = GraphicsSync.uTime.value;
    const flow = (ride ? 0.35 : 1) * (lod === 2 ? 0 : 1);
    b.swing.rotation.set(
      flow * (0.021 * wind * sin(clock * 1.9) + 0.013 * min(9, abs(speed))),
      flow * 0.036 * wind * cos(clock * 1.6),
      flow * (0.037 * step + 0.022 * wind * sin(clock * 2.15))
    );
    const gown = b.style !== 'riding' && b.style !== 'prince' && b.style !== 'chic_midi';
    for (let i = 0; i < 2; i++) {
      const arm = b.arms[i],
        leg = b.legs[i],
        s = arm.s;
      const wave = id === 'wave' && s < 0 ? pulse : 0;
      const reach = 2.18 * star + 1.23 * wave + (dance ? 0.97 + 0.52 * s * beat : pose && s > 0 ? 0.8 : 0);
      const swing = s * step * (run ? 0.74 : 0.43);
      arm.shoulder.rotation.set(
        ride ? P.armX : swing - 0.055 - 0.32 * wave,
        0,
        s * (ride ? P.armZ : (gown ? 0.32 : 0.123) + reach + breath + 0.17 * bow)
      );
      arm.fore.rotation.set(
        ride ? P.foreX : -0.105 - (run ? 0.58 : 0) - (talk ? 0.39 + 0.21 * s * beat : 0) - 0.38 * wave,
        0,
        s * (ride ? P.foreZ : wave * (1.12 + 0.32 * sin(14 * t)) + 0.055 * star)
      );
      const bend = this.gait * max(0, s * cos(this.phase)) * (gown ? 0.49 : 1);
      leg.thigh.rotation.set(
        ride ? P.legX : jump ? -0.52 + s * 0.21 : -swing * (gown ? 0.49 : 1) - 0.44 * bow - 0.18 * bend,
        0,
        ride ? s * P.legZ : 0
      );
      leg.shin.rotation.set(
        ride ? P.shinX : jump ? 0.91 : 0.88 * bow + bend * (run ? 1.12 : 0.52),
        0,
        ride ? s * P.shinZ : 0
      );
      leg.foot.rotation.set(ride ? -0.22 : -0.34 * bend, 0, 0);
    }
  }
}
