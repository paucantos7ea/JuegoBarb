import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CatalogData } from './catalog/CatalogData.js';
import { makeMaterial, wardrobe } from './CharacterMaterials.js';

export const ANATOMY_METRICS = Object.freeze({
  female: Object.freeze({
    spineY: 1,
    waistY: 1.04,
    pelvisBottomY: 0.86,
    hipY: 0.91,
    hipHalfW: 0.09,
    thighLen: 0.44,
    shinLen: 0.42,
    footSoleDrop: 0.05,
    shoulderY: 1.335,
    shoulderWidth: 0.178,
    upperArmLen: 0.27,
    forearmLen: 0.245,
    handOffsetY: -0.265,
    headY: 1.595,
    headRadius: 0.125,
    headVisualScale: 1.1,
    totalHeight: 1.735
  }),
  male: Object.freeze({
    spineY: 1,
    waistY: 1.08,
    pelvisBottomY: 0.89,
    hipY: 0.96,
    hipHalfW: 0.106,
    thighLen: 0.46,
    shinLen: 0.44,
    footSoleDrop: 0.06,
    shoulderY: 1.415,
    shoulderWidth: 0.222,
    upperArmLen: 0.29,
    forearmLen: 0.265,
    handOffsetY: -0.275,
    headY: 1.715,
    headRadius: 0.132,
    headVisualScale: 1.07,
    totalHeight: 1.865
  })
});

const { sin, cos, PI, abs, sqrt, exp, max, min, pow } = Math;
const { lerp: mix, smoothstep: smooth, clamp } = THREE.MathUtils;
const tau = 2 * PI,
  V = THREE.Vector3,
  C = THREE.Color;
const gold = 0xf5c874,
  pearl = 0xfff4ea;
const sides = ['L', 'R'];
function joint(parent, name, x = 0, y = 0, z = 0) {
  const bone = new THREE.Group();
  bone.name = name;
  bone.position.set(x, y, z);
  parent.add(bone);
  return bone;
}

// Un lote por categoría, con geometría en el marco del hueso correspondiente.
const portraitOnly = new Set([
  'ears',
  'upperLip',
  'lowerLip',
  'lashRim',
  'lowerLid',
  'upperLid',
  'buttons',
  'petalTrim',
  'embroidery',
  'stars',
  'puffTrim',
  'cuffTrim',
  'shoeGem',
  'bootTrim',
  'fringeGold',
  'goreGold',
  'piping',
  'clasp'
]);
const nearOnly = new Set([
  'sideWaves',
  'digits',
  'tulle',
  'petticoat',
  'hem',
  'bowKnot',
  'broochFrame',
  'collarTrim',
  'temple',
  'lapels'
]);
class Parts {
  constructor(b) {
    this.b = b;
    this.materials = new Map();
    this.batches = new Map();
    this.meshes = [];
    this.joints = [];
  }
  pivot(...args) {
    const g = joint(...args);
    this.joints.push(g);
    return g;
  }
  add(parent, name, geo, role, hex = 0xffffff, mode = '', bias = null, lod = 3) {
    const key = role + hex + mode;
    if (!this.materials.has(key)) this.materials.set(key, makeMaterial(role, hex, mode, this.b.uniforms));
    const mat = this.materials.get(key);
    const id = parent.id + '-' + name + key + '-' + bias;
    let batch = this.batches.get(id);
    if (!batch) {
      batch = { parent, name, mat, bias, lod, geos: [] };
      this.batches.set(id, batch);
    }
    const count = geo.attributes.position.count;
    if (!geo.attributes.color) attribute(geo, 'color', new Float32Array(count * 3).fill(1), 3);
    if (mode && !geo.attributes.aClothWeight) cloth(geo, () => 1);
    geo.deleteAttribute('uv');
    batch.geos.push(geo);
  }
  finish() {
    for (const { parent, name, mat, bias, lod, geos } of this.batches.values()) {
      const geo = geos.length === 1 ? geos[0] : mergeGeometries(geos);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = name;
      mesh.userData.lod = portraitOnly.has(name) ? 1 : nearOnly.has(name) ? min(2, lod) : lod;
      if (bias !== null) {
        mesh.userData.skirtPart = true;
        mesh.userData.rideBias = bias;
        if (bias !== 0) mesh.userData.noMerge = true;
      }
      mesh.castShadow = !mat.transparent && mesh.userData.lod > 1;
      mesh.receiveShadow = !mat.transparent;
      if (mat.transparent) mesh.renderOrder = 2;
      parent.add(mesh);
      this.meshes.push(mesh);
    }
    this.batches.clear();
    return this;
  }
  setLod(level) {
    if (this.lod === level) return;
    this.lod = level;
    for (let i = 0; i < this.meshes.length; i++) {
      const m = this.meshes[i];
      m.visible = level < m.userData.lod;
    }
  }
  dispose() {
    for (const mesh of this.meshes) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
    }
    for (const mat of this.materials.values()) mat.dispose();
    for (const g of this.joints) g.removeFromParent();
  }
}
function attribute(g, key, values, size = 1) {
  g.setAttribute(key, new THREE.Float32BufferAttribute(values, size));
}
function cloth(g, weight, phase = 0) {
  const p = g.attributes.position,
    w = [],
    a = [];
  for (let i = 0; i < p.count; i++) {
    const t = clamp(weight(i, p), 0, 1);
    w.push(t * t);
    a.push(phase + 2.6 * t);
  }
  attribute(g, 'aClothWeight', w);
  attribute(g, 'aClothPhase', a);
  return g;
}
function ensureOutwardWinding(g, guides) {
  const p = g.attributes.position,
    ix = g.index.array;
  const a = new V(),
    b = new V(),
    c = new V(),
    n = new V();
  let end = 0;
  for (let i = 0; i < ix.length; i += 3) {
    const j = ix[i],
      k = ix[i + 1],
      l = ix[i + 2];
    a.fromBufferAttribute(p, j);
    b.fromBufferAttribute(p, k).sub(a).cross(c.fromBufferAttribute(p, l).sub(a));
    if (b.lengthSq() < 1e-24) continue;
    const flip = guides[j] && b.dot(n.copy(guides[j]).add(guides[k]).add(guides[l])) < 0;
    ix[end++] = j;
    ix[end++] = flip ? l : k;
    ix[end++] = flip ? k : l;
  }
  if (end < ix.length) g.setIndex(new THREE.BufferAttribute(ix.slice(0, end), 1));
  g.computeVertexNormals();
  return g;
}
// u recorre el perímetro, t desciende desde la raíz. Cada muestra puede dar
// una normal exterior de referencia y un tinte en RGB lineal.
function patch(cols, rows, sample, wrap = false, phase = null) {
  const pos = [],
    colors = [],
    guides = [],
    tri = [];
  const stride = wrap ? cols : cols + 1;
  for (let j = 0; j <= rows; j++)
    for (let i = 0; i < stride; i++) {
      const [x, y, z, normal, color] = sample(i / cols, j / rows);
      pos.push(x, y, z);
      guides.push(normal);
      if (color) colors.push(color.r, color.g, color.b);
      if (j < rows && i < cols) {
        const k = j * stride + i,
          l = j * stride + ((i + 1) % stride);
        tri.push(k, k + stride, l, l, k + stride, l + stride);
      }
    }
  const g = new THREE.BufferGeometry().setIndex(tri);
  attribute(g, 'position', pos, 3);
  if (colors.length) attribute(g, 'color', colors, 3);
  if (phase !== null) cloth(g, (i) => Math.floor(i / stride) / rows, phase);
  return ensureOutwardWinding(g, guides);
}
function oval(x, y, z, rx, ry, rz, n = 16) {
  return new THREE.SphereGeometry(1, n, Math.max(8, (n * 0.65) | 0)).scale(rx, ry, rz).translate(x, y, z);
}
function tube(points, r, closed = false, n = 6) {
  const curve = new THREE.CatmullRomCurve3(
    points.map((p) => new V(...p)),
    closed
  );
  return new THREE.TubeGeometry(curve, max(10, points.length * 2), r, n, closed);
}
function path(n, fn, closed = false) {
  return Array.from({ length: closed ? n : n + 1 }, (_, i) => fn(i / n).slice(0, 3));
}
function hoop(y, x, z, r, cy = 0) {
  return tube(
    path(36, (t) => [x * sin(t * tau), y, cy + z * cos(t * tau)], true),
    r,
    true
  );
}
function profile(keys, t) {
  const k = t * (keys.length - 1),
    i = min(keys.length - 2, Math.floor(k)),
    u = k - i;
  const a = keys[max(i - 1, 0)],
    b = keys[i],
    c = keys[i + 1],
    d = keys[min(i + 2, keys.length - 1)];
  return b.map(
    (v, j) =>
      v + 0.5 * u * (c[j] - a[j] + u * (2 * a[j] - 5 * v + 4 * c[j] - d[j] + u * (3 * (v - c[j]) + d[j] - a[j])))
  );
}
function loft(keys, n = 28, fold = 0) {
  return patch(
    n,
    3 * (keys.length - 1),
    (u, t) => {
      const [y, rx, rz, z = 0] = profile(keys, t),
        a = tau * u,
        f = 1 + fold * cos(10 * a + 0.4 * sin(3 * a)) * sin(t * PI);
      return [rx * sin(a) * f, y, z + rz * cos(a) * f, new V(sin(a), 0, cos(a))];
    },
    true
  );
}
export function buildSkeleton(body, gender, uniforms) {
  const m = ANATOMY_METRICS[gender],
    male = gender === 'male';
  const spine = joint(body, 'spine', 0, m.spineY),
    inner = joint(spine, 'spineInner', 0, -m.spineY);
  const head = joint(inner, 'head', 0, m.headY),
    visual = joint(head, 'headVisual');
  visual.scale.setScalar(m.headVisualScale);
  const hairRoot = joint(visual, 'hairRoot'),
    crown = joint(visual, 'crownAnchor');
  const skirtPivot = joint(body, 'skirtGroup', 0, m.waistY),
    skirtInner = joint(skirtPivot, 'skirtInner', 0, -m.waistY);
  const outfitGroup = joint(inner, 'outfitGroup');
  const arms = [],
    legs = [];
  for (const [i, id] of sides.entries()) {
    const s = i ? -1 : 1;
    const shoulder = joint(inner, 'shoulder' + id, s * m.shoulderWidth, m.shoulderY);
    const fore = joint(shoulder, 'forearm' + id, 0, -m.upperArmLen);
    const hand = joint(fore, 'hand' + id, 0, m.handOffsetY);
    const thigh = joint(body, 'thigh' + id, s * m.hipHalfW, m.hipY);
    const shin = joint(thigh, 'shin' + id, 0, -m.thighLen);
    const foot = joint(shin, 'foot' + id, 0, -m.shinLen);
    arms.push({ s, shoulder, fore, hand });
    legs.push({ s, thigh, shin, foot });
  }
  return {
    body,
    gender,
    m,
    male,
    spine,
    inner,
    head,
    visual,
    hairRoot,
    crown,
    skirtPivot,
    skirtInner,
    outfitGroup,
    arms,
    legs,
    uniforms,
    lids: [],
    eyes: []
  };
}

// Sección craneal a la altura de los ojos, con frente ancha y mandíbula afinada.
function faceSection(y, male) {
  const q = y / (male ? 0.126 : 0.119);
  const r = sqrt(max(0, 1 - q * q));
  return [
    (male ? 0.101 : 0.098) * r * (1 - (male ? 0.2 : 0.285) * smooth(-q, 0.28, 1)),
    (male ? 0.104 : 0.101) * r,
    0.018 * smooth(-q, 0.48, 1)
  ];
}
function gaussian(x, y) {
  return exp(-x * x - y * y);
}
function relief(x, y) {
  const d = abs(x);
  return (
    -0.0054 * gaussian((d - 0.034) / 0.022, (y + 0.006) / 0.019) +
    0.0032 * gaussian((d - 0.048) / 0.025, (y + 0.032) / 0.017) +
    0.003 * gaussian(x / 0.009, (y + 0.012) / 0.024) +
    0.0059 * gaussian(x / 0.008, (y + 0.033) / 0.007) +
    0.0016 * gaussian((d - 0.007) / 0.004, (y + 0.035) / 0.004) +
    0.0025 * gaussian(x / 0.025, (y + 0.061) / 0.012) +
    0.003 * gaussian(x / 0.022, (y + 0.094) / 0.012)
  );
}
function faceZ(x, y, male) {
  const [rx, rz, z] = faceSection(y, male);
  return z + rz * pow(max(0, 1 - (x / rx) ** 2), 0.38) + relief(x, y);
}
// La tapa del ojo y la mejilla comparten tono y normal de contacto.
// Para el párpado superior se guardan las dos poses en el marco de la órbita.
function lidContact(g, socket, male, skin, angle, upper) {
  const pos = g.attributes.position,
    colors = [],
    normals = [];
  const base = new C(skin.hex),
    pink = new C(skin.blush);
  pink.setRGB(pink.r / base.r, pink.g / base.g, pink.b / base.b);
  const local = new V(),
    n = new V(),
    inv = socket.quaternion.clone().invert();
  for (let i = 0; i < pos.count; i++) {
    local.fromBufferAttribute(pos, i);
    const y0 = local.y,
      z0 = local.z;
    local.y = y0 * cos(angle) - z0 * sin(angle);
    local.z = y0 * sin(angle) + z0 * cos(angle);
    local.multiply(socket.scale).applyQuaternion(socket.quaternion).add(socket.position);
    const { x, y } = local,
      step = 0.001;
    const dx = faceZ(x - step, y, male) - faceZ(x + step, y, male);
    const dy = faceZ(x, y - step, male) - faceZ(x, y + step, male);
    const blush = gaussian((abs(x) - 0.049) / 0.023, (y + 0.032) / 0.016) * (male ? 0.24 : 0.58);
    const tint = new C(0xffffff).lerp(pink, blush + 0.28 * gaussian((abs(x) - 0.034) / 0.024, (y - 0.008) / 0.018));
    colors.push(tint.r, tint.g, tint.b);
    n.set(dx, dy, 2 * step)
      .applyQuaternion(inv)
      .multiply(socket.scale)
      .normalize();
    const row = Math.floor(i / 41);
    const edge = exp(-0.88 * row);
    n.y += (upper ? 0.29 : -0.22) * edge;
    const back = smooth(row, upper ? 6 : 9, upper ? 10 : 14);
    if (!angle) n.lerp(new V().fromBufferAttribute(g.attributes.normal, i), back);
    n.normalize();
    normals.push(n.x, n.y, n.z);
  }
  return { colors: new Float32Array(colors), normals: new Float32Array(normals) };
}

function sculptHead(b, parts, skin) {
  const { visual, male } = b;
  const blush = new C(skin.blush),
    base = new C(skin.hex);
  blush.setRGB(blush.r / base.r, blush.g / base.g, blush.b / base.b);
  const skull = patch(
    128,
    88,
    (u, t) => {
      const a = tau * u,
        y = (male ? 0.126 : 0.119) * cos(PI * t);
      const [rx, rz, z0] = faceSection(y, male);
      const x = rx * sin(a),
        f = cos(a),
        front = smooth(f, 0.05, 0.5);
      const z = z0 + rz * mix(f, pow(max(0, f), 0.76), front) + front * relief(x, y);
      const pink = gaussian((abs(x) - 0.049) / 0.023, (y + 0.032) / 0.016) * front;
      const shade = gaussian((abs(x) - 0.034) / 0.024, (y - 0.008) / 0.018) * front;
      const c = new C(0xffffff).lerp(blush, pink * (male ? 0.24 : 0.58) + shade * 0.28);
      return [x, y, z, new V(x, y, z - z0), c];
    },
    true
  );
  parts.add(visual, 'skull3D', skull, 'skin', skin.hex);
  for (const s of [-1, 1]) {
    parts.add(visual, 'ears', oval(s * 0.095, -0.024, -0.015, 0.012, 0.021, 0.013), 'skin', skin.hex);
    parts.add(
      visual,
      'ears',
      oval(s * 0.099, -0.024, -0.005, 0.006, 0.013, 0.004),
      'lip',
      new C(skin.hex).lerp(new C(skin.blush), 0.42).getHex()
    );
  }
  const smile = (x) => -0.064 + 0.0056 * x * x;
  for (const upper of [true, false]) {
    const lips = patch(40, 8, (u, t) => {
      const h = 2 * u - 1,
        x = h * (male ? 0.021 : 0.022);
      const volume = (1 - h * h) * (male ? 0.67 : 1);
      const height = upper ? 0.0036 + 0.0022 * gaussian((abs(h) - 0.34) / 0.22, 0) : -0.006;
      const y = smile(h) + height * t * volume;
      return [x, y, faceZ(x, y, male) + volume * (0.0016 * (1 - t) + 0.0024 * sin(PI * t)), new V(0, 0, 1)];
    });
    const color = new C(skin.lip).lerp(base, male ? 0.66 : upper ? 0.13 : 0.36);
    parts.add(visual, upper ? 'upperLip' : 'lowerLip', lips, 'lip', color.getHex(), '', null, 2);
  }
  parts.add(
    visual,
    'smile',
    tube(
      path(24, (t) => {
        const h = 2 * t - 1,
          x = h * (male ? 0.021 : 0.022),
          y = smile(h);
        return [x, y, faceZ(x, y, male) + 0.00175 * (1 - h * h)];
      }),
      0.00072
    ),
    'ink',
    0x822f44,
    '',
    null,
    2
  );
}

function irisGeometry(r, eye) {
  const outer = new C(eye.ring),
    middle = new C(eye.iris),
    light = new C(eye.glow);
  const rim = sqrt(0.022 ** 2 - r * r);
  return patch(
    64,
    12,
    (u, t) => {
      const a = u * tau,
        q = 1 - t * 0.56;
      const c = middle.clone().lerp(light, 0.64 * smooth(-cos(a), 0, 1) * gaussian((q - 0.73) / 0.18, 0));
      c.lerp(outer, 0.86 * smooth(cos(a), -0.1, 0.76) + 0.3 * smooth(q, 0.8, 1));
      c.multiplyScalar(
        (1.22 + 0.12 * sin(31 * a + q * 4) + 0.06 * cos(17 * a)) * (1 - 0.81 * smooth(q, 0.85, 0.98))
      );
      return [r * q * sin(a), r * q * cos(a), rim - 0.0017 * (1 - q * q), new V(0, 0, 1), c];
    },
    true
  );
}
function buildEyes(b, parts, skin, eye) {
  const { male, visual } = b;
  const r = 0.022,
    iris = male ? 0.0114 : 0.0129,
    angle = Math.asin(iris / r);
  for (const [i, id] of sides.entries()) {
    const s = i ? -1 : 1;
    const socket = parts.pivot(visual, 'socket' + id, s * 0.034, -0.006, faceZ(0.034, -0.006, male) - 0.0069);
    socket.rotation.y = s * 0.26;
    socket.scale.set(1.04, male ? 0.93 : 1.08, 0.62);
    const eyeBall = parts.pivot(socket, 'eyes3D' + id);
    b.eyes[i] = eyeBall;
    const cap = (radius, start, len) =>
      new THREE.SphereGeometry(radius, 40, 26, 0, tau, start, len).rotateX(PI / 2);
    parts.add(eyeBall, 'sclera', cap(r, angle, PI - angle), 'sclera');
    parts.add(eyeBall, 'iris', irisGeometry(iris, eye), 'iris');
    const rim = r * cos(angle);
    parts.add(eyeBall, 'pupil', oval(0, 0, rim - 0.0014, iris * 0.52, iris * 0.56, 0.00092, 28), 'ink', 0x100b23);
    parts.add(eyeBall, 'cornea', cap(0.02235, 0, angle + 0.08), 'cornea', 0xffffff, '', null, 1);
    for (const [x, y, size] of [
      [-0.0045, 0.006, 0.00265],
      [0.005, 0.002, 0.00124]
    ]) {
      parts.add(
        eyeBall,
        'catchlights',
        oval(x, y, sqrt(0.02211 ** 2 - x * x - y * y), size, size, 0.00035, 12),
        'spark',
        0xffffff,
        '',
        null,
        2
      );
    }
    const lid = parts.pivot(socket, 'eyelidUpper' + id);
    b.lids[i] = lid;
    const arc = (a, up) =>
      (up ? (male ? 0.5 : 0.7) : -(male ? 0.52 : 0.62)) * (1 - 0.68 * a * a) + (male ? 0.19 : 0.09) * a;
    const shell = (a, theta, radius) => [
      s * radius * sin(a),
      radius * cos(a) * sin(theta),
      radius * cos(a) * cos(theta)
    ];
    for (const up of [true, false]) {
      const g = patch(40, 16, (u, t) => {
        const a = (u - 0.5) * PI;
        const pos = shell(a, mix(arc(a, up), up ? 2.54 : -1.67, t), up ? 0.02335 : 0.02278);
        return [...pos, new V(...pos)];
      });
      const open = lidContact(g, socket, male, skin, 0, up);
      attribute(g, 'color', open.colors, 3);
      if (up) {
        lid.userData.open = open;
        lid.userData.closed = lidContact(g, socket, male, skin, male ? 1.09 : 1.39, true);
        lid.userData.normal = g.attributes.normal;
        lid.userData.color = g.attributes.color;
      }
      g.attributes.normal.copyArray(open.normals);
      parts.add(up ? lid : socket, up ? 'upperLid' : 'lowerLid', g, 'skin', skin.hex);
    }
    const edge = patch(
      8,
      42,
      (u, t) => {
        const a = mix(-1.06, 1.14, t),
          w = (male ? 0.051 : 0.076) * pow(sin(PI * t), 0.52);
        const p = shell(a, arc(a, true) + w * cos(tau * u), 0.02358 + 0.00065 * sin(tau * u));
        const center = shell(a, arc(a, true), 0.02358);
        return [...p, new V(...p).sub(new V(...center))];
      },
      true
    );
    // El eje longitudinal de la pestaña es t.
    parts.add(lid, 'lashRim', edge, 'ink', 0x271127, '', null, 2);
    if (!male)
      for (let j = 0; j < 3; j++) {
        const a = 0.57 + 0.145 * j,
          [x, y, z] = shell(a, arc(a, true), 0.0236);
        parts.add(
          lid,
          'lashes',
          patch(
            8,
            10,
            (u, t) => {
              const w = 0.00125 * (1 - t),
                angle = tau * u;
              return [
                x + s * (t * 0.007 + w * cos(angle)),
                y + 0.004 * t * t + w * cos(angle),
                z + 0.002 * t + w * sin(angle),
                new V(s * cos(angle), cos(angle), sin(angle))
              ];
            },
            true
          ),
          'ink',
          0x271127,
          '',
          null,
          1
        );
      }
  }
}

export function buildFace(b, ap) {
  const parts = new Parts(b),
    skin = CatalogData.getSkinTone(ap.skinId);
  sculptHead(b, parts, skin);
  buildEyes(b, parts, skin, CatalogData.getEyeColor(ap.eyeColorId));
  return parts.finish();
}
export function changeIris(b, id) {
  const eye = CatalogData.getEyeColor(id);
  for (const mesh of b.face.meshes)
    if (mesh.name === 'iris') {
      const g = irisGeometry(b.male ? 0.0114 : 0.0129, eye);
      const attr = mesh.geometry.attributes.color;
      attr.copyArray(g.attributes.color.array);
      attr.needsUpdate = true;
      g.dispose();
    }
}

export function buildBody(b, ap) {
  const p = new Parts(b),
    { m, male, inner } = b,
    skin = CatalogData.getSkinTone(ap.skinId).hex;
  const h = m.shoulderY,
    k = male ? 1.19 : 1;
  const skinPart = (bone, name, g) => p.add(bone, name, g, 'skin', skin);
  skinPart(
    inner,
    'neck',
    loft([
      [m.headY - 0.085, 0.049 * k, 0.05, 0],
      [m.headY - 0.136, 0.041 * k, 0.043, 0],
      [h + 0.07, 0.042 * k, 0.043, 0],
      [h + 0.024, 0.061 * k, 0.055, 0],
      [h - 0.018, 0.078 * k, 0.061, 0]
    ])
  );
  skinPart(
    inner,
    'torso',
    loft([
      [h + 0.073, 0.045 * k, 0.044, 0],
      [h + 0.036, 0.118 * k, 0.068, 0],
      [h + 0.008, 0.169 * k, 0.081, 0],
      [h - 0.035, 0.161 * k, 0.089, 0],
      [h - 0.096, 0.144 * k, 0.094, 0.006],
      [m.waistY + 0.075, 0.114 * k, 0.076, 0],
      [m.waistY, 0.092 * k, 0.064, 0]
    ])
  );
  for (const { s, shoulder, fore, hand } of b.arms) {
    const l = m.upperArmLen,
      f = m.forearmLen;
    skinPart(
      shoulder,
      'arm',
      loft([
        [0.043, 0.0001, 0.0001],
        [0.026, 0.036, 0.041],
        [0, 0.044, 0.048],
        [-0.06, 0.04, 0.041],
        [-l * 0.68, 0.033, 0.036],
        [-l, 0.03, 0.031],
        [-l - 0.024, 0.009, 0.011]
      ])
    );
    skinPart(
      fore,
      'forearm',
      loft([
        [0.025, 0.012, 0.012],
        [0, 0.031, 0.032],
        [-0.05, 0.035, 0.036],
        [-f * 0.62, 0.026, 0.028],
        [-f, 0.019, 0.021],
        [m.handOffsetY, 0.014, 0.018]
      ])
    );
    skinPart(hand, 'palm', oval(0, -0.009, 0, 0.018 * k, 0.041, 0.027 * k));
    for (let i = 0; i < 4; i++) {
      const z = (i - 1.5) * 0.012,
        len = 0.042 - 0.004 * abs(i - 2);
      p.add(
        hand,
        'digits',
        tube(
          [
            [0, -0.028, z],
            [-s * 0.002, -0.049, z * 1.14],
            [-s * 0.011, -0.03 - len, z * 1.25]
          ],
          0.0058
        ),
        'skin',
        skin,
        '',
        null,
        2
      );
    }
    skinPart(
      hand,
      'palm',
      tube(
        [
          [0, 0, 0.018],
          [-s * 0.008, -0.014, 0.034],
          [-s * 0.014, -0.035, 0.041]
        ],
        0.008
      )
    );
  }
  return p.finish();
}

const aliases = {
  melena_ondulada: 'princess_imperial_waves',
  principe_tupe: 'prince_royal_tousled',
  recogido_mono: 'court_updo_bun',
  media_melena: 'court_half_up'
};
export function hairStyle(ap, male) {
  const id = ap.hairStyleOverride || ap.hairId;
  if (male) return id === 'court_noble_short' ? id : 'prince_royal_tousled';
  return aliases[id] || id;
}
function capSection(y, male) {
  const q = (y - 0.027) / (male ? 0.111 : 0.109);
  const r = sqrt(max(0, 1 - q * q));
  return [(male ? 0.124 : 0.12) * r, (male ? 0.123 : 0.12) * r];
}
function scalp(a, y, male, depth = 0) {
  const [rx, rz] = capSection(y, male);
  const groove = 0.0016 * cos(18 * a + 6 * y) * smooth(rx, 0, 0.08);
  return [(rx + depth + groove) * sin(a), y, (rz + depth + groove) * cos(a) - 0.011];
}
// Mechones lenticulares. Las secciones comparten una cresta ligeramente
// desplazada y se estrechan en los extremos sin costuras longitudinales.
function lock(center, phase, rows = 28, cols = 14) {
  return patch(
    cols,
    rows,
    (u, t) => {
      const [x, y, z, w, d, tilt = 0] = center(t),
        a = tau * u;
      const h = sin(a),
        v = cos(a) * (1 - 0.32 * abs(h));
      const dx = h * w,
        dz = v * d;
      const tint = 0.74 + 0.37 * t + 0.084 * cos(4 * a + 0.6 * t) + 0.057 * cos(phase);
      return [
        x + dx * cos(tilt) + dz * sin(tilt),
        y,
        z + dz * cos(tilt) - dx * sin(tilt),
        new V(h * cos(tilt) + v * sin(tilt), 0, v * cos(tilt) - h * sin(tilt)),
        new C(tint, tint * (0.91 + 0.09 * t), tint * (0.86 + 0.14 * t))
      ];
    },
    true,
    phase
  );
}
function fringe(male, s, id, short) {
  const split = short ? -0.7 : male ? -0.43 : -0.19;
  const end = split + s * ((male ? 0.45 : 0.54) + id * 0.31);
  const low = 0.031 + (short ? 0.014 : 0) + 0.006 * (1 + sin(3 * id + s)) + (0.006 * id) / 3;
  return patch(
    18,
    30,
    (u, t) => {
      const a = tau * u,
        w = pow(sin(PI * t), 0.66);
      const sweep = t * t * (1.55 - 0.55 * t);
      const angle =
        mix(split + 0.075 * s * id, end, sweep) + 0.257 * w * sin(a) + (male ? 0.22 : 0.09) * sin(t * PI);
      const y =
        mix(0.13 - 0.003 * (3 - id), low, t) +
        0.014 * id * 0.33 * sin(t * PI) -
        0.011 * sin(PI * t) +
        0.004 * s * w * sin(a);
      const depth = 0.001 + 0.0007 * id + w * (0.002 + (male ? 0.0056 : 0.005) * cos(a));
      const p = scalp(angle, y, male, depth);
      if (p[1] <= 0.03 && p[2] > 0.03 && abs(p[0]) < 0.098) p[1] = 0.0301 + 0.002 * w;
      const shade = 0.82 + 0.26 * t + 0.06 * cos(4 * a);
      return [...p, new V(sin(angle + a), 0.32 * cos(a), cos(angle + a)), new C(shade, shade * 0.96, shade * 0.91)];
    },
    true,
    id + 4 * s
  );
}
export function buildHair(b, ap, style) {
  const p = new Parts(b),
    { male, visual, hairRoot } = b;
  const hair = CatalogData.getHairColor(ap.hairColorId);
  const noble = style === 'court_noble_short',
    short = noble || style === 'prince_royal_tousled';
  const bun = style === 'court_updo_bun',
    braid = style === 'trenza_lateral',
    pony = style === 'coleta_alta',
    half = style === 'court_half_up';
  const top = male ? 0.138 : 0.136;
  const cap = patch(
    80,
    34,
    (u, t) => {
      const a = tau * u,
        edge = 0.058 - 0.024 * smooth(abs(sin(a)), 0.24, 0.81) - 0.123 * smooth(-cos(a), -0.47, 0.58);
      const y = mix(top, edge, t * t);
      const xyz = scalp(a, y, male);
      if (y < 0.031 && xyz[2] > 0.03) xyz[0] = Math.sign(xyz[0]) * max(0.099, abs(xyz[0]));
      const tone = 0.73 + 0.18 * t + 0.061 * cos(18 * a + 6 * y);
      return [...xyz, new V(xyz[0], y - 0.027, xyz[2]), new C(tone, 0.95 * tone, 0.87 * tone)];
    },
    true
  );
  p.add(hairRoot, 'hairCap', cap, 'hair', hair.hex);
  b.crownAnchorY = male ? 0.097 : 0.094;
  b.crown.position.y = b.crownAnchorY;
  for (const [i, id] of sides.entries()) {
    const s = i ? -1 : 1;
    const brow = patch(
      10,
      22,
      (u, t) => {
        const x = s * (0.013 + 0.05 * t),
          y = (male ? 0.019 : 0.024) + 0.006 * sin(PI * t) + 0.003 * t;
        const a = tau * u,
          r = (male ? 0.0036 : 0.00234) * pow(sin(PI * t), 0.44) * (1.18 - 0.56 * t);
        return [x, y + r * cos(a), faceZ(x, y, male) + 0.001 + r * 0.7 * sin(a), new V(0, cos(a), sin(a))];
      },
      true
    );
    p.add(visual, 'brows', brow, 'ink', hair.brow, '', null, 2);
    for (let j = 0; j < 4; j++) p.add(hairRoot, 'fringe', fringe(male, s, j, noble), 'hair', hair.hex, 'fringe');
    if (!short)
      for (let j = 0; j < 4; j++) {
        p.add(
          hairRoot,
          'temple',
          lock(
            (t) => {
              const angle = s * (1.19 + 0.29 * j + 0.18 * t);
              const y = 0.09 - 0.254 * t;
              const r = pow(sin(PI * t), 0.63);
              const [x, , z] = scalp(angle, max(y, 0.015), male);
              return [
                x + s * (0.011 * sin(t * tau + 0.32) + 0.005 * t),
                y,
                z - 0.08 * t * t,
                0.032 * r,
                0.013 * r,
                angle
              ];
            },
            j,
            26
          ),
          'hair',
          hair.hex,
          'fringe'
        );
      }
    if (short) {
      for (let j = 0; j < 7; j++) {
        const a = s * (1.13 + j * 0.307);
        p.add(
          hairRoot,
          'temple',
          lock(
            (t) => {
              const v = a + s * ((noble ? 0.12 : 0.24) * sin(t * PI) + 0.16 * t);
              const y = mix(0.112 - 0.006 * j, -0.032 - 0.01 * j + 0.014 * sin(j), t);
              const r = pow(sin(t * PI), 0.6);
              const [x, , z] = scalp(v, y, male, 0.002 + 0.002 * r);
              return [x, y, z, 0.028 * r, 0.009 * r, v];
            },
            j,
            22
          ),
          'hair',
          hair.hex,
          'fringe'
        );
      }
    }
  }
  b.hairUpperPivot = b.hairLowerPivot = b.sideLockL = b.sideLockR = null;
  if (short) return p.finish();
  if (bun) {
    p.add(hairRoot, 'chignon', oval(0, 0.092, -0.099, 0.078, 0.071, 0.076, 36), 'hair', hair.hex);
    for (let j = 0; j < 10; j++) {
      const a = (j * tau) / 10;
      p.add(
        hairRoot,
        'chignon',
        lock(
          (t) => {
            const v = a + 1.24 * t,
              r = sin(t * PI);
            return [
              0.074 * r * sin(v),
              0.092 + 0.07 * cos(t * PI),
              -0.099 + 0.073 * r * cos(v),
              0.029 * r,
              0.013 * r,
              v
            ];
          },
          a,
          18
        ),
        'hair',
        hair.hex,
        'fringe'
      );
    }
    return p.finish();
  }
  const high = p.pivot(hairRoot, 'hairUpperPivot', 0, pony ? 0.084 : 0.018, -0.082);
  const low = p.pivot(high, 'hairLowerPivot', 0, -0.24, -0.068);
  b.hairUpperPivot = high;
  b.hairLowerPivot = low;
  if (pony || braid) p.add(high, 'clasp', oval(0, 0, -0.044, 0.047, 0.029, 0.026), 'gold', gold);
  const count = braid ? 3 : pony ? 9 : 16;
  const length = half ? 0.352 : pony ? 0.625 : 0.574;
  for (let j = 0; j < count; j++) {
    const lane = braid ? 0 : ((j % 8) / 7 - 0.5) * 2;
    const phase = braid ? (j * tau) / 3 : lane * 1.55 + 0.52 * (j % 3);
    const depth = j < 8 ? 1 : 0;
    function flow(t) {
      const wave = sin(14 * t + phase),
        r = smooth(t * (length + 0.049 * cos(phase * 2)), 0.113, half ? 0.31 : 0.33);
      let x = lane * (0.063 + (half ? 0.135 : 0.194) * r) + 0.028 * r * wave;
      let z = -0.024 - 0.079 * r - 0.04 * depth + 0.025 * lane * lane + 0.022 * r * cos(11 * t + phase);
      if (pony) {
        x = x * 0.43 + 0.041 * r * sin(6 * t);
        z -= 0.067 * sin(PI * t);
      }
      if (braid) {
        x = 0.157 * smooth(t, 0, 0.45) + 0.024 * sin(29 * t + phase);
        z = 0.021 * cos(29 * t + phase) - 0.045 + 0.218 * smooth(t, 0.16, 0.65);
      }
      return [x, 0.044 - (length + 0.049 * cos(phase * 2)) * t, z];
    }
    for (const lower of [false, true]) {
      const bone = lower ? low : high;
      const piece = lock(
        (t) => {
          const v = lower ? mix(half ? 0.46 : 0.32, 1, t) : mix(0, half ? 0.91 : 0.72, t);
          const [x, y, z] = flow(v);
          const fall = pow(sin(PI * t), lower ? 0.64 : 0.44);
          const w = (braid ? 0.026 : pony ? 0.033 : 0.044) * fall;
          return [
            x,
            y,
            z + (lower ? -0.006 : 0),
            w,
            w * (braid ? 0.83 : 0.47),
            0.27 * lane + 0.3 * sin(9 * v + phase)
          ];
        },
        phase,
        32
      );
      if (lower) piece.translate(0, 0.24, 0.068);
      p.add(bone, lower ? 'hairLower' : 'hairUpper', piece, 'hair', hair.hex, 'hair');
    }
  }
  for (const [i, id] of sides.entries()) {
    const s = i ? -1 : 1;
    const pivot = p.pivot(hairRoot, 'sideLock' + id, s * 0.113, 0.046, 0.018);
    b['sideLock' + id] = pivot;
    p.add(
      pivot,
      'sideWaves',
      lock(
        (t) => {
          const w = pow(sin(t * PI), 0.61);
          return [
            s * (0.01 * sin(t * PI * 3.4) + 0.009 * t),
            -t * (half ? 0.23 : 0.314),
            0.11 * smooth(t, 0.47, 0.8),
            0.012 * w,
            0.009 * w,
            0.24 * s
          ];
        },
        s,
        36
      ),
      'hair',
      hair.hex,
      'hair'
    );
  }
  return p.finish();
}

function footwear(p, b, f, boots) {
  const { m, male } = b,
    k = male ? 1.13 : 1;
  for (const { thigh, shin, foot } of b.legs) {
    const l = m.thighLen,
      n = m.shinLen,
      d = m.footSoleDrop;
    const pants = b.style === 'riding' ? f.secondary : male ? f.primary : 0xffe7ea;
    p.add(
      thigh,
      'trousers',
      loft(
        [
          [0.08, 0.03, 0.044],
          [0.047, 0.07, 0.078],
          [0, 0.074, 0.079],
          [-l * 0.42, 0.075, 0.073],
          [-l * 0.8, 0.061, 0.065],
          [-l + 0.021, 0.064, 0.064],
          [-l - 0.032, 0.041, 0.044]
        ],
        28,
        0.023
      ).scale(k, 1, k),
      male ? 'velvet' : 'silk',
      pants
    );
    if (boots) {
      p.add(
        shin,
        'boot',
        loft([
          [0.029, 0.049, 0.048],
          [0, 0.056, 0.056],
          [-0.056, 0.057, 0.056],
          [-0.069, 0.049, 0.05],
          [-0.14, 0.053, 0.055],
          [-n * 0.82, 0.037, 0.038],
          [-n - 0.014, 0.041, 0.04]
        ]).scale(k, 1, k),
        'leather',
        0x241d39
      );
      p.add(shin, 'bootTrim', hoop(-0.049, 0.058 * k, 0.057 * k, 0.005), 'gold', f.accent);
    } else {
      p.add(
        shin,
        'stocking',
        loft([
          [0.03, 0.038, 0.034],
          [0, 0.053, 0.05],
          [-0.113, 0.048, 0.05],
          [-n + 0.08, 0.028, 0.031],
          [-n, 0.027, 0.029]
        ]),
        'silk',
        0xffeee6
      );
    }
    const shoe = loft([
      [0.049, 0.017, 0.018, 0],
      [0.026, 0.039, 0.045, 0.004],
      [0.009, 0.043, 0.078, 0.029],
      [-d * 0.35, 0.046, 0.105, 0.054],
      [-d * 0.73, 0.047, 0.107, 0.055],
      [-d * 0.89, 0.044, 0.105, 0.055]
    ]).scale(k, 1, 1);
    p.add(foot, 'shoe', shoe, boots ? 'leather' : 'silk', boots ? 0x201c33 : f.primary);
    p.add(foot, 'sole', oval(0, -d + 0.006, 0.055, 0.046 * k, 0.006, 0.108, 24), 'gold', f.accent);
    if (!boots) p.add(foot, 'shoeGem', oval(0, 0.013, 0.091, 0.015, 0.009, 0.012), 'gem', pearl);
  }
}
function sleeves(p, b, f, jacket) {
  for (const { shoulder, fore } of b.arms) {
    const l = b.m.upperArmLen,
      n = b.m.forearmLen;
    if (!jacket) {
      p.add(
        shoulder,
        'puff',
        loft(
          [
            [0.05, 0.0001, 0.0001],
            [0.037, 0.045, 0.054],
            [-0.018, 0.074, 0.078],
            [-0.076, 0.08, 0.079],
            [-0.117, 0.069, 0.066],
            [-0.14, 0.041, 0.044],
            [-0.151, 0.04, 0.042]
          ],
          56,
          0.086
        ),
        'silk',
        f.primary
      );
      p.add(shoulder, 'puffTrim', hoop(-0.145, 0.044, 0.046, 0.006), 'gold', f.accent);
      continue;
    }
    p.add(
      shoulder,
      'jacketSleeve',
      loft([
        [0.053, 0.017, 0.02],
        [0.039, 0.05, 0.055],
        [0, 0.06, 0.062],
        [-0.14, 0.052, 0.056],
        [-l, 0.047, 0.048],
        [-l - 0.033, 0.029, 0.034]
      ]),
      'velvet',
      f.primary
    );
    p.add(
      fore,
      'cuff',
      loft([
        [0.035, 0.025, 0.026],
        [0, 0.046, 0.047],
        [-0.044, 0.047, 0.049],
        [-n + 0.08, 0.038, 0.04],
        [-n + 0.072, 0.046, 0.046],
        [-n, 0.039, 0.04]
      ]),
      'velvet',
      f.primary
    );
    p.add(
      fore,
      'shirt',
      loft([
        [-n + 0.013, 0.036, 0.038],
        [-n - 0.01, 0.032, 0.034]
      ]),
      'silk',
      f.secondary
    );
    p.add(fore, 'cuffTrim', hoop(-n + 0.07, 0.046, 0.047, 0.004), 'gold', f.accent);
    if (b.style === 'prince') {
      p.add(shoulder, 'epaulette', oval(0, 0.045, 0, 0.071, 0.019, 0.077, 24), 'gold', f.accent);
      for (let j = 0; j < 20; j++) {
        const a = (tau * j) / 20,
          x = sin(a) * 0.064,
          z = cos(a) * 0.068;
        p.add(
          shoulder,
          'fringeGold',
          tube(
            [
              [x, 0.043, z],
              [x * 1.1, 0.021, z * 1.1],
              [x * 1.17, -0.016, z * 1.17]
            ],
            0.006
          ),
          'gold',
          f.accent,
          '',
          null,
          2
        );
      }
    }
  }
}
function bodice(p, b, f, jacket) {
  const { m, outfitGroup: g, male } = b,
    h = m.shoulderY,
    w = m.waistY,
    k = male ? 1.2 : 1;
  const keys = jacket
    ? [
        [h + 0.086, 0.059, 0.06],
        [h + 0.037, 0.174, 0.102],
        [h - 0.055, 0.169, 0.115],
        [h - 0.14, 0.15, 0.106],
        [w + 0.076, 0.133, 0.093],
        [w, 0.124, 0.09],
        [w - 0.091, 0.186, 0.127],
        [w - 0.165, 0.195, 0.136]
      ]
    : [
        [h - 0.053, 0.157, 0.108],
        [h - 0.107, 0.153, 0.117],
        [w + 0.115, 0.132, 0.098],
        [w + 0.057, 0.115, 0.083],
        [w, 0.109, 0.079]
      ];
  function seam(a, t, offset = 0) {
    const [y, rx, rz] = profile(keys, t);
    const heart = jacket ? 0 : pow(1 - t, 4) * (0.027 * sin(min(PI, abs(a) * 2.65)) - 0.013);
    const point = (jacket ? 0.035 : -0.033) * pow(t, 5) * exp(-abs(a) * 3);
    return [(rx * k + offset) * sin(a), y + heart + point, (rz * k + offset) * cos(a)];
  }
  p.add(
    g,
    'bodice',
    patch(72, 28, (u, t) => seam((u - 0.5) * tau, t), true),
    jacket ? 'velvet' : 'silk',
    f.primary
  );
  const border = (fn, r = 0.003, closed = false) =>
    p.add(g, 'piping', tube(path(closed ? 72 : 28, fn, closed), r, closed), 'gold', f.accent);
  const width = (t) => (jacket ? 0.49 - 0.21 * sin(t * PI) : 0.51 - 0.16 * t);
  p.add(
    g,
    'ivoryPanel',
    patch(24, 28, (u, t) => seam((2 * u - 1) * width(t), t, 0.003)),
    'silk',
    f.secondary
  );
  for (const s of [-1, 1]) {
    border((t) => seam(s * width(t), t, 0.004));
    if (!jacket) {
      border((t) => seam(s * (1.12 - 0.16 * t), t, 0.001), 0.0017);
      for (let j = 0; j < 5; j++) border((t) => seam(s * (0.14 - 0.28 * t), 0.51 + 0.073 * (j + t), 0.006), 0.0012);
    } else {
      const lapel = (u, t) => seam(s * (0.26 + (1 - t) * (0.22 + u * 0.53)), 0.13 + 0.46 * t, 0.01);
      p.add(g, 'lapels', patch(10, 18, lapel), 'velvet', f.deep ?? f.primary);
      border((t) => lapel(1, t), 0.004);
      border((t) => lapel(t, 0), 0.004);
      if (b.style === 'prince')
        for (let j = 0; j < 2; j++)
          border((t) => seam(s * (1.44 - 0.64 * t), 0.183 + 0.067 * j + 0.097 * sin(t * PI), 0.005), 0.0025);
    }
  }
  border((t) => seam((t - 0.5) * tau, 1, 0.002), 0.004, true);
  if (!jacket) {
    border((t) => seam((t - 0.5) * tau, 0, 0.003), 0.004, true);
    p.add(g, 'brooch', oval(...seam(0, 0.07, 0.007), 0.012, 0.016, 0.008), 'gem', 0xe44885);
  } else {
    for (let i = 0; i < 5; i++)
      p.add(g, 'buttons', oval(...seam(0, 0.43 + 0.108 * i, 0.006), 0.009, 0.009, 0.006), 'gold', f.accent);
    p.add(
      g,
      'collar',
      loft([
        [h + 0.129, 0.064, 0.062],
        [h + 0.066, 0.075, 0.071],
        [h + 0.027, 0.096, 0.085]
      ]),
      'velvet',
      f.primary
    );
    p.add(g, 'collarTrim', hoop(h + 0.129, 0.065, 0.063, 0.0035), 'gold', f.accent);
    p.add(
      g,
      'cravat',
      loft(
        [
          [h + 0.087, 0.027, 0.022, 0.068],
          [h + 0.033, 0.043, 0.031, 0.096],
          [h - 0.042, 0.046, 0.026, 0.137],
          [h - 0.112, 0.009, 0.012, 0.139]
        ],
        40,
        0.12
      ),
      'silk',
      0xfffaf5
    );
    p.add(g, 'broochFrame', oval(0, h + 0.038, 0.129, 0.028, 0.033, 0.011), 'gold', f.accent);
    p.add(g, 'brooch', oval(0, h + 0.038, 0.14, 0.018, 0.024, 0.011), 'gem', 0x2466d8);
  }
}
function star(x, y, z, r) {
  const g = patch(
    10,
    2,
    (u, t) => {
      const a = u * tau,
        size = (Math.round(u * 10) % 2 ? 0.47 : 1) * r * sin(t * PI);
      return [x + size * sin(a), y + size * cos(a), z + r * 0.27 * cos(PI * t), new V(sin(a), cos(a), cos(PI * t))];
    },
    true
  );
  return g;
}
function pendants(p, b, f, coat) {
  const { skirtInner: g, m } = b,
    y = m.waistY,
    z = coat ? -0.093 : -0.172;
  for (const [i, id] of sides.entries()) {
    const s = i ? -1 : 1,
      key = (coat ? 'coatTail' : 'ribbon') + id;
    const bone = p.pivot(g, key, s * 0.067, y, z);
    b[key] = bone;
    // El marco compensado deja las posiciones en coordenadas de jinete al hornear.
    const inner = p.pivot(bone, key + 'Inner', -s * 0.067, -y, -z);
    function at(u, t) {
      const h = u * 2 - 1;
      if (coat)
        return [
          s * (0.081 + 0.079 * t + h * (0.076 + 0.058 * t)),
          y - 0.555 * t + 0.085 * h * h * t * t,
          z - 0.083 * t - 0.064 * sin(t * PI) + 0.085 * h * t + 0.013 * cos(6 * u) * t
        ];
      return [
        s * (0.054 + 0.15 * t + h * 0.044 + 0.035 * sin(6 * t)),
        y - 0.55 * t + 0.04 * (1 - abs(h)) * t * t,
        z - 0.401 * t - 0.062 * sin(t * PI) + 0.023 * t * sin(PI * 3 * t + h)
      ];
    }
    p.add(
      inner,
      key + 'Fabric',
      patch(16, 26, at, false, i),
      coat ? 'velvet' : 'silk',
      coat ? f.primary : (f.deep ?? f.primary),
      coat ? 'tail' : 'ribbon',
      coat ? 0 : 0.024
    );
    if (!coat) {
      const loop = patch(
        36,
        18,
        (u, t) => {
          const a = u * tau,
            r = sin(t * PI * 0.72),
            h = cos(a);
          const fold = 0.014 * cos(2 * PI * h) * r;
          return [
            s * (0.014 + 0.183 * t - 0.018 * t * h * h),
            y + 0.021 * t + (0.017 + 0.078 * r) * h,
            z + (0.016 + 0.031 * r) * sin(a) - 0.018 * t + fold,
            new V(0, h, sin(a))
          ];
        },
        true,
        0
      );
      p.add(g, 'bowLoops', loop, 'silk', f.deep ?? f.primary, 'petal', 0.024);
    }
  }
  if (!coat) p.add(g, 'bowKnot', oval(0, y, z - 0.048, 0.047, 0.05, 0.037), 'silk', f.primary, '', 0.025);
}

function gown(p, b, f) {
  const g = b.skirtInner,
    w = b.m.waistY,
    midi = b.style === 'chic_midi',
    tiered = b.style === 'tiered_gown';
  const len = midi ? 0.59 : w - 0.085;
  const panel = 0.319;
  function bell(a, t, offset = 0) {
    const fold = cos(11 * a + 0.38 * sin(3 * a) + 0.4 * t) + 0.28 * cos(22 * a - 0.37 * t);
    const radius = 0.109 + (midi ? 0.244 : 0.507) * pow(t, 0.82) + 0.026 * sin(PI * t) + 0.043 * t * fold + offset;
    const valley = 0.5 - 0.42 * fold,
      ao = 1 - 0.28 * valley * sqrt(t) - 0.07 * (1 - t);
    return [
      sin(a) * radius,
      w - t * len + 0.011 * t * t * cos(11 * a),
      cos(a) * (radius - 0.029),
      new V(sin(a), 0, cos(a)),
      new C(ao, ao * ao, ao * 0.99)
    ];
  }
  const main = (name, role, color, offset, bias) => {
    const columns = 132,
      rows = 32;
    const geo = patch(columns, rows, (u, t) => bell(tau * u, t, offset), true, 0);
    geo.userData = { columns, rows, length: len };
    p.add(g, name, geo, role, color, 'skirt', bias);
  };
  main('skirt', 'silk', f.primary, 0, 0);
  main('petticoat', 'silk', f.secondary, -0.013, -0.01);
  if (!midi) {
    p.add(
      g,
      'frontGore',
      patch(20, 32, (u, t) => bell((2 * u - 1) * panel, t, 0.006), false, 0),
      'silk',
      f.secondary,
      'skirt',
      0.005
    );
    for (const s of [-1, 1]) {
      const line = tube(
        path(32, (t) => bell(s * panel, t, 0.01)),
        0.0045
      );
      p.add(
        g,
        'goreGold',
        cloth(line, (i, pos) => (w - pos.getY(i)) / len),
        'gold',
        f.accent,
        'skirt',
        0.009
      );
    }
    const veil = patch(
      132,
      32,
      (u, t) => {
        const a = mix(panel, tau - panel, u),
          q = bell(a, t, 0.022 * t + 0.004);
        q[1] -= 0.019 * t * t;
        return q;
      },
      false,
      0
    );
    p.add(g, 'tulle', veil, 'tulle', f.tulle ?? f.secondary, 'skirt', 0.018);
    for (let i = 0; i < 60; i++) {
      const a = mix(panel, tau - panel, (i + 0.5) / 60),
        t = 0.87 + 0.067 * sin(5 * a);
      const [x, y, z] = bell(a, t, 0.025);
      const jewel = star(0, 0, 0, i % 3 ? 0.009 : 0.017)
        .rotateY(a)
        .translate(x, y, z);
      p.add(
        g,
        'stars',
        cloth(jewel, () => t),
        i % 2 ? 'gold' : 'gem',
        i % 2 ? f.accent : pearl,
        'skirt',
        0.021,
        2
      );
    }
  }
  for (const t of [0.975, 1]) {
    const trim = tube(
      path(132, (u) => bell(tau * u, t, 0.005), true),
      t === 1 ? 0.006 : 0.0025,
      true
    );
    p.add(
      g,
      'hem',
      cloth(trim, () => t),
      'gold',
      f.accent,
      'skirt',
      0
    );
  }
  if (midi) return;
  // Festones bordados sobre la misma función de pliegue que el bajo.
  for (let j = 0; j < 28; j++) {
    const a = panel + ((j + 0.5) * (tau - 2 * panel)) / 28;
    const scallop = tube(
      path(18, (t) => bell(a + (t - 0.5) * 0.2, 0.971 - 0.038 * sin(PI * t) ** 2, 0.006)),
      0.0019
    );
    p.add(
      g,
      'embroidery',
      cloth(scallop, (i, pos) => (w - pos.getY(i)) / len),
      'gold',
      f.accent,
      'skirt',
      0.004,
      1
    );
  }
  for (let tier = 0; tier < (tiered ? 3 : 1); tier++) {
    for (let j = 0; j < 8; j++) {
      const petal = (u, t) => {
        const h = 2 * u - 1;
        const a = (tau * (j + u)) / 8;
        const length = 0.224 + 0.266 * tier - 0.104 * pow(abs(h), 1.6);
        const point = bell(a, t * length, 0.003 + t * (0.024 - 0.006 * tier) + 0.022 * sin(PI * t));
        point[1] += 0.009 * t * cos(h * PI);
        return point;
      };
      p.add(
        g,
        'peplum',
        patch(18, 12, petal, false, 0),
        'silk',
        tier % 2 ? f.secondary : f.primary,
        'petal',
        0.012
      );
      const edge = tube(
        path(20, (u) => petal(u, 1)),
        0.0038
      );
      p.add(g, 'petalTrim', edge, 'gold', f.accent, 'petal', 0.012);
    }
  }
  pendants(p, b, f, false);
  if (b.style === 'ice_gown') {
    const cape = patch(
      48,
      28,
      (u, t) => {
        const h = u * 2 - 1;
        return [
          h * (0.197 + 0.32 * t),
          b.m.shoulderY - t * (1.17 - 0.1 * h * h),
          -0.105 - t * (0.56 - 0.24 * h * h) + 0.024 * cos(26 * u) * t
        ];
      },
      false,
      0
    );
    p.add(b.outfitGroup, 'iceCape', cape, 'tulle', f.secondary, 'skirt');
  }
}
export function buildClothes(b, ap) {
  const f = wardrobe(ap, CatalogData.getOutfit(ap.outfitId)),
    p = new Parts(b);
  b.style = f.style;
  b.ribbonL = b.ribbonR = b.coatTailL = b.coatTailR = null;
  const trousers = f.style === 'prince' || f.style === 'riding',
    jacket = trousers || f.style === 'chic_midi';
  footwear(p, b, f, jacket);
  sleeves(p, b, f, jacket);
  bodice(p, b, f, jacket);
  if (trousers) {
    p.add(
      b.skirtInner,
      'hips',
      oval(0, b.m.hipY + 0.038, 0, b.m.hipHalfW + 0.068, b.m.hipY + 0.038 - b.m.pelvisBottomY, 0.108),
      'velvet',
      f.style === 'riding' ? f.secondary : f.primary
    );
    if (f.style === 'prince') pendants(p, b, f, true);
  } else gown(p, b, f);
  return p.finish();
}

export function buildAccessory(b, id) {
  const p = new Parts(b);
  if (id === 'tiara' || id === 'corona') {
    const g = b.crown,
      full = id === 'corona',
      extent = full ? PI : 1.55;
    const base = (a, h = 0) => {
      const [x, , z] = scalp(a, b.crownAnchorY, b.male, 0.0037);
      return [x * (1 + 0.65 * h), h, z * (1 + 0.65 * h)];
    };
    const band = (fn, r) => p.add(g, id, tube(path(64, fn, full), r, full), 'gold', gold);
    band((t) => base((t * 2 - 1) * extent), 0.0031);
    band((t) => base((t * 2 - 1) * extent, 0.009), 0.0016);
    const n = full ? 7 : 3;
    for (let i = -n; i <= n; i++) {
      const a = (i * extent) / (n + 0.5),
        height = full ? 0.054 : 0.014 + 0.031 * exp(-i * i * 0.36);
      for (const s of [-1, 1]) {
        p.add(
          g,
          id,
          tube(
            path(14, (t) =>
              base(
                a + 0.197 * s * pow(1 - t, 0.7),
                0.004 + height * (1 - sin(((1 - t) * PI) / 2)) + 0.009 * sin(t * PI)
              )
            ),
            0.0023
          ),
          'gold',
          gold
        );
      }
      p.add(
        g,
        id,
        tube(
          path(12, (t) => base(a + 0.085 * sin(t * tau), 0.008 + height * 0.68 * sin(PI * t))),
          0.0012
        ),
        'gold',
        gold
      );
      p.add(g, id, oval(...base(a, 0.005 + height), 0.004, 0.005, 0.004), 'gem', pearl);
      const gem = oval(0, 0, 0, 0.006, height * 0.27, 0.004)
        .rotateY(a)
        .translate(...base(a, height * 0.46 + 0.005));
      p.add(g, id, gem, 'gem', full ? 0xcc1952 : i ? pearl : 0xf658a6);
    }
  } else if (id === 'cetro') {
    const hand = b.arms[1].hand;
    p.add(
      hand,
      id,
      tube(
        [
          [0, -0.19, 0.016],
          [0, 0, 0.016],
          [0, 0.39, 0.016]
        ],
        0.008
      ),
      'gold',
      gold
    );
    p.add(hand, id, star(0, 0.427, 0.016, 0.073), 'gem', 0xffca63);
  } else if (id === 'bolso') {
    const hand = b.arms[0].hand;
    p.add(
      hand,
      id,
      tube(
        [
          [-0.06, -0.089, 0],
          [0, 0, 0],
          [0.06, -0.089, 0]
        ],
        0.006
      ),
      'gold',
      gold
    );
    p.add(hand, id, oval(0, -0.13, 0, 0.092, 0.071, 0.041), 'gold', gold);
    p.add(hand, id, oval(0, -0.12, 0.041, 0.014, 0.014, 0.009), 'gem', pearl);
  } else if (id === 'gafas') {
    for (const s of [-1, 1]) {
      const x = 0.037 * s;
      p.add(b.visual, id, oval(x, -0.006, 0.111, 0.031, 0.026, 0.005), 'lens', 0x311a43);
      p.add(
        b.visual,
        id,
        tube(
          path(32, (t) => [x + 0.031 * cos(t * tau), -0.006 + 0.026 * sin(t * tau), 0.111], true),
          0.002,
          true
        ),
        'gold',
        gold
      );
      p.add(
        b.visual,
        id,
        tube(
          [
            [s * 0.067, 0, 0.111],
            [s * 0.101, 0, 0.05],
            [s * 0.103, -0.01, 0]
          ],
          0.002
        ),
        'gold',
        gold
      );
    }
    p.add(
      b.visual,
      id,
      tube(
        [
          [-0.007, 0, 0.111],
          [0, 0.003, 0.111],
          [0.007, 0, 0.111]
        ],
        0.002
      ),
      'gold',
      gold
    );
  }
  return p.finish();
}
