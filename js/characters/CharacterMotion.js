import * as THREE from 'three';
import { RIDER_POSE as P } from '../world/HorseAnatomy.js';
import { RIDER_LEAN_RANGE, RIDE_MORPH, buildRidingMorphs } from './RidingDrape.js';
import { motionUniforms } from './CharacterMaterials.js';

export const EMOTE_DEFS = Object.freeze({
  wave: { duration: 2.2, label: 'Saludo Real', fadeIn: 0.25, fadeOut: 0.35 },
  spin: { duration: 1.5, label: 'Giro de Princesa', fadeIn: 0.2, fadeOut: 0.3 },
  curtsy: { duration: 2.4, label: 'Reverencia de Gala', fadeIn: 0.6, fadeOut: 0.65 },
  star: { duration: 2.8, label: 'Pose de Estrella', fadeIn: 0.35, fadeOut: 0.45 }
});

const { min, max, sin, cos, abs, exp, atan2, hypot, PI } = Math;
const { clamp, smoothstep } = THREE.MathUtils;

// El empuje radial de una cápsula puede elegir la cara interior cerca de
// la rodilla. Proyectar el paño en la rama exterior en el plano yz evita
// que dos muestras vecinas se plieguen a lados opuestos de la misma pierna.
function ribbonOnSkirt(point, shell, waist, offset) {
  // La cinta queda apoyada en la misma celda de la campana, incluso en la
  // parte cóncava sobre la grupa. Reutiliza el desplazamiento de reposo.
  const { columns, rows, length } = shell.userData;
  const u = ((atan2(point.x, point.z) / (2 * PI) + 1) % 1) * columns;
  const v = clamp((waist - point.y) / length, 0, 0.999) * rows;
  const i = Math.floor(u),
    j = Math.floor(v),
    t = smoothstep(v, 0, rows * 0.22);
  const position = shell.attributes.position,
    delta = shell.morphAttributes.position[0];
  const x = point.x,
    y = point.y,
    z = point.z;
  point.set(0, 0, 0);
  for (let row = 0; row < 2; row++)
    for (let col = 0; col < 2; col++) {
      const index = (j + row) * columns + ((i + col) % columns);
      const weight = (row ? v - j : 1 - v + j) * (col ? u - i : 1 - u + i);
      point.addScaledVector(offset.fromBufferAttribute(position, index), weight);
      point.addScaledVector(offset.fromBufferAttribute(delta, index), weight);
    }
  point.x = x + (point.x * 1.04 - x) * t;
  point.y = y + (point.y + 0.039 - y) * t;
  point.z = z + (point.z - 0.017 - z) * t;
}
function fitKnees(mesh, capsules, bias, shell, waist) {
  const g = mesh.geometry,
    base = g.attributes.position,
    delta = g.morphAttributes.position[0];
  const posed = new THREE.BufferAttribute(new Float32Array(base.count * 3), 3);
  const point = new THREE.Vector3(),
    offset = new THREE.Vector3();
  for (let i = 0; i < base.count; i++) {
    point.fromBufferAttribute(base, i).add(offset.fromBufferAttribute(delta, i));
    if (mesh.name.startsWith('ribbon') && shell) {
      point.fromBufferAttribute(base, i);
      ribbonOnSkirt(point, shell, waist, offset);
    } else if (mesh.name === 'petticoat' && shell) {
      point
        .fromBufferAttribute(shell.attributes.position, i)
        .add(offset.fromBufferAttribute(shell.morphAttributes.position[0], i));
      point.x *= 0.966;
      point.z *= 0.973;
      point.y -= 0.014;
    } else if (point.y < 0.94 && abs(point.x) > 0.065) {
      const sign = Math.sign(point.x);
      let x = abs(point.x);
      for (const { a, b, r } of capsules) {
        if (sign * a.x < 0) continue;
        const dy = b.y - a.y,
          dz = b.z - a.z;
        const t = clamp(((point.y - a.y) * dy + (point.z - a.z) * dz) / (dy * dy + dz * dz), 0, 1);
        const d = hypot(point.y - a.y - t * dy, point.z - a.z - t * dz);
        const radius = r + 0.039 + bias;
        const envelope = sign * (a.x + (b.x - a.x) * t) + radius - 0.24 * d;
        const w = smoothstep(x, 0.065, 0.185) * (1 - smoothstep(d, radius * 0.68, radius + 0.11));
        x += w * max(0, envelope - x);
      }
      point.x = sign * x;
    }
    posed.setXYZ(i, point.x, point.y, point.z);
    delta.setXYZ(i, point.x - base.getX(i), point.y - base.getY(i), point.z - base.getZ(i));
  }
  const temp = new THREE.BufferGeometry().setIndex(g.index).setAttribute('position', posed);
  temp.computeVertexNormals();
  const dn = g.morphAttributes.normal[0].array;
  for (let i = 0; i < dn.length; i++) dn[i] = temp.attributes.normal.array[i] - g.attributes.normal.array[i];
  temp.dispose();
  g.computeBoundingSphere();
}
export function prepareRide(b) {
  const { m, male } = b,
    capsules = [],
    targets = [];
  const pelvis = { c: new THREE.Vector3(0, 0.95, 0), r: new THREE.Vector3(0.165, 0.1, 0.125) };
  for (const { s } of b.legs) {
    const upper = new THREE.Euler(P.legX, 0, s * P.legZ);
    const lower = new THREE.Euler(P.shinX, 0, s * P.shinZ);
    const hip = new THREE.Vector3(s * m.hipHalfW, m.hipY, 0);
    const knee = new THREE.Vector3(0, -m.thighLen, 0).applyEuler(upper).add(hip);
    const ankle = new THREE.Vector3(0, -m.shinLen, 0).applyEuler(lower).applyEuler(upper).add(knee);
    const toe = new THREE.Vector3(0, -0.015, 0.113).applyEuler(lower).applyEuler(upper).add(ankle);
    capsules.push(
      { a: hip, b: knee, r: (male ? 0.08 : 0.068) + 0.014 },
      { a: knee, b: ankle, r: (male ? 0.062 : 0.05) + 0.014 },
      { a: ankle, b: toe, r: 0.05 }
    );
  }
  let shell = null;
  for (const mesh of b.coat.meshes) {
    const skirt = mesh.userData.skirtPart === true;
    if (!skirt) {
      if (mesh.parent !== b.outfitGroup) continue;
      mesh.geometry.computeBoundingBox();
      if (mesh.geometry.boundingBox.min.y >= 0.98) continue;
    }
    const role = mesh.material.name;
    const bias =
      mesh.userData.rideBias ?? (role === 'tulle' ? 0.018 : role === 'gold' || role === 'gem' ? 0.006 : 0);
    if (bias !== 0) mesh.userData.noMerge = true;
    buildRidingMorphs(mesh, skirt ? 'skirt' : 'spine', capsules, pelvis, bias);
    if (skirt) fitKnees(mesh, capsules, bias, shell, m.waistY);
    if (mesh.name === 'skirt') shell = mesh.geometry;
    targets.push(mesh.morphTargetInfluences);
  }
  return targets;
}
export function applyRideMorphs(targets, w) {
  for (let i = 0; i < targets.length; i++) {
    const inf = targets[i];
    inf[RIDE_MORPH.DRAPE] = w.T;
    inf[RIDE_MORPH.LIFT] = w.T * w.lift;
    inf[RIDE_MORPH.WAVE_S] = w.T * w.waveS;
    inf[RIDE_MORPH.WAVE_C] = w.T * w.waveC;
    inf[RIDE_MORPH.OUT_POS] = w.T * w.outPos;
    inf[RIDE_MORPH.OUT_NEG] = w.T * w.outNeg;
  }
}

// Euler semiimplícito con subpasos. Cada eje conserva velocidad entre fotogramas.
class Spring {
  constructor(stiffness, damping) {
    this.stiffness = stiffness;
    this.damping = damping;
    this.reset();
  }
  reset() {
    this.x = this.y = this.z = this.vx = this.vy = this.vz = 0;
  }
  follow(bone, dt, x, y, z, gain) {
    if (!bone) return;
    if (gain === 0) {
      this.reset();
      bone.rotation.set(0, 0, 0);
      return;
    }
    const steps = max(1, Math.ceil(dt * 120)),
      h = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.vx += h * (this.stiffness * (x * gain - this.x) - this.damping * this.vx);
      this.vy += h * (this.stiffness * (y * gain - this.y) - this.damping * this.vy);
      this.vz += h * (this.stiffness * (z * gain - this.z) - this.damping * this.vz);
      this.x += h * this.vx;
      this.y += h * this.vy;
      this.z += h * this.vz;
    }
    bone.rotation.set(this.x, this.y, this.z);
  }
}
export class CharacterMotion {
  uniforms = motionUniforms();
  weights = { T: 0, lift: 0, waveS: 0, waveC: 0, outPos: 0, outNeg: 0 };
  target = null;
  riding = false;
  horse = null;
  wading = false;
  local = new THREE.Vector3();
  inverse = new THREE.Quaternion();
  last = new THREE.Vector3();
  springs = [
    new Spring(108, 15),
    new Spring(72, 10),
    new Spring(81, 11),
    new Spring(95, 13),
    new Spring(85, 12),
    new Spring(119, 15),
    new Spring(66, 10),
    new Spring(98, 12),
    new Spring(108, 12)
  ];
  event = null;
  seq = 0;
  constructor(root) {
    this.root = root;
    this.resetMotion();
  }
  resetMotion() {
    this.time = this.step = this.gait = this.yaw = this.pitch = this.age = this.headRate = 0;
    this.jumpAge = 0;
    this.first = true;
    this.blinkAt = 2.4 + Math.random() * 2.2;
    this.event = null;
    this.gain = 1;
    this.uniforms.uMoveVel.value.set(0, 0);
    this.uniforms.uVerticalVel.value = this.uniforms.uTurnVel.value = 0;
    this.uniforms.uRideFactor.value = this.riding ? 1 : 0;
    this.uniforms.uSwayAmp.value = 1;
    for (let i = 0; i < this.springs.length; i++) this.springs[i].reset();
  }
  playEmote(id) {
    if (!Object.hasOwn(EMOTE_DEFS, id)) return false;
    this.event = { id, seq: ++this.seq };
    this.age = 0;
    return true;
  }
  getEmote() {
    return this.event;
  }
  cancelEmote() {
    this.event = null;
  }
  setLookTarget(pos) {
    this.target = pos;
  }
  gaze(b, dt, lod) {
    let x = 0,
      y = 0;
    if (this.target && lod < 2) {
      const r = this.root;
      const v = this.local
        .copy(this.target)
        .sub(r.position)
        .applyQuaternion(this.inverse.copy(r.quaternion).invert())
        .divide(r.scale);
      x = clamp(atan2(v.x, v.z), -0.8, 0.8);
      y = clamp(atan2(b.m.headY - v.y, hypot(v.x, v.z)), -0.34, 0.41);
    }
    const k = 1 - exp(-10 * dt);
    this.headRate = ((x - this.yaw) * k) / max(dt, 0.001);
    this.yaw += k * (x - this.yaw);
    this.pitch += k * (y - this.pitch);
    const t = this.time - this.blinkAt;
    if (t > 0.19) this.blinkAt = this.time + 2.56 + Math.random() * 2.4;
    const blink = lod === 0 ? smoothstep(0.09 - abs(t - 0.09), 0, 0.078) : 0;
    for (let i = 0; i < 2; i++) {
      b.eyes[i].rotation.set(this.pitch * 0.28 - 0.047, this.yaw * 0.21 + (i ? 1 : -1) * 0.209, 0);
      const lid = b.lids[i],
        angle = blink * (b.male ? 1.09 : 1.39);
      if (angle !== lid.rotation.x) {
        lid.rotation.x = angle;
        // La normal de contacto queda en el marco de la cara durante el cierre.
        const data = lid.userData,
          normal = data.normal,
          c = cos(angle),
          s = sin(angle);
        const base = data.open.normals,
          end = data.closed.normals;
        for (let j = 0; j < normal.count; j++) {
          const k = 3 * j;
          const x = base[k] + blink * (end[k] - base[k]);
          const y = base[k + 1] + blink * (end[k + 1] - base[k + 1]);
          const z = base[k + 2] + blink * (end[k + 2] - base[k + 2]);
          normal.setXYZ(j, x, y * c + z * s, z * c - y * s);
        }
        for (let k = 0; k < data.color.array.length; k++) {
          data.color.array[k] = data.open.colors[k] + blink * (data.closed.colors[k] - data.open.colors[k]);
        }
        normal.needsUpdate = data.color.needsUpdate = true;
      }
    }
  }
  ridePose(ride, speed) {
    const w = this.weights,
      h = this.horse,
      v = ride ? min(1, abs(h?.speed ?? speed) / 10) : 0;
    const turn = clamp((h?.yawRate ?? 0) * 0.44, -1, 1);
    w.T = ride ? 1 : 0;
    w.lift = v * 0.58 + (h?.airborne ? 0.25 : 0);
    w.waveS = v * 0.24 * sin(this.time * 7.2);
    w.waveC = v * 0.24 * cos(this.time * 7.2);
    w.outPos = max(0, -turn);
    w.outNeg = max(0, turn);
    return clamp(
      0.028 + 0.14 * v + 0.012 * (h?.accel ?? 0) - 0.5 * (h?.pitch ?? 0),
      RIDER_LEAN_RANGE.min,
      RIDER_LEAN_RANGE.max
    );
  }
  dynamics(b, dt, state, speed, lod, stride, spinRate, ride) {
    const u = this.uniforms,
      r = this.root,
      pos = r.position,
      a = r.rotation.y;
    const inv = this.first || dt === 0 ? 0 : 1 / dt;
    const dx = (pos.x - this.last.x) * inv,
      dz = (pos.z - this.last.z) * inv;
    const yaw = a - (this.lastAngle ?? a);
    const vertical = (pos.y - this.last.y) * inv;
    this.jumpAge = state === 'jump' ? this.jumpAge + dt : 0;
    const jumpSpeed = this.jumpAge > 0 && abs(vertical) < 0.001 ? 4.5 - 11 * this.jumpAge : vertical;
    const k = 1 - exp(-8 * dt);
    const v = u.uMoveVel.value,
      moving = state === 'walk' || state === 'run' || state === 'jump';
    const lateral = dx * cos(a) - dz * sin(a);
    const forward = dz * cos(a) + dx * sin(a);
    const vel = abs(dx) + abs(dz) > 0.001 ? forward : speed;
    v.x += k * ((moving ? clamp(lateral, -6, 6) : 0) - v.x);
    v.y += k * ((moving ? clamp(vel, -7, 7) : 0) - v.y);
    u.uTurnVel.value += k * (clamp(atan2(sin(yaw), cos(yaw)) * inv + spinRate, -8, 8) - u.uTurnVel.value);
    u.uVerticalVel.value += k * (clamp(jumpSpeed, -7, 7) - u.uVerticalVel.value);
    u.uRideFactor.value += (ride ? 1 - u.uRideFactor.value : -u.uRideFactor.value) * (1 - exp(-21 * dt));
    this.last.copy(pos);
    this.first = false;
    this.lastAngle = a;
    this.gain += ((lod >= 2 ? 0 : 1) - this.gain) * k;
    if (this.gain < 0.002) this.gain = 0;
    u.uSwayAmp.value = this.gain;
    const s = this.springs,
      g = this.gain,
      f = ride ? 0 : g;
    const run = v.y * 0.2,
      turn = u.uTurnVel.value * 0.155;
    const up = clamp(-u.uVerticalVel.value * 0.2, -1, 1) + (state === 'jump' ? 0.36 : 0);
    const beat = cos(this.step) * this.gait;
    s[0].follow(
      b.skirtPivot,
      dt,
      0.052 * run + 0.025 * up,
      -0.19 * turn + 0.044 * stride,
      -0.043 * stride - 0.025 * v.x,
      f
    );
    s[5].follow(
      b.hairUpperPivot,
      dt,
      0.18 * run + 0.1 * up + 0.033 * beat - b.head.rotation.x * 0.75,
      -0.22 * turn - 0.048 * this.headRate,
      0.075 * stride - 0.13 * turn,
      g
    );
    s[6].follow(b.hairLowerPivot, dt, s[5].x * 0.48 + 0.065 * beat, 0.59 * s[5].y, 0.73 * s[5].z + 0.043 * beat, g);
    for (let i = 0; i < 2; i++) {
      const sign = i ? -1 : 1;
      s[i + 1].follow(
        i ? b.ribbonR : b.ribbonL,
        dt,
        0.21 * run + 0.13 * up + sign * 0.073 * beat,
        -0.15 * turn,
        0.09 * stride + 0.063 * sign * abs(turn),
        f
      );
      s[i + 3].follow(
        i ? b.coatTailR : b.coatTailL,
        dt,
        0.22 * run + 0.14 * up + 0.055 * sign * stride,
        -0.11 * turn,
        0.063 * sign * abs(turn) + 0.052 * beat,
        f
      );
      s[i + 7].follow(
        i ? b.sideLockR : b.sideLockL,
        dt,
        0.08 * run + 0.06 * up + 0.043 * sign * beat,
        -0.036 * this.headRate,
        0.034 * stride - 0.12 * turn,
        g
      );
    }
  }
  update(b, dt, state, speed, lod) {
    dt = clamp(dt, 0, 0.05);
    b.skin.setLod(lod);
    b.face.setLod(lod);
    b.hair.setLod(lod);
    b.coat.setLod(lod);
    const ride = this.riding || state === 'riding',
      run = state === 'run',
      dance = state === 'dance',
      talk = state === 'talk',
      pose = state === 'pose',
      jump = state === 'jump';
    const t = (this.time += dt);
    this.step += dt * (run ? 10.3 : 6.1) * (this.wading ? 0.68 : 1);
    this.gait += ((!ride && (run || state === 'walk') ? 1 : 0) - this.gait) * (1 - exp(-14 * dt));
    const stride = sin(this.step) * this.gait,
      beat = sin(3.6 * t),
      breath = lod ? 0 : 0.008 * sin(t * 2.35);
    const id = this.event?.id;
    let spin = 0,
      spinRate = 0,
      envelope = 0;
    if (id) {
      const def = EMOTE_DEFS[id],
        age = (this.age += dt);
      envelope = smoothstep(age, 0, def.fadeIn) * smoothstep(def.duration - age, 0, def.fadeOut);
      if (id === 'spin') {
        const q = min(1, age / def.duration);
        spin = 2 * PI * smoothstep(q, 0, 1);
        spinRate = (12 * PI * q * (1 - q)) / def.duration;
      }
      if (age >= def.duration) this.cancelEmote();
    }
    this.gaze(b, dt, lod);
    const lean = this.ridePose(ride, speed);
    const bow = id === 'curtsy' ? envelope : 0,
      star = id === 'star' ? envelope : 0;
    const sway = dance ? beat * 0.11 : pose ? 0.085 : 0.5 * breath;
    b.body.position.y = ride
      ? 0
      : abs(stride) * (run ? 0.039 : 0.019) - bow * 0.067 + (dance ? 0.044 * abs(beat) : 0);
    b.body.rotation.y = ride ? 0 : spin + (dance ? beat * 0.55 : 0);
    b.spine.rotation.set(
      ride ? lean : 0.31 * bow + breath * 0.5 + this.gait * (run ? 0.13 : 0.041),
      ride ? 0 : 0.084 * stride + (pose ? 0.29 : 0),
      ride ? -0.36 * (this.horse?.bank ?? 0) : sway
    );
    b.head.rotation.set(
      this.pitch + (ride ? -0.52 * lean : talk ? 0.056 * sin(t * 7) : 0),
      this.yaw + (this.target || lod ? 0 : 0.032 * sin(t * 1.25)),
      ride ? 0 : -0.68 * sway
    );
    this.dynamics(b, dt, state, speed, lod, stride, spinRate, ride);
    const gown = b.style !== 'prince' && b.style !== 'riding' && b.style !== 'chic_midi';
    for (let i = 0; i < 2; i++) {
      const arm = b.arms[i],
        leg = b.legs[i],
        s = arm.s;
      const wave = id === 'wave' && i ? envelope : 0;
      const reach = 2.14 * star + 1.23 * wave + (dance ? 0.93 + s * beat * 0.45 : pose && !i ? 0.77 : 0);
      const swing = s * stride * (run ? 0.72 : 0.42);
      arm.shoulder.rotation.set(
        ride ? P.armX : swing - 0.05 - 0.35 * wave,
        0,
        s * (ride ? P.armZ : (gown ? 0.326 : 0.132) + reach + breath + 0.18 * bow)
      );
      arm.fore.rotation.set(
        ride ? P.foreX : -0.11 - (run ? 0.63 : 0) - (talk ? 0.46 + 0.22 * s * beat : 0) - 0.37 * wave,
        0,
        s * (ride ? P.foreZ : wave * (1.12 + 0.31 * sin(14 * t)) + star * 0.05)
      );
      const bend = this.gait * max(0, s * cos(this.step)) * (gown ? 0.46 : 1);
      leg.thigh.rotation.set(
        ride ? P.legX : jump ? -0.46 + s * 0.17 : -swing * (gown ? 0.46 : 1) - 0.44 * bow - 0.19 * bend,
        0,
        ride ? s * P.legZ : 0
      );
      leg.shin.rotation.set(
        ride ? P.shinX : jump ? 0.84 : bend * (run ? 1.14 : 0.55) + 0.88 * bow,
        0,
        ride ? s * P.shinZ : 0
      );
      leg.foot.rotation.x = ride ? -0.22 : -0.33 * bend;
    }
  }
}
