import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ensureVertexColors } from '../core/LumenArtPipeline.js';
import { CatalogData } from './catalog/CatalogData.js';
import { material, wardrobe } from './CharacterMaterials.js';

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

const { sin, cos, sqrt, abs, max, min, PI, exp } = Math;
const TAU = 2 * PI;
const V = THREE.Vector3;
const mix = THREE.MathUtils.lerp;
const smooth = THREE.MathUtils.smoothstep;
const point = (x, y, z) => new V(x, y, z);
const front = point(0, 0, 1);
const gold = material('gold', 0xf6c776);
const pearl = material('gem', 0xfff2ea);

function group(parent, name, x = 0, y = 0, z = 0) {
  const g = new THREE.Group();
  g.name = name;
  g.position.set(x, y, z);
  parent.add(g);
  return g;
}

// La referencia es local a la sección (o a la cara del parche abierto).
// Usar el centro de la caja invertiría las concavidades de rizos y ribetes.
function ensureOutwardWinding(geometry, guides) {
  const pos = geometry.attributes.position,
    index = geometry.index.array;
  const a = new V(),
    b = new V(),
    c = new V(),
    n = new V();
  const normals = geometry.attributes.normal;
  let count = 0;
  for (let i = 0; i < index.length; i += 3) {
    const j = index[i],
      k = index[i + 1],
      l = index[i + 2];
    a.fromBufferAttribute(pos, j);
    b.fromBufferAttribute(pos, k).sub(a);
    c.fromBufferAttribute(pos, l).sub(a);
    if (guides) n.copy(guides[j]).add(guides[k]).add(guides[l]);
    else n.fromBufferAttribute(normals, j);
    const reversed = b.cross(c).dot(n) < 0;
    if (b.lengthSq() < 1e-25) continue;
    index[count++] = j;
    index[count++] = reversed ? l : k;
    index[count++] = reversed ? k : l;
  }
  if (count < index.length) geometry.setIndex(new THREE.BufferAttribute(index.slice(0, count), 1));
  if (!normals) geometry.computeVertexNormals();
  return geometry;
}

// Cada muestra puede aportar una dirección exterior y un factor de color lineal.
function surface(cols, rows, sample, wrap = false) {
  const p = [],
    index = [],
    guides = [],
    colors = [];
  const stride = wrap ? cols : cols + 1;
  let tinted = false;
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i < stride; i++) {
      const q = sample(i / cols, j / rows, i, j);
      p.push(q.x, q.y, q.z);
      guides.push(q.out || front);
      const f = q.tint ?? 1;
      colors.push(f, f, f);
      if (f !== 1) tinted = true;
      if (i === cols || j === rows) continue;
      const a = j * stride + i,
        b = j * stride + ((i + 1) % stride);
      index.push(a, b, a + stride, b, b + stride, a + stride);
    }
  }
  const geo = new THREE.BufferGeometry().setIndex(index);
  geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  if (tinted) geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return ensureOutwardWinding(geo, guides);
}

function radial(a, y, rx, rz = rx, z = 0, tint = 1) {
  const p = point(rx * sin(a), y, z + rz * cos(a));
  p.out = point(sin(a), 0, cos(a));
  p.tint = tint;
  return p;
}

function loft(profile, sides = 20) {
  return surface(sides, profile.length - 1, (u, v, i, j) => radial(TAU * u, ...profile[j]), true);
}

function oval(x, y, z, w, h, d, tilt = 0, sides = 16) {
  const g = new THREE.SphereGeometry(1, sides, max(6, sides / 2));
  g.deleteAttribute('uv');
  return ensureOutwardWinding(g.scale(w, h, d).rotateZ(tilt).translate(x, y, z));
}

// Barrido con marco transportado, para que las secciones no giren al
// cruzar una inflexión de la curva.
function sweep(path, width, depth = width, steps = 20, sides = 8) {
  const curve = new THREE.CatmullRomCurve3(path.map((q) => point(...q)));
  const axis = point(1, 0, 0),
    cross = new V();
  let center, tangent;
  return surface(
    sides,
    steps,
    (u, v, i) => {
      if (!i) {
        center = curve.getPoint(v);
        tangent = curve.getTangent(v);
        if (abs(tangent.dot(axis)) > 0.999) axis.set(0, 1, 0);
        cross.crossVectors(tangent, axis).normalize();
        axis.crossVectors(cross, tangent).normalize();
      }
      const w = typeof width === 'function' ? width(v) : width;
      const d = typeof depth === 'function' ? depth(v) : depth;
      const offset = axis
        .clone()
        .multiplyScalar(w * cos(TAU * u))
        .addScaledVector(cross, d * sin(TAU * u));
      const q = center.clone().add(offset);
      q.out = offset;
      return q;
    },
    true
  );
}

const clean = { aoStrength: 0, noiseStrength: 0, ridgeHighlight: 0, shadowTintStrength: 0 };
const seams = { ...clean, aoStrength: 0.095, baseWeight: 0, cavityWeight: 0.65 };

// Una colección por categoría, incluso si sus piezas dependen de varios huesos.
// Se agrupan solo piezas rígidas del mismo material y marco local.
const closeDetail =
  /^(earring|crease|catchlight|crescent|lowerLash|blush|lip|nose|starlight|petticoat|sole|pendant)/;
const middleDetail = /^(ear$|sclera|pupil|iris|brow|smile|panelEdge|piping|scallop|cuffBraid|lace|bootTrim|hem)/;

class Parts {
  meshes = [];
  close = [];
  middle = [];
  lod = 0;
  setLod(lod) {
    if (this.lod === lod) return;
    this.lod = lod;
    for (let i = 0; i < this.close.length; i++) this.close[i].visible = lod === 0;
    for (let i = 0; i < this.middle.length; i++) this.middle[i].visible = lod < 2;
  }
  add(parent, name, geo, mat, bias) {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    if (bias !== undefined) {
      mesh.userData.skirtPart = true;
      mesh.userData.rideBias = bias;
      mesh.userData.noMerge = bias !== 0;
    }
    ensureVertexColors(mesh, mat.name === 'silk' ? seams : clean);
    // La esclerótica queda por debajo del umbral de bloom en color lineal.
    if (mat.name === 'white') geo.attributes.color.array.fill(0.88);
    // Luz de borde de la seda y reflejo ancho de los mechones, en color de vértice.
    const { color, normal, position } = geo.attributes;
    if (mat.name === 'skin') {
      for (let i = 0; i < position.count; i++) {
        const f =
          name === 'skull' || name === 'nose' || name.startsWith('eyelid')
            ? 0.85 + 0.26 * max(0, normal.getZ(i))
            : 0.82 + 0.21 * max(0, normal.getZ(i));
        color.setXYZ(i, f + 0.04, f, f);
      }
    }
    if (mat.name === 'silk' || mat.name === 'hair' || mat.name === 'gold') {
      for (let i = 0; i < position.count; i++) {
        const x = normal.getX(i),
          y = normal.getY(i),
          z = normal.getZ(i);
        const sheen = max(0, 0.38 * x + 0.53 * y + 0.76 * abs(z));
        const silk = 0.57 + 0.52 * sheen + 0.23 * sheen ** 6 + 0.14 * abs(x) ** 5;
        const light = mat.name === 'gold' ? 0.85 + 1.5 * sheen ** 4 : silk;
        const f = color.getX(i) * light;
        color.setXYZ(i, f, f, f);
      }
    }
    parent.add(mesh);
    this.meshes.push(mesh);
    if (closeDetail.test(name)) this.close.push(mesh);
    else if (middleDetail.test(name)) this.middle.push(mesh);
    return mesh;
  }
  batch(parent, name, pieces, mat, bias) {
    const g = mergeGeometries(pieces);
    for (const piece of pieces) piece.dispose();
    return this.add(parent, name, g, mat, bias);
  }
  dispose() {
    for (const mesh of this.meshes) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
    }
    this.meshes.length = this.middle.length = this.close.length = 0;
  }
}

export function buildSkeleton(body, gender) {
  const m = ANATOMY_METRICS[gender];
  const spine = group(body, 'spine', 0, m.spineY);
  const inner = group(spine, 'spineInner', 0, -m.spineY);
  const skirt = group(body, 'skirtGroup', 0, m.waistY);
  const skirtInner = group(skirt, 'skirtInner', 0, -m.waistY);
  const arms = [],
    legs = [];
  for (const s of [1, -1]) {
    const side = s > 0 ? 'L' : 'R';
    const shoulder = group(inner, 'shoulder' + side, s * m.shoulderWidth, m.shoulderY);
    const fore = group(shoulder, 'forearm' + side, 0, -m.upperArmLen);
    const hand = group(fore, 'hand' + side, 0, m.handOffsetY);
    const thigh = group(body, 'thigh' + side, s * m.hipHalfW, m.hipY);
    const shin = group(thigh, 'shin' + side, 0, -m.thighLen);
    const foot = group(shin, 'foot' + side, 0, -m.shinLen);
    arms.push({ s, shoulder, fore, hand });
    legs.push({ s, thigh, shin, foot });
  }
  const head = group(inner, 'head', 0, m.headY);
  const visual = group(head, 'headVisual');
  visual.scale.setScalar(m.headVisualScale);
  const face = group(visual, 'faceGroup3D');
  const hair = group(visual, 'hairRoot');
  const swing = group(hair, 'hairSwingPivot');
  const crown = group(visual, 'crownAnchor');
  const outfitGroup = group(inner, 'outfitGroup');
  return {
    m,
    gender,
    male: gender === 'male',
    body,
    spine,
    inner,
    arms,
    legs,
    head,
    visual,
    face,
    hair,
    swing,
    crown,
    skirt,
    skirtInner,
    outfitGroup,
    lids: [],
    parts: new Parts()
  };
}

// Secciones elípticas con un frente ligeramente superelíptico. El mentón
// avanza al cerrar la mandíbula y las mejillas conservan volumen.
const chin = (gender) => (gender === 'male' ? 0.1 : 0.094);
const profile = { w: 0, front: 0, back: 0, z: 0 };
function section(y, gender) {
  const down = max(0, -y / chin(gender));
  const top = max(0, y / 0.124);
  const f = sqrt(max(0, 1 - top * top - down ** 2.55));
  profile.w = 0.112 * f * (1 - 0.34 * down * down);
  profile.front = 0.095 * f;
  profile.back = 0.118 * f;
  profile.z = 0.055 * down ** 2;
  return profile;
}

function skullZ(x, y, gender) {
  const r = section(y, gender);
  return r.z + r.front * sqrt(max(0, 1 - (abs(x) / max(r.w, 1e-8)) ** 2.35));
}

export function sampleSkullPoint(x, y, archetype = 'female') {
  const h = 0.00001;
  const a = skullZ(x - h, y, archetype) - skullZ(x + h, y, archetype);
  const b = skullZ(x, y - h, archetype) - skullZ(x, y + h, archetype);
  const n = Math.hypot(a, b, 2 * h);
  return { x, y, z: skullZ(x, y, archetype), nx: a / n, ny: b / n, nz: (2 * h) / n };
}

function skull(gender) {
  return surface(
    80,
    52,
    (u, v) => {
      const a = u * TAU,
        h = sin((v - 0.5) * PI);
      const y = h * (h < 0 ? chin(gender) : 0.124);
      const r = section(y, gender),
        p = radial(a, y, r.w, r.back, r.z);
      if (cos(a) >= 0) p.z = skullZ(p.x, y, gender);
      return p;
    },
    true
  );
}

export function buildAnatomy(b, ap) {
  const { parts, m, inner, male } = b;
  const skin = material('skin', CatalogData.getSkinTone(ap.skinId).hex);
  const neck = male ? 0.055 : 0.044,
    y = m.shoulderY;
  parts.add(b.face, 'skull', skull(b.gender), skin);
  for (const s of [-1, 1]) {
    parts.add(b.face, 'ear', oval(s * 0.101, -0.032, 0.023, 0.011, 0.021, 0.014), skin);
    if (!male) parts.add(b.face, 'earring', oval(s * 0.101, -0.056, 0.036, 0.005, 0.009, 0.006), pearl);
  }
  parts.add(
    inner,
    'neck',
    loft([
      [y - 0.03, 0.091, 0.073],
      [y + 0.058, neck * 1.14, 0.058],
      [y + 0.091, neck * 0.93, 0.049],
      [m.headY - 0.063, neck, 0.055]
    ]),
    skin
  );
  parts.add(
    inner,
    'torso',
    loft(
      [
        [y - 0.16, 0.104, 0.071],
        [y - 0.075, 0.143, 0.082],
        [y - 0.018, m.shoulderWidth + 0.016, 0.081],
        [y + 0.029, m.shoulderWidth - 0.012, 0.067],
        [y + 0.053, 0.095, 0.06],
        [y + 0.073, neck * 0.82, 0.045]
      ],
      32
    ),
    skin
  );
  for (const { hand, s } of b.arms) {
    const palm = [
      oval(0, 0, 0, 0.026, 0.057, 0.032),
      oval(-s * 0.019, 0.002, 0.023, 0.013, 0.034, 0.014, -s * 0.43)
    ];
    for (let i = 0; i < 4; i++)
      palm.push(oval(0, -0.045, 0.018 - i * 0.012, 0.014, 0.028 - 0.003 * abs(i - 1), 0.008));
    parts.batch(hand, 'palm', palm, skin);
  }
  buildFace(b, ap);
}
const eyeY = -0.008;
const onFace = (b, x, y, gap) => point(x, y, skullZ(x, y, b.gender) + gap);

function disc(b, x, y, w, h, gap, shade) {
  return surface(
    32,
    5,
    (u, r) => {
      const dy = sin(u * TAU) * r;
      const q = onFace(b, x + w * cos(u * TAU) * r, y + h * dy, gap);
      if (shade) q.tint = shade(r, dy);
      return q;
    },
    true
  );
}

function stroke(b, path, width, gap) {
  const curve = new THREE.CatmullRomCurve3(path.map(([x, y]) => point(x, y, 0)));
  return surface(24, 4, (u, v) => {
    const p = curve.getPoint(u),
      t = curve.getTangent(u);
    const r = width * (2 * v - 1) * (0.055 + sin(PI * u) ** 0.6);
    return onFace(b, p.x - t.y * r, p.y + t.x * r, gap + 0.00014 * sin(PI * v));
  });
}

function eye(b, s, iris, ink, skin, crease) {
  const { male, parts, face } = b;
  const side = s > 0 ? 'L' : 'R';
  const cx = s * 0.036,
    w = male ? 0.016 : 0.0165,
    h = male ? 0.0165 : 0.02;
  const edge = (k, top) =>
    eyeY + (male ? 0.003 : 0.0015) * k + (top ? h : -h) * sqrt(max(0, 1 - k * k)) * (1 + 0.075 * k);
  function almond(u, v, gap) {
    const k = sin((u - 0.5) * PI);
    return onFace(b, cx + s * w * k, mix(edge(k, false), edge(k, true), v), gap);
  }
  const white = parts.add(
    face,
    'sclera' + side,
    surface(32, 12, (u, v) => almond(u, v, 0.0008)),
    material('white', 0xeef2fa)
  );
  const x = cx - s * 0.00065,
    y = eyeY + 0.0025,
    rw = w * 0.78,
    rh = h * 0.78;
  parts.add(face, 'limbus' + side, disc(b, x, y, rw, rh, 0.0014), material('ring', iris.ring));
  parts.add(
    face,
    'iris' + side,
    disc(b, x, y, rw * 0.87, rh * 0.89, 0.00155, (r, dy) => 1.25 - 0.97 * smooth(dy, -0.45, 0.65)),
    material('iris', iris.iris)
  );
  parts.add(
    face,
    'crescent' + side,
    surface(24, 3, (u, v) => {
      const a = PI * (0.08 + u * 0.84),
        r = 0.83 - 0.25 * v * sin(PI * u);
      return onFace(b, x + rw * r * cos(a), y - rh * r * sin(a), 0.00172);
    }),
    material('glow', iris.glow)
  );
  parts.add(face, 'pupil' + side, disc(b, x, y + 0.001, rw * 0.46, rh * 0.52, 0.0019), ink);
  parts.batch(
    face,
    'catchlight' + side,
    [
      disc(b, x - 0.005, y + 0.006, 0.0035, 0.0039, 0.0024),
      disc(b, x + 0.005, y - 0.005, 0.0018, 0.00195, 0.0024),
      disc(b, x + 0.005, y + 0.005, 0.001, 0.0011, 0.0024)
    ],
    material('light', 0xffffff)
  );
  const shape = (a, end, extra) => [cx + s * w * a, edge(a, end) + extra];
  const lashes = [
    stroke(
      b,
      [
        shape(-1, true, 0),
        shape(-0.6, true, 0),
        shape(0.07, true, 0),
        shape(0.73, true, 0),
        shape(1, true, -0.001)
      ],
      male ? 0.0017 : 0.00225,
      0.003
    )
  ];
  if (!male) {
    for (const k of [0.61, 0.84, 0.96]) {
      const [px, py] = shape(k, true, 0);
      lashes.push(
        stroke(
          b,
          [
            [px - s * 0.002, py + 0.001],
            [px + s * 0.002, py + 0.0007],
            [px + s * 0.0065, py + 0.004]
          ],
          0.00125,
          0.00315
        )
      );
    }
  }
  const lash = parts.batch(face, 'lashes' + side, lashes, ink);
  const lower = parts.add(
    face,
    'lowerLash' + side,
    stroke(b, [shape(0.26, false, 0), shape(0.72, false, 0), shape(1, false, 0.001)], 0.00068, 0.0028),
    ink
  );
  parts.add(
    face,
    'crease' + side,
    stroke(b, [shape(-0.77, true, 0.004), shape(0, true, 0.0046), shape(0.78, true, 0.004)], 0.00062, 0.002),
    crease
  );

  // La lámina y su borde se despliegan siguiendo la misma sección del ojo.
  // El búfer de reposo se prepara aquí, sin duplicar la malla ni usar morphs.
  const lid = parts.add(
    face,
    'eyelid' + side,
    surface(32, 12, (u, v) => almond(u, v, 0.0034)),
    skin
  );
  const closed = parts.add(
    face,
    'lidLash' + side,
    stroke(
      b,
      [
        shape(-1, false, 0),
        shape(-0.6, false, 0.42 * h),
        shape(0, false, 0.55 * h),
        shape(0.78, false, 0.34 * h),
        [cx + s * (w + 0.004), eyeY + 0.003]
      ],
      0.0018,
      0.00372
    ),
    ink
  );
  lid.visible = closed.visible = false;
  for (const mesh of [lid, closed]) {
    const p = mesh.geometry.attributes.position;
    p.setUsage(THREE.DynamicDrawUsage);
    const rise = new Float32Array(p.count),
      base = new Float32Array(p.count);
    for (let i = 0; i < p.count; i++) {
      const k = THREE.MathUtils.clamp(((p.getX(i) - cx) * s) / w, -1, 1);
      base[i] = p.getY(i);
      rise[i] =
        mesh === lid
          ? edge(k, true) - base[i]
          : edge(k, true) - edge(k, false) - 0.55 * h * sqrt(max(0, 1 - k * k));
    }
    mesh.frustumCulled = false;
    b.lids.push({ mesh, p, base, rise, gap: mesh === lid ? 0.0034 : 0.00372, lash, lower, white });
  }
}

export function blink(b, amount) {
  if (b.blink === amount) return;
  b.blink = amount;
  for (let i = 0; i < b.lids.length; i++) {
    const l = b.lids[i];
    l.lash.visible = amount < 0.02;
    l.lower.visible = b.parts.lod === 0 && amount < 0.65;
    l.white.visible = b.parts.lod < 2 && amount < 0.96;
    l.mesh.visible = !l.lash.visible;
    if (!l.mesh.visible) continue;
    const p = l.p;
    for (let j = 0; j < p.count; j++) {
      const y = l.base[j] + (1 - amount) * l.rise[j];
      p.setY(j, y);
      p.setZ(j, skullZ(p.getX(j), y, b.gender) + l.gap);
    }
    p.needsUpdate = true;
  }
}

function buildFace(b, ap) {
  const { parts, face, male } = b;
  const tone = CatalogData.getSkinTone(ap.skinId);
  const ink = material('ink', 0x0c132d),
    lip = material('lip', tone.lip);
  const skin = material('skin', tone.hex);
  for (const s of [1, -1]) {
    eye(b, s, CatalogData.getEyeColor(ap.eyeColorId), ink, skin, material('crease', tone.blush));
    const brow = CatalogData.getHairColor(ap.hairColorId).brow;
    parts.add(
      face,
      'brow',
      stroke(
        b,
        [
          [s * 0.014, male ? 0.018 : 0.021],
          [s * 0.036, 0.025],
          [s * 0.051, 0.024],
          [s * 0.061, 0.018]
        ],
        male ? 0.0029 : 0.00185,
        0.0022
      ),
      material('brow', brow)
    );
    const blush = disc(b, s * 0.056, -0.034, 0.022, 0.009, 0.00075);
    const color = [];
    for (let i = 0; i < blush.attributes.position.count; i++)
      color.push(1, 1, 1, 1 - (Math.floor(i / 32) / 5) ** 1.5);
    blush.setAttribute('color', new THREE.Float32BufferAttribute(color, 4));
    parts.add(face, 'blush', blush, material('blush', tone.blush));
  }
  parts.add(
    face,
    'nose',
    surface(
      28,
      10,
      (u, r) => {
        const a = u * TAU;
        return onFace(
          b,
          0.007 * r * cos(a),
          -0.036 + r * sin(a) * (sin(a) > 0 ? 0.022 : 0.008),
          0.00012 + (male ? 0.009 : 0.0065) * (1 - r * r) ** 2
        );
      },
      true
    ),
    skin
  );
  const w = male ? 0.022 : 0.019;
  parts.add(
    face,
    'smile',
    stroke(
      b,
      [
        [-w, male ? -0.053 : -0.051],
        [-0.012, -0.055],
        [0, -0.056],
        [0.012, -0.055],
        [w, male ? -0.053 : -0.051]
      ],
      0.0013,
      0.0017
    ),
    material('smile', male ? 0x743c41 : 0xad395b)
  );
  if (!male)
    parts.add(
      face,
      'lip',
      stroke(
        b,
        [
          [-0.013, -0.057],
          [0, -0.059],
          [0.013, -0.057]
        ],
        0.0016,
        0.0014
      ),
      lip
    );
}

export function retint(b, ap) {
  const eye = CatalogData.getEyeColor(ap.eyeColorId),
    hair = CatalogData.getHairColor(ap.hairColorId);
  const skin = CatalogData.getSkinTone(ap.skinId);
  const colors = {
    skin: skin.hex,
    blush: skin.blush,
    crease: skin.blush,
    lip: skin.lip,
    ring: eye.ring,
    iris: eye.iris,
    glow: eye.glow,
    brow: hair.brow,
    hair: hair.hex
  };
  for (const parts of [b.parts, b.coat, b.locks]) {
    for (const mesh of parts.meshes) {
      const role = mesh.material.name;
      if (colors[role] !== undefined) mesh.material = material(role, colors[role]);
    }
  }
}

const aliases = Object.freeze({
  melena_ondulada: 'princess_imperial_waves',
  principe_tupe: 'prince_royal_tousled',
  recogido_mono: 'court_updo_bun',
  media_melena: 'court_half_up'
});

export function hairStyle(ap, male) {
  const id = CatalogData.normalizeHairId(ap.hairStyleOverride || ap.hairId);
  if (male && id !== 'court_noble_short') return 'prince_royal_tousled';
  return aliases[id] || id;
}

const crownAnchorY = 0.111;
const capTop = 0.141;
function hairline(a) {
  return 0.061 - 0.025 * (1 - cos(a)) - 0.114 * smooth(1 - cos(a), 0.43, 1.12);
}

export function sampleScalpPoint(a, y, gender = 'female') {
  const h = (y - 0.036) / (y > 0.036 ? capTop - 0.036 : 0.133);
  const r = sqrt(max(0, 1 - h * h));
  const wave = cos(15 * a + 12 * y);
  const q = radial(a, y, (0.133 + 0.0015 * wave) * r, 0.138 * r, -0.006);
  const nape = smooth(-y, 0.036, 0.087);
  if (nape > 0) {
    const rim = section(y, gender);
    q.x = mix(q.x, rim.w * sin(a) * 0.96, nape);
    q.z = mix(q.z, min(0.008, rim.z + rim.back * cos(a) * 0.95), nape);
  }
  const f = smooth(cos(a), 0.28, 0.88) * (1 - smooth(y, 0.06, 0.105));
  if (cos(a) > 0 && !nape) q.z = (0.112 + 0.001 * wave) * r * cos(a) - 0.006;
  if (f > 0) {
    const w = section(y, gender).w;
    q.x = mix(q.x, w * sin(a), f);
    q.z = mix(q.z, skullZ(q.x, y, gender) + 0.005 + 0.001 * wave, f);
    q.z += 0.001 * wave;
  }
  q.tint = 0.92 + 0.11 * wave + 0.48 * exp(-((y - 0.085) ** 2) / 0.00014);
  return q;
}

function fringe(b, hair, style) {
  const noble = style === 'court_noble_short';
  const short = noble || style === 'prince_royal_tousled';
  const pieces = [];
  const n = short ? 6 : 7;
  for (let k = 0; k < n; k++) {
    // Mechones lenticulares; los dos bordes vuelven dentro del casco.
    pieces.push(
      surface(
        20,
        24,
        (u, t) => {
          const across = cos(TAU * u),
            round = sin(TAU * u);
          const mid = ((k + 0.5) / n) * 2 - 1;
          const tip = short
            ? [0.039, 0.054, 0.0306, 0.043, 0.039, 0.034][k]
            : [0.031, 0.035, 0.057, 0.032, 0.037, 0.039, 0.031][k];
          const y = mix(0.107, tip, t) + 0.0035 * across ** 2 * t * t;
          const curl = (short ? 0.81 : 0.72) * (1 - t) ** 1.35;
          const part = noble ? -0.67 : short ? -0.38 : -0.29;
          const span = 1.13 * mid + (short ? -0.23 : mid < -0.3 ? 0.13 : -0.125) * sin(PI * t);
          const angle = mix(span, part, curl) + across * (1.68 / n) * (0.04 + 0.96 * sqrt(1 - t ** 6));
          const x = section(y, b.gender).w * sin(angle);
          const q = onFace(b, x, y, 0.007 + 0.0035 * round * (1 - 0.88 * t ** 8) + 0.001 * sin(PI * t));
          q.out = point(0.56 * across, 0, round);
          const shine = exp(-((y - 0.073 - 0.007 * cos(4 * angle)) ** 2) / 0.000042);
          q.tint = 0.47 + 0.61 * max(0, round) + (0.64 + 0.13 * cos(k)) * shine;
          return q;
        },
        true
      )
    );
  }
  b.locks.batch(b.hair, 'fringe', pieces, hair);
}

function bow(parts, parent, x, y, z, size, mat, jewel, bias) {
  const loops = [],
    tails = [];
  for (const s of [-1, 1]) {
    loops.push(oval(x + s * size * 0.48, y + 0.11 * size, z, size * 0.56, size * 0.34, 0.19 * size, s * 0.32));
    tails.push(
      sweep(
        [
          [x, y, z],
          [x + s * 0.43 * size, y - 0.56 * size, z - 0.29 * size],
          [x + s * 0.56 * size, y - 1.23 * size, z - 0.48 * size]
        ],
        (v) => size * (0.15 + 0.09 * v),
        size * 0.044,
        10
      )
    );
  }
  parts.batch(parent, 'bow', loops.concat(tails), mat, bias);
  parts.add(parent, 'knot', oval(x, y, z, 0.22 * size, 0.25 * size, 0.24 * size), jewel, bias);
}

function mantle(b, mat, half, pony) {
  const length = half ? 0.368 : pony ? 0.532 : 0.596;
  const anchor = pony ? 0.077 : 0.024;
  const z = pony ? -0.117 : -0.056;
  b.swing.position.set(0, anchor, z);
  const mane = surface(
    80,
    46,
    (u, t) => {
      const a = u * TAU,
        x = sin(a);
      const ripple = sin(12 * a + 2.6 * sin(t * 9) + t * 5);
      const w = pony
        ? 0.033 + 0.062 * sin(PI * t) ** 0.7
        : 0.095 + ((half ? 0.084 : 0.188) + 0.029 * sin(t * 15)) * smooth(t, half ? 0.25 : 0.12, 0.8);
      const taper = 1 - 0.23 * smooth(t, 0.81, 1);
      const drop = length * t - (0.029 * cos(8 * a) + 0.043 * x * x) * t ** 5;
      const d = (pony ? 0.048 : 0.059 + 0.017 * t) * (1 + 0.17 * ripple);
      const back = pony ? -0.143 * sin(PI * t * 0.81) : -0.114 * smooth(t, 0.04, 0.57);
      const q = radial(a, -drop, w * taper + 0.007 * ripple, d * (1 - t ** 7), back);
      q.x += (pony ? 0.044 : 0.015) * sin(12 * t) * t;
      q.z += (0.021 * sin(14 * t + 3 * x) + 0.028 * x * x) * smooth(t, 0, 0.35);
      q.tint = 0.86 + 0.23 * ripple + 0.19 * cos(17 * t + 3 * x);
      return q;
    },
    true
  );
  b.locks.add(b.swing, 'waves', mane, mat);
  if (!half && !pony) {
    const curls = [];
    for (const s of [1, -1]) {
      const locks = [
        [s * 0.076, -0.036, 0],
        [s * 0.093, -0.129, -0.034],
        [s * 0.187, -0.232, -0.074],
        [s * 0.21, -0.322, -0.072],
        [s * 0.283, -0.41, -0.09],
        [s * 0.265, -0.491, -0.093],
        [s * 0.323, -0.591, -0.086],
        [s * 0.348, -0.553, -0.069]
      ];
      curls.push(
        sweep(
          locks,
          (t) => 0.037 * sin(PI * t) ** 0.66 + 0.001,
          (t) => 0.036 * sin(PI * t) + 0.002,
          48,
          14
        )
      );
    }
    b.locks.batch(b.swing, 'curls', curls, mat);
  }
}

export function buildHair(b, ap, style) {
  const parts = (b.locks = new Parts());
  const mat = material('hair', CatalogData.getHairColor(ap.hairColorId).hex);
  const ribbon = material('silk', 0xed669b);
  const half = style === 'court_half_up',
    pony = style === 'coleta_alta';
  const long = style === 'princess_imperial_waves',
    bun = style === 'court_updo_bun';
  b.swing.position.set(0, 0, 0);
  b.crown.position.y = crownAnchorY;
  parts.add(
    b.hair,
    'scalp',
    surface(
      96,
      32,
      (u, t) => {
        const a = u * TAU;
        return sampleScalpPoint(a, mix(hairline(a), capTop, sin((t * PI) / 2)), b.gender);
      },
      true
    ),
    mat
  );
  fringe(b, mat, style);
  const tendrils = [];
  for (const s of [-1, 1]) {
    const lock = [
      [s * 0.069, 0.079, 0.031],
      [s * 0.109, 0.05, 0.046],
      [s * 0.116, 0.009, 0.039],
      [s * 0.116, -0.036, 0.023],
      [s * 0.108, -0.072, 0.002]
    ];
    if (long || half)
      lock.push(
        [s * 0.117, -0.114, 0.043],
        [s * 0.106, -0.159, 0.077],
        [s * 0.132, -0.208, 0.089],
        [s * 0.118, -0.255, 0.097]
      );
    tendrils.push(
      sweep(
        lock,
        (t) => 0.012 * (1 - t ** 3) + 0.0009,
        (t) => 0.015 * (1 - t ** 2) + 0.001,
        26,
        12
      )
    );
  }
  parts.batch(b.hair, 'temples', tendrils, mat);
  if (long || half || pony) mantle(b, mat, half, pony);
  if (half || pony) bow(parts, b.hair, 0, pony ? 0.079 : 0.013, -0.156, 0.084, ribbon, pearl);
  if (bun) {
    parts.add(b.hair, 'bun', oval(0, 0.122, -0.096, 0.082, 0.073, 0.078, 0, 28), mat);
    const braid = [];
    for (let j = 0; j < 3; j++) {
      const path = [];
      for (let k = 0; k <= 64; k++) {
        const a = (TAU * k) / 64,
          f = 8 * a + (j * TAU) / 3,
          r = 0.075 + 0.005 * cos(f);
        path.push([r * sin(a), 0.11 + 0.008 * sin(f), -0.095 + r * cos(a)]);
      }
      braid.push(sweep(path, 0.007, 0.007, 80));
    }
    parts.batch(b.hair, 'braidedBand', braid, mat);
  }
  if (style === 'trenza_lateral') {
    b.swing.position.set(0.082, -0.065, 0);
    const plaits = [];
    for (let j = 0; j < 3; j++) {
      const path = [];
      for (let k = 0; k <= 48; k++) {
        const t = k / 48,
          a = TAU * (j / 3 + 3.4 * t);
        path.push([
          0.071 * sin(t * PI) ** 1.6 + 0.019 * sin(a),
          -0.456 * t,
          0.141 * smooth(t, 0, 0.45) + 0.012 * sin(2 * a)
        ]);
      }
      plaits.push(
        sweep(
          path,
          (t) => 0.019 - 0.008 * t,
          (t) => 0.016 - 0.005 * t,
          64
        )
      );
    }
    parts.batch(b.swing, 'braid', plaits, mat);
    bow(parts, b.swing, 0, -0.441, 0.158, 0.046, ribbon, pearl);
  }
}
function trim(fn, size, steps = 40) {
  const path = [];
  for (let i = 0; i <= steps; i++) path.push(fn(i / steps).toArray());
  return sweep(path, size, size, steps, 6);
}

function limbs(b, skin, silk, ivory, metal, deep, jacket, riding) {
  const { coat, m, male } = b;
  b.inner.getObjectByName('torso').visible = !jacket;
  const boots = male || jacket;
  const leg = riding ? ivory : male ? silk : skin;
  const shoe = boots ? material('silk', 0x231933) : ivory;
  const arm = jacket ? silk : skin;
  for (const { shoulder, fore } of b.arms) {
    const r = male ? 0.061 : jacket ? 0.053 : 0.044;
    const a = m.upperArmLen,
      f = m.forearmLen;
    coat.add(
      shoulder,
      'upperArm',
      loft([
        [-a - 0.024, 0.016],
        [-a, r * 0.78],
        [-0.17, r * 0.89],
        [-0.075, r],
        [0, r],
        [0.035, r * 0.79],
        [0.052, 0.005]
      ]),
      arm
    );
    coat.add(
      fore,
      'forearm',
      loft([
        [-f - 0.009, 0.024],
        [-f + 0.022, r * 0.62],
        [-0.093, r * 0.85],
        [-0.045, r * 0.91],
        [0.004, r * 0.78],
        [0.03, 0.012]
      ]),
      arm
    );
    if (jacket) {
      coat.add(
        fore,
        'cuff',
        loft([
          [-f, 0.039],
          [-f + 0.012, 0.044],
          [-f + 0.078, 0.049]
        ]),
        deep
      );
      coat.add(
        fore,
        'cuffBraid',
        loft([
          [-f + 0.068, 0.05],
          [-f + 0.079, 0.05]
        ]),
        metal
      );
      coat.add(
        fore,
        'lace',
        loft([
          [-f - 0.014, 0.032],
          [-f, 0.036]
        ]),
        ivory
      );
      if (male) {
        const fringe = [oval(0, 0.039, 0, 0.076, 0.015, 0.069)];
        for (let j = 0; j <= 12; j++) {
          const a = (j * PI) / 12;
          fringe.push(
            oval(0.068 * sin(a) * Math.sign(shoulder.position.x), 0, 0.062 * cos(a), 0.007, 0.043, 0.007)
          );
        }
        coat.batch(shoulder, 'epaulette', fringe, metal);
      }
    } else {
      coat.add(
        shoulder,
        'puff',
        surface(
          40,
          16,
          (u, t) => {
            const a = u * TAU,
              r = 0.048 + 0.031 * sin(PI * t) ** 0.77 + 0.0035 * cos(9 * a);
            return radial(
              a,
              -0.135 + 0.199 * t,
              r * (1 - 0.82 * t ** 5),
              r * (1 - 0.82 * t ** 5),
              0,
              0.92 + 0.08 * cos(9 * a)
            );
          },
          true
        ),
        silk
      );
      coat.add(
        shoulder,
        'puffHem',
        loft([
          [-0.149, 0.048],
          [-0.141, 0.053],
          [-0.128, 0.054]
        ]),
        metal
      );
    }
  }
  for (const { thigh, shin, foot } of b.legs) {
    const h = m.thighLen,
      l = m.shinLen,
      r = male ? 0.08 : 0.068,
      d = m.footSoleDrop;
    coat.add(
      thigh,
      'thigh',
      loft([
        [-h - 0.03, 0.025],
        [-h, 0.052],
        [-h + 0.055, r * 0.82],
        [-0.17, r],
        [-0.035, r, r * 1.12],
        [0.054, r * 0.9],
        [0.071, 0.025]
      ]),
      leg
    );
    coat.add(
      shin,
      'shin',
      loft([
        [-l - 0.01, 0.036],
        [-l + 0.09, 0.038],
        [-0.16, boots ? 0.063 : 0.05],
        [-0.066, boots ? 0.061 : 0.049],
        [-0.062, 0.05],
        [0, 0.05],
        [0.033, 0.025]
      ]),
      boots ? shoe : skin
    );
    if (boots)
      coat.add(
        shin,
        'bootTrim',
        loft([
          [-0.088, 0.064],
          [-0.066, 0.064]
        ]),
        metal
      );
    coat.add(
      foot,
      'shoe',
      loft([
        [-d, 0.037, 0.091, 0.045],
        [-d + 0.009, 0.05, 0.101, 0.047],
        [-d + 0.035, 0.051, 0.098, 0.045],
        [0.011, 0.043, 0.067, 0.017],
        [0.038, 0.036, 0.044, 0],
        [0.044, 0.02, 0.025]
      ]),
      shoe
    );
    coat.add(
      foot,
      'sole',
      loft([
        [-d, 0.0001, 0.0001, 0.046],
        [-d, 0.046, 0.099, 0.046],
        [-d + 0.007, 0.049, 0.103, 0.047]
      ]),
      boots ? deep : metal
    );
  }
}

function bodice(b, silk, ivory, metal, deep, jacket, riding) {
  const { m, coat, outfitGroup: g, male } = b;
  const waist = m.waistY,
    top = m.shoulderY;
  const trimGold = [];
  function panel(a, t, offset = 0) {
    const heart = max(0, cos(a));
    const neckline = jacket ? top + 0.076 : top - 0.042 + 0.051 * sin(2.4 * Math.acos(cos(a))) * heart;
    const bottom = waist - (jacket ? 0.146 : 0.048 * heart ** 12);
    const y = mix(bottom, neckline, t);
    const v = smooth(y, waist, top - 0.058);
    const hem = smooth(waist - y, 0, 0.112);
    const shoulder = jacket ? smooth(y, top + 0.006, top + 0.084) : 0;
    const w = mix(
      mix(male ? 0.147 : 0.108, male ? 0.216 : 0.151, v) + hem * (jacket ? 0.058 : 0.015),
      0.055,
      shoulder
    );
    const d = mix(mix(male ? 0.107 : 0.092, male ? 0.125 : 0.112, v) + hem * 0.029, 0.055, shoulder);
    return radial(a, y, w + offset, d + offset, 0.008 * v);
  }
  coat.add(
    g,
    jacket ? 'coat' : 'corset',
    surface(96, 32, (u, t) => panel(TAU * u, t), true),
    silk
  );
  const span = (t) => (jacket ? 0.249 + 0.16 * t ** 1.5 : 0.33 + 0.25 * t);
  coat.add(
    g,
    'inset',
    surface(32, 32, (u, t) => panel((2 * u - 1) * span(t), t, 0.0055)),
    ivory
  );
  for (const s of [1, -1]) {
    trimGold.push(trim((t) => panel(s * span(t), t, 0.007), 0.0035, 32));
    if (jacket) {
      const lapel = [
        [s * 0.055, top + 0.065, 0.102],
        [s * (male ? 0.146 : 0.111), top - 0.016, 0.117],
        [s * 0.084, top - 0.116, 0.139],
        [s * 0.039, waist + 0.041, 0.119]
      ];
      trimGold.push(sweep(lapel, 0.005));
    }
  }
  trimGold.push(trim((t) => panel(TAU * t, 0, 0.004), 0.004, 80));
  if (jacket) {
    const neck = male ? 0.086 : 0.074;
    coat.add(
      g,
      'mandarin',
      loft([
        [top - 0.013, neck + 0.012],
        [top + 0.134, neck]
      ]),
      deep
    );
    coat.add(
      g,
      'collarTrim',
      loft([
        [top + 0.123, neck + 0.002],
        [top + 0.135, neck + 0.002]
      ]),
      metal
    );
    for (let j = 0; j < 5; j++) {
      const q = panel(0, 0.14 + 0.132 * j, 0.009);
      trimGold.push(oval(q.x, q.y, q.z, 0.009, 0.009, 0.007));
    }
    const sapphire = material('gem', riding ? 0xe34c87 : 0x2566e8);
    bow(coat, g, 0, top + 0.035, 0.145, 0.062, ivory, sapphire);
    trimGold.push(
      trim(
        (t) => point(0.09 + (male ? 0.119 : 0.072) * t, top + 0.007 - 0.054 * sin(t * PI), 0.15 - 0.08 * t),
        0.0035,
        18
      )
    );
    coat.add(
      g,
      'breeches',
      loft([
        [m.hipY - 0.013, 0.054, 0.045],
        [m.hipY + 0.026, 0.129, 0.094],
        [waist - 0.041, 0.099, 0.075]
      ]),
      riding ? ivory : silk
    );
  } else {
    trimGold.push(trim((t) => panel(TAU * t, 1, 0.007), 0.004, 144));
    trimGold.push(trim((t) => radial(TAU * t, top + 0.093 - 0.022 * cos(TAU * t), 0.046, 0.054), 0.0028));
    coat.add(g, 'pendant', oval(0, top + 0.064, 0.056, 0.009, 0.014, 0.006), pearl);
  }
  coat.batch(g, 'piping', trimGold, metal);
}

function tails(b, silk, metal, riding) {
  const { coat, m, skirtInner: g } = b;
  for (const s of [-1, 1]) {
    const panel = (u, t) => {
      const a = s * (1.12 + 0.27 * t + u * (1.96 - 0.3 * t));
      return radial(
        a,
        m.waistY - t * ((riding ? 0.245 : 0.46) + 0.064 * sin(u * PI)),
        0.149 + 0.102 * t,
        0.113 + 0.11 * t
      );
    };
    coat.add(g, 'tail', surface(22, 16, panel), silk, 0);
    coat.add(
      g,
      'tailEdge',
      trim((t) => panel(t, 1), 0.004, 24),
      metal,
      0.006
    );
  }
}

function gown(b, palette, silk, ivory, metal) {
  const { coat, skirtInner: g, m } = b;
  const midi = b.style === 'chic_midi',
    tiered = b.style === 'tiered_gown';
  const ice = b.style === 'ice_gown',
    night = b.style === 'starry_gown';
  const length = midi ? 0.636 : 0.912;
  const width = midi ? 0.245 : ice ? 0.414 : 0.449;
  const tulle = material('tulle', palette.tulle ?? palette.secondary);
  // El mismo patrón angular rige los diez pliegues, el forro y el bordado.
  function dress(a, t, gap = 0) {
    const fold = cos(10 * a),
      v = t ** 0.81;
    const r = 0.111 + width * v + (0.003 + 0.017 * v) * fold + gap;
    return radial(a, m.waistY - t * length + 0.008 * t * fold, r, r * 0.86, 0, 0.87 + 0.14 * fold);
  }
  const main = (u, v) => dress(TAU * u, v);
  coat.add(g, 'skirt', surface(80, 30, main, true), silk, 0);
  coat.add(
    g,
    'petticoat',
    surface(80, 30, (u, v) => dress(TAU * u, v, -0.014), true),
    ivory,
    -0.01
  );
  if (!midi) {
    const edge = (t) => 0.152 + 0.12 * t;
    coat.add(
      g,
      'silkPanel',
      surface(16, 30, (u, t) => dress((2 * u - 1) * edge(t), t, 0.006)),
      ivory,
      0.004
    );
    const borders = [];
    for (const s of [-1, 1]) borders.push(trim((t) => dress(s * edge(t), t, 0.011), 0.004, 32));
    coat.batch(g, 'panelEdge', borders, metal, 0.008);
    const gauze = (u, t) =>
      dress(0.285 + (TAU - 0.57) * u, t * 1.027, tiered ? 0.062 : 0.023 * smooth(t, 0.23, 0.55) + 0.008);
    coat.add(g, 'tulle', surface(80, 30, gauze), tulle, 0.018);
    const stars = [];
    for (let i = 0; i < (night ? 80 : 38); i++) {
      const q = gauze((i * 0.618 + 0.02) % 1, 0.984 - (i % 5) * (night ? 0.15 : 0.037));
      const size = i % 3 === 0 ? 0.009 : 0.005;
      stars.push(
        oval(q.x, q.y, q.z, size * 0.49, size, size * 0.49, 0, 8),
        oval(q.x, q.y, q.z, size, size * 0.32, size * 0.4, 0, 8)
      );
    }
    coat.batch(g, 'starlight', stars, pearl, 0.02);
  }
  const hems = [trim((u) => dress(TAU * u, 0.983, 0.005), 0.005, 120)];
  if (tiered) {
    for (const t of [0.43, 0.71]) {
      const flounce = (u, v) =>
        dress(TAU * u, t - 0.325 * (1 - v) + 0.022 * cos(TAU * 8 * u) * v, 0.012 + 0.042 * v * v);
      coat.add(g, 'flounce', surface(80, 14, flounce, true), t > 0.5 ? silk : ivory, 0.012);
      hems.push(trim((u) => flounce(u, 1), 0.004, 100));
    }
  }
  if (!midi) {
    const petal = (u, v) => {
      const a = TAU * u,
        t = v * (0.118 + 0.083 * abs(sin(a * 4)) ** 0.74);
      return dress(a, t, 0.012 + 0.028 * v);
    };
    coat.add(g, 'peplum', surface(96, 10, petal, true), ice ? ivory : silk, 0.012);
    coat.add(
      g,
      'scallop',
      trim((u) => petal(u, 1), 0.004, 144),
      metal,
      0.016
    );
    for (let j = 0; j < 20; j++) {
      hems.push(trim((u) => dress(((j + u) * TAU) / 20, 0.98 - 0.043 * sin(PI * u) ** 2, 0.007), 0.0025, 14));
    }
    bow(coat, g, 0, m.waistY - 0.021, -0.177, 0.172, ivory, metal, 0.012);
  }
  coat.batch(g, 'hem', hems, metal, 0.006);
  if (ice) {
    const shawl = coat.add(
      b.outfitGroup,
      'shawl',
      surface(32, 32, (u, t) =>
        radial(PI + (2 * u - 1) * 1.13, m.shoulderY - 0.87 * t, 0.19 + 0.38 * t ** 0.75, 0.111 + 0.426 * t ** 0.8)
      ),
      tulle
    );
    shawl.userData.rideBias = 0.018;
    shawl.userData.noMerge = true;
  }
}

export function buildClothes(b, ap) {
  b.coat = new Parts();
  const palette = wardrobe(ap, CatalogData.getOutfit(ap.outfitId));
  b.style = palette.style;
  const silk = material('silk', palette.primary),
    ivory = material('silk', palette.secondary);
  const metal = material('gold', palette.accent),
    deep = material('silk', palette.deep ?? 0x501539);
  const riding = b.style === 'riding',
    pants = riding || b.style === 'prince';
  const jacket = pants || b.style === 'chic_midi';
  limbs(b, material('skin', CatalogData.getSkinTone(ap.skinId).hex), silk, ivory, metal, deep, jacket, riding);
  bodice(b, silk, ivory, metal, deep, jacket, riding);
  if (pants) tails(b, silk, metal, riding);
  else gown(b, palette, silk, ivory, metal);
}
function regalia(b, parts, crown) {
  const metal = crown ? gold : material('gold', 0xfbac88);
  const ruby = material('gem', 0xea4977);
  const base = (a) => {
    const p = sampleScalpPoint(a, crownAnchorY, b.gender);
    const gap = crown ? 0.004 : 0.0035;
    return point(p.x + gap * sin(a), 0, p.z + gap * cos(a));
  };
  const extent = crown ? PI : 1.77;
  parts.add(
    b.crown,
    'circlet',
    trim((t) => base((2 * t - 1) * extent), 0.003, 96),
    metal
  );
  const arches = [],
    gems = [];
  const count = crown ? 12 : 7,
    step = crown ? TAU / count : 0.345;
  for (let j = 0; j < count; j++) {
    const k = j - Math.floor(count / 2),
      a = k * step;
    const h = crown ? 0.049 : 0.045 / (1 + 0.38 * abs(k));
    for (const s of [-1, 1]) {
      arches.push(
        trim(
          (t) => {
            const q = base(a + s * 0.49 * step * (1 - t ** 1.65));
            q.y += h * t;
            return q;
          },
          0.0024,
          10
        )
      );
    }
    const p = base(a);
    gems.push(oval(p.x, 0.39 * h, p.z, 0.006, h * 0.27, 0.006));
    arches.push(oval(p.x, h, p.z, 0.0034, 0.0034, 0.0034, 0, 8));
  }
  parts.batch(b.crown, 'filigree', arches, metal);
  parts.batch(b.crown, 'rubies', gems, ruby);
}

export function buildAccessory(b, id) {
  const parts = new Parts();
  if (id === 'tiara' || id === 'corona') regalia(b, parts, id === 'corona');
  if (id === 'gafas') {
    const frames = [
      sweep(
        [
          [-0.011, -0.006, 0.108],
          [0, 0, 0.112],
          [0.011, -0.006, 0.108]
        ],
        0.002
      )
    ];
    for (const s of [-1, 1]) {
      frames.push(
        trim((t) => point(s * 0.038 + 0.028 * cos(t * TAU), -0.008 + 0.026 * sin(t * TAU), 0.108), 0.002, 32)
      );
      frames.push(
        sweep(
          [
            [s * 0.066, 0, 0.108],
            [s * 0.101, 0, 0.071],
            [s * 0.113, 0, -0.013]
          ],
          0.002
        )
      );
      parts.add(b.visual, 'lens', oval(s * 0.038, -0.008, 0.108, 0.028, 0.026, 0.002), material('lens', 0x34224c));
    }
    parts.batch(b.visual, id, frames, gold);
  }
  if (id === 'bolso') {
    const hand = b.arms[0].hand;
    parts.add(hand, id, oval(0.046, -0.131, 0, 0.048, 0.077, 0.102), material('silk', 0xa93664));
    parts.add(
      hand,
      'handle',
      trim((t) => point(0.013, -0.092 + 0.101 * sin(t * PI), 0.063 * cos(t * PI)), 0.007),
      gold
    );
    parts.add(hand, 'clasp', oval(0.09, -0.109, 0, 0.015, 0.017, 0.017), pearl);
  }
  if (id === 'cetro') {
    const hand = b.arms[1].hand;
    parts.add(
      hand,
      id,
      sweep(
        [
          [0, -0.211, -0.074],
          [0, 0, 0],
          [0, 0.345, 0.148]
        ],
        0.009
      ),
      gold
    );
    const rays = [];
    for (let i = 0; i < 5; i++) {
      const a = (i * TAU) / 5;
      rays.push(
        sweep(
          [
            [0, 0.39, 0.166],
            [0.065 * sin(a), 0.39 + 0.065 * cos(a), 0.166]
          ],
          (t) => 0.024 * (1 - t) + 0.001
        )
      );
    }
    parts.batch(hand, 'star', rays, gold);
    parts.add(hand, 'crystal', oval(0, 0.39, 0.181, 0.027, 0.027, 0.022), material('gem', 0xff448e));
  }
  return parts;
}
