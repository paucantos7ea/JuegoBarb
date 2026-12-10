import * as THREE from 'three';

const TAU = Math.PI * 2;
const _faceTexCache = new Map();

/**
 * Métricas exactas del atlas facial (base 1024x1024; escalado x2 en highRes=true).
 * Compartidas matemáticamente entre drawAnimeEye, createFaceTextureSet y FACE_UV.
 */
export const FACE_ATLAS_METRICS = Object.freeze({
  baseSize: 1024,
  centerX: 512,
  eyeDx: 150,
  eyeDxMale: 148,
  eyeY: 510,
  browY: 405,
  browYMale: 414,
  browWidth: 7.6,
  browWidthMale: 9.0,
  blushY: 640,
  blushDx: 232,
  noseY: 656,
  mouthY: 755,
  mouthStrokeWidth: 6.0,
  mouthStrokeWidthMale: 5.6,
  female: Object.freeze({
    ew: 80,
    eh: 104,
    upperLashWidth: 20.5,
    lowerLidWidth: 5.6,
    irisRingWidth: 8.0,
    foldWidth: 4.5
  }),
  male: Object.freeze({
    ew: 76,
    eh: 82,
    upperLashWidth: 18.5,
    lowerLidWidth: 5.2,
    irisRingWidth: 7.5,
    foldWidth: 4.2
  })
});

export function getFaceUV(archetype = 'female') {
  const M = FACE_ATLAS_METRICS;
  const isMale = archetype === 'male';
  const spec = isMale ? M.male : M.female;
  const dx = isMale ? M.eyeDxMale : M.eyeDx;
  const centerU = M.centerX / M.baseSize;
  const centerV = 1.0 - M.eyeY / M.baseSize;
  return Object.freeze({
    eyeUL: (M.centerX - dx) / M.baseSize,
    eyeUR: (M.centerX + dx) / M.baseSize,
    eyeCenterU: centerU,
    eyeDxU: dx / M.baseSize,
    eyeV: centerV,
    eyeCenterV: centerV,
    eyeHalfU: (spec.ew * 1.15) / M.baseSize,
    eyeHalfV: (spec.eh * 1.02) / M.baseSize
  });
}

/**
 * Coordenadas UV exactas de los ojos sincronizadas al píxel con el atlas facial isotrópico 1:1
 * para evitar deformaciones en CharacterShader.js (irisWin y parpadeo).
 */
export const FACE_UV = getFaceUV('female');

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function hexToCss(hex) {
  return '#' + (hex >>> 0).toString(16).padStart(6, '0');
}

function shadeHex(hex, factor) {
  const r = Math.min(255, Math.max(0, Math.round(((hex >> 16) & 0xff) * factor)));
  const g = Math.min(255, Math.max(0, Math.round(((hex >> 8) & 0xff) * factor)));
  const b = Math.min(255, Math.max(0, Math.round((hex & 0xff) * factor)));
  return `rgb(${r},${g},${b})`;
}

function mixHexCss(hexA, hexB, t) {
  const k = clamp01(t);
  const r = Math.round(((hexA >> 16) & 0xff) * (1 - k) + ((hexB >> 16) & 0xff) * k);
  const g = Math.round(((hexA >> 8) & 0xff) * (1 - k) + ((hexB >> 8) & 0xff) * k);
  const b = Math.round((hexA & 0xff) * (1 - k) + (hexB & 0xff) * k);
  return `rgb(${r},${g},${b})`;
}

function clampShadowCssAlpha(tintCss, maxAlpha = 0.16) {
  const m = typeof tintCss === 'string'
    ? tintCss.match(/rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)/i)
    : null;
  if (!m) return `rgba(195, 130, 155, ${maxAlpha})`;
  const a = Math.min(maxAlpha, Math.max(0.0, parseFloat(m[4])));
  return `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${a.toFixed(3)})`;
}

function paintBangsShadow(ctx, w, h, tintCss = 'rgba(195, 130, 155, 0.14)', bangsSpec = null) {
  const spec = bangsSpec || {
    angleSpan: 1.15,
    xCoverageFactor: 0.97,
    peakCount: 7,
    yBottomCenter: 0.032,
    peakAmp: 0.015,
    partBias: 0.04,
    ryUV: 0.114,
    yC: -0.006
  };
  const safeTint = clampShadowCssAlpha(tintCss, 0.16);
  const yStart = h * (220 / 1024);
  const yEnd = h * (374 / 1024);
  const grad = ctx.createLinearGradient(0, yStart, 0, yEnd);
  grad.addColorStop(0.0, safeTint);
  grad.addColorStop(0.62, safeTint);
  grad.addColorStop(1.0, 'rgba(195, 130, 155, 0.0)');

  const steps = 64;
  ctx.save();
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(w, 0);
  ctx.lineTo(w, yStart);

  for (let i = steps; i >= 0; i--) {
    const u = i / steps;
    const angle = -spec.angleSpan + u * spec.angleSpan * 2.0;
    const uCentered = (u - 0.5) * 2.0;
    const theta = Math.asin(Math.max(-0.98, Math.min(0.98, Math.sin(angle) * spec.xCoverageFactor)));
    const x = (0.5 + theta * 0.5) * w;

    const wavePhase = (u - 0.5 - spec.partBias) * Math.PI * spec.peakCount;
    const tipFactor = Math.pow(Math.abs(Math.sin(wavePhase)), 1.30);
    const y3d = spec.yBottomCenter + (1.0 - tipFactor) * spec.peakAmp - 0.006;
    const v = 0.5 + (y3d - spec.yC) / (2.0 * spec.ryUV);
    let yPx = Math.min(374 / 1024, Math.max(220 / 1024, 1.0 - v)) * h;

    // Desvanecimiento suave hacia la línea del pelo en las sienes descubiertas
    const templeLift = Math.pow(clamp01((Math.abs(uCentered) - 0.78) / 0.22), 2.0);
    yPx = yPx * (1.0 - templeLift) + yStart * templeLift;
    ctx.lineTo(x, yPx);
  }

  ctx.lineTo(0, yStart);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * Dibuja un ojo anime/RPG 3D multicapa de alta legibilidad a distancia con trazos gruesos
 * anti-mipmap, iris profundo de 4 paradas, esclerótica pura y 3 reflejos luminosos.
 * En el espacio local espejado (scale(side, 1)), +X siempre es el extremo exterior del ojo.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} cx
 * @param {number} cy
 * @param {-1|1} side
 * @param {object} opts
 */
export function drawAnimeEye(ctx, cx, cy, side, opts) {
  const { isMale, eye, skinHex } = opts;
  const spec = isMale ? FACE_ATLAS_METRICS.male : FACE_ATLAS_METRICS.female;
  const ew = spec.ew;
  const eh = spec.eh;
  const isSapphire = eye.id === 'zafiro' || (!eye.id && eye.iris === 0x2d78e6);

  ctx.save();
  ctx.translate(cx, cy);

  // Parte simétrica respecto al eje facial (cx = 512)
  ctx.save();
  ctx.scale(side, 1);

  // 1. Esclerótica blanco puro (#ffffff) con franja lavanda-azul suave solo en el 15% superior
  ctx.beginPath();
  ctx.moveTo(-ew * 0.94, eh * 0.14);
  ctx.bezierCurveTo(-ew * 0.48, -eh * 0.94, ew * 0.50, -eh * 0.94, ew * 0.98, eh * 0.04);
  ctx.bezierCurveTo(ew * 0.56, eh * 0.74, -ew * 0.48, eh * 0.76, -ew * 0.94, eh * 0.14);
  ctx.closePath();

  const scleraGrad = ctx.createLinearGradient(0, -eh * 0.88, 0, eh * 0.74);
  scleraGrad.addColorStop(0.0, '#dce4f5');
  scleraGrad.addColorStop(0.16, '#ffffff');
  scleraGrad.addColorStop(1.0, '#ffffff');
  ctx.fillStyle = scleraGrad;
  ctx.fill();

  // Clip interior del ojo para iris, pupila y sombra de párpado
  ctx.save();
  ctx.clip();

  // 2. Iris grande (~70% altura del ojo) con aro limbal marcado y degradado de 4 paradas
  const irY = eh * 0.04;
  const irR = ew * 0.58;
  const irH = eh * 0.70;
  const topTone = isSapphire ? '#142c6b' : shadeHex(eye.ring, 0.72);
  const midTone = isSapphire ? '#2c78e0' : hexToCss(eye.iris);
  const lowerLight1 = isSapphire ? '#9eeeff' : mixHexCss(eye.glow, 0xffffff, 0.34);
  const lowerLight2 = isSapphire ? '#dbf9ff' : mixHexCss(eye.glow, 0xffffff, 0.74);

  ctx.save();
  ctx.translate(0, irY);
  ctx.scale(1.0, irH / irR);

  const irisGrad = ctx.createLinearGradient(0, -irR, 0, irR);
  irisGrad.addColorStop(0.0, topTone);
  irisGrad.addColorStop(0.42, midTone);
  irisGrad.addColorStop(0.74, lowerLight1);
  irisGrad.addColorStop(1.0, lowerLight2);

  ctx.beginPath();
  ctx.arc(0, 0, irR, 0, TAU);
  ctx.fillStyle = irisGrad;
  ctx.fill();

  // Aro limbal exterior grueso anti-mipmap (7.5-8.0 px en base 1024)
  ctx.lineWidth = spec.irisRingWidth;
  ctx.strokeStyle = isSapphire ? '#11245a' : shadeHex(eye.ring, 0.52);
  ctx.stroke();

  // Micro-fibras radiales sutiles del iris
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * TAU;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * irR * 0.34, Math.sin(a) * irR * 0.34);
    ctx.lineTo(Math.cos(a) * irR * 0.86, Math.sin(a) * irR * 0.86);
    ctx.stroke();
  }

  // Media luna luminosa nítida en el tercio inferior del iris
  const crescentGrad = ctx.createLinearGradient(0, irR * 0.18, 0, irR * 0.90);
  crescentGrad.addColorStop(0.0, 'rgba(158, 238, 255, 0.0)');
  crescentGrad.addColorStop(0.42, isSapphire ? 'rgba(158, 238, 255, 0.86)' : 'rgba(255, 255, 255, 0.52)');
  crescentGrad.addColorStop(1.0, isSapphire ? 'rgba(219, 249, 255, 0.98)' : 'rgba(255, 255, 255, 0.88)');
  ctx.fillStyle = crescentGrad;
  ctx.beginPath();
  ctx.arc(0, irR * 0.42, irR * 0.60, 0.08 * Math.PI, 0.92 * Math.PI);
  ctx.quadraticCurveTo(
    0,
    irR * 0.62,
    -Math.cos(0.08 * Math.PI) * irR * 0.60,
    irR * 0.42 + Math.sin(0.08 * Math.PI) * irR * 0.60
  );
  ctx.closePath();
  ctx.fill();

  // Pupila pequeña y nítida (~26% del radio del iris) en azul-negro profundo #0a1230
  const pupilR = irR * 0.26;
  ctx.beginPath();
  ctx.arc(0, -irR * 0.02, pupilR + 2.5, 0, TAU);
  ctx.strokeStyle = isSapphire ? 'rgba(180, 238, 255, 0.68)' : 'rgba(255, 255, 255, 0.56)';
  ctx.lineWidth = 2.4;
  ctx.stroke();

  ctx.fillStyle = '#0a1230';
  ctx.beginPath();
  ctx.arc(0, -irR * 0.02, pupilR, 0, TAU);
  ctx.fill();

  // Sombra sutil del párpado superior sobre el iris
  const lidShadow = ctx.createLinearGradient(0, -irR, 0, -irR * 0.16);
  lidShadow.addColorStop(0, 'rgba(16, 10, 28, 0.46)');
  lidShadow.addColorStop(1, 'rgba(16, 10, 28, 0.0)');
  ctx.fillStyle = lidShadow;
  ctx.fillRect(-irR, -irR, irR * 2, irR);

  ctx.restore();
  ctx.restore(); // Fin clip

  // 3. Pestaña superior gruesa anti-mipmap (18.5-20.5 px en base 1024), afinada hacia lagrimal
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#140d1e';

  ctx.lineWidth = spec.upperLashWidth * 0.65;
  ctx.beginPath();
  ctx.moveTo(-ew * 0.94, eh * 0.14);
  ctx.quadraticCurveTo(-ew * 0.62, -eh * 0.60, -ew * 0.18, -eh * 0.85);
  ctx.stroke();

  ctx.lineWidth = spec.upperLashWidth;
  ctx.beginPath();
  ctx.moveTo(-ew * 0.34, -eh * 0.78);
  ctx.bezierCurveTo(ew * 0.08, -eh * 0.96, ew * 0.58, -eh * 0.86, ew * 1.03, -eh * 0.04);
  ctx.stroke();

  if (!isMale) {
    // 3 puntas exteriores definidas en femenino
    ctx.lineWidth = 7.6;
    ctx.beginPath();
    ctx.moveTo(ew * 0.78, -eh * 0.34);
    ctx.quadraticCurveTo(ew * 1.02, -eh * 0.42, ew * 1.20, -eh * 0.58);
    ctx.stroke();

    ctx.lineWidth = 6.2;
    ctx.beginPath();
    ctx.moveTo(ew * 0.89, -eh * 0.18);
    ctx.quadraticCurveTo(ew * 1.09, -eh * 0.23, ew * 1.25, -eh * 0.34);
    ctx.stroke();

    ctx.lineWidth = 4.8;
    ctx.beginPath();
    ctx.moveTo(ew * 0.96, -eh * 0.04);
    ctx.quadraticCurveTo(ew * 1.11, -eh * 0.07, ew * 1.22, -eh * 0.13);
    ctx.stroke();
  } else {
    // 2 puntas exteriores definidas en masculino
    ctx.lineWidth = 5.6;
    ctx.beginPath();
    ctx.moveTo(ew * 0.86, -eh * 0.18);
    ctx.quadraticCurveTo(ew * 1.03, -eh * 0.24, ew * 1.15, -eh * 0.33);
    ctx.stroke();

    ctx.lineWidth = 4.2;
    ctx.beginPath();
    ctx.moveTo(ew * 0.94, -eh * 0.05);
    ctx.quadraticCurveTo(ew * 1.06, -eh * 0.08, ew * 1.16, -eh * 0.15);
    ctx.stroke();
  }

  // 4. Párpado inferior visible anti-mipmap (5.2-5.6 px) bajo el tramo exterior-medio
  ctx.strokeStyle = 'rgba(34, 20, 38, 0.54)';
  ctx.lineWidth = spec.lowerLidWidth;
  ctx.beginPath();
  ctx.moveTo(-ew * 0.36, eh * 0.64);
  ctx.quadraticCurveTo(ew * 0.18, eh * 0.72, ew * 0.74, eh * 0.38);
  ctx.stroke();

  // 5. Pliegue del párpado superior limpio (4.2-4.5 px)
  ctx.strokeStyle = shadeHex(skinHex, 0.68);
  ctx.lineWidth = spec.foldWidth;
  ctx.beginPath();
  ctx.moveTo(-ew * 0.70, -eh * 0.80);
  ctx.quadraticCurveTo(0, -eh * 1.06, ew * 0.76, -eh * 0.74);
  ctx.stroke();

  ctx.restore(); // Fin transform simétrico scale(side, 1)

  // 6. Tres reflejos blancos grandes estilo ilustración anime (consistentes arriba-izq -> abajo-der)
  // Principal ovalado grande (~26x22 px en femenino) arriba-izquierda
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.ellipse(-ew * 0.22, -eh * 0.22, isMale ? 11.0 : 13.0, isMale ? 9.5 : 11.0, -0.24, 0, TAU);
  ctx.fill();

  // Secundario claro (~12x12 px) en borde inferior-derecho sobre la media luna celeste
  ctx.fillStyle = 'rgba(255, 255, 255, 0.98)';
  ctx.beginPath();
  ctx.arc(ew * 0.20, eh * 0.26, isMale ? 5.2 : 6.0, 0, TAU);
  ctx.fill();

  // Micro-destello auxiliar (~7x7 px) arriba-derecha
  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
  ctx.beginPath();
  ctx.arc(ew * 0.24, -eh * 0.28, isMale ? 3.2 : 3.6, 0, TAU);
  ctx.fill();

  ctx.restore();
}

/**
 * Genera y cachea en memoria el atlas facial (1024x1024 o 2048x2048 si highRes=true)
 * y mapa de parpadeo (512x512 o 1024x1024) sincronizados con FACE_ATLAS_METRICS y FACE_UV.
 *
 * @param {object} [options]
 * @returns {{ openMap: THREE.CanvasTexture, blinkMap: THREE.CanvasTexture, eyeBoundsUV: typeof FACE_UV }}
 */
export function createFaceTextureSet(options = {}) {
  const {
    skin = { id: 'porcelana', hex: 0xfbe0d2, blush: 0xf498b4, lip: 0xe35f90 },
    eye = { id: 'zafiro', iris: 0x2d78e6, ring: 0x164296, glow: 0x8ad6ff },
    hairColor = { id: 'rubio_miel', brow: 0x9c743a },
    archetype = 'female',
    expression = 'gentle_smile',
    highRes = false,
    hairShadowTint = 'rgba(195, 130, 155, 0.14)'
  } = options;

  const isMale = archetype === 'male';
  const resTag = highRes ? '2k' : '1k';
  const cacheKey = `${skin.id || skin.hex}|${eye.id || eye.iris}|${hairColor.id || hairColor.brow}|${archetype}|${expression}|${resTag}|${hairShadowTint}`;
  const cached = _faceTexCache.get(cacheKey);
  if (cached) return cached;

  const M = FACE_ATLAS_METRICS;
  const spec = isMale ? M.male : M.female;
  const eyeDx = isMale ? M.eyeDxMale : M.eyeDx;
  const size = highRes ? M.baseSize * 2 : M.baseSize;
  const scale = highRes ? 2 : 1;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const skinCss = hexToCss(skin.hex);

  ctx.save();
  ctx.scale(scale, scale);

  ctx.fillStyle = skinCss;
  ctx.fillRect(0, 0, M.baseSize, M.baseSize);

  // Degradado sutil cálido centrado en la parte frontal del rostro
  const warmGlow = ctx.createRadialGradient(M.centerX, 530, 60, M.centerX, 530, 390);
  warmGlow.addColorStop(0, 'rgba(255, 244, 238, 0.16)');
  warmGlow.addColorStop(1, 'rgba(225, 165, 168, 0.0)');
  ctx.fillStyle = warmGlow;
  ctx.fillRect(0, 0, M.baseSize, M.baseSize);

  // Sombra suave pintada bajo la línea del flequillo (y ~ 250..396)
  paintBangsShadow(ctx, M.baseSize, M.baseSize, hairShadowTint);

  // Rubor anime limpio bajo los pómulos (#ff88ad)
  const blushY = M.blushY;
  for (const s of [-1, 1]) {
    const cx = M.centerX + s * M.blushDx;
    const g = ctx.createRadialGradient(cx, blushY, 4, cx, blushY, isMale ? 50 : 72);
    g.addColorStop(0, isMale ? 'rgba(255, 136, 173, 0.16)' : 'rgba(255, 136, 173, 0.36)');
    g.addColorStop(0.55, isMale ? 'rgba(255, 136, 173, 0.06)' : 'rgba(255, 136, 173, 0.15)');
    g.addColorStop(1, 'rgba(255, 136, 173, 0.0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, blushY, 74, 42, 0, 0, TAU);
    ctx.fill();

    if (!isMale && highRes) {
      ctx.strokeStyle = 'rgba(255, 128, 168, 0.28)';
      ctx.lineWidth = 2.0;
      ctx.lineCap = 'round';
      for (const off of [-8, 8]) {
        ctx.beginPath();
        ctx.moveTo(cx + off - 7, blushY + 6);
        ctx.lineTo(cx + off + 5, blushY - 7);
        ctx.stroke();
      }
    }
  }

  // Ojos grandes de alta legibilidad en escala isotrópica 1:1
  drawAnimeEye(ctx, M.centerX - eyeDx, M.eyeY, -1, { isMale, eye, skinHex: skin.hex });
  drawAnimeEye(ctx, M.centerX + eyeDx, M.eyeY, 1, { isMale, eye, skinHex: skin.hex });

  // Cejas nítidas anti-mipmap (>= 7 px) centradas sobre los ojos
  ctx.strokeStyle = hexToCss(hairColor.brow);
  ctx.lineCap = 'round';
  ctx.lineWidth = isMale ? M.browWidthMale : M.browWidth;
  const browY = isMale ? M.browYMale : M.browY;
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(M.centerX + s * (eyeDx - spec.ew * 0.75), browY + 6);
    ctx.quadraticCurveTo(
      M.centerX + s * (eyeDx + spec.ew * 0.08),
      browY - (isMale ? 10 : 16),
      M.centerX + s * (eyeDx + spec.ew * 0.96),
      browY + 2
    );
    ctx.stroke();
  }

  // Nariz sutil: punto/coma melocotón-rosada cálida en (512, 585), cero líneas grises
  const noseShade = ctx.createRadialGradient(M.centerX, M.noseY, 0.8, M.centerX, M.noseY, 10);
  noseShade.addColorStop(0, 'rgba(224, 146, 134, 0.46)');
  noseShade.addColorStop(0.65, 'rgba(232, 166, 148, 0.18)');
  noseShade.addColorStop(1, 'rgba(232, 166, 148, 0.0)');
  ctx.fillStyle = noseShade;
  ctx.beginPath();
  ctx.ellipse(M.centerX, M.noseY, 5.5, 3.2, 0.15, 0, TAU);
  ctx.fill();

  // Boca sonriente limpia en y = 640 con grosor anti-mipmap (>= 5.5 px)
  const lipY = M.mouthY;
  const lipW = isMale ? 26 : 29;
  ctx.lineCap = 'round';

  if (!isMale) {
    const coralGrad = ctx.createRadialGradient(M.centerX, lipY + 8, 1, M.centerX, lipY + 8, 18);
    coralGrad.addColorStop(0, 'rgba(255, 162, 158, 0.48)');
    coralGrad.addColorStop(0.65, 'rgba(255, 178, 172, 0.20)');
    coralGrad.addColorStop(1, 'rgba(255, 178, 172, 0.0)');
    ctx.fillStyle = coralGrad;
    ctx.beginPath();
    ctx.ellipse(M.centerX, lipY + 8, 17, 6.2, 0, 0, TAU);
    ctx.fill();
  }

  ctx.strokeStyle = isMale ? '#9c5c64' : '#b45a6b';
  ctx.lineWidth = isMale ? M.mouthStrokeWidthMale : M.mouthStrokeWidth;
  ctx.beginPath();
  ctx.moveTo(M.centerX - lipW, lipY - 2.5);
  ctx.quadraticCurveTo(M.centerX, lipY + 5.5, M.centerX + lipW, lipY - 2.5);
  ctx.stroke();

  if (!isMale) {
    ctx.fillStyle = 'rgba(255, 245, 246, 0.72)';
    ctx.beginPath();
    ctx.ellipse(M.centerX, lipY + 9.5, 6.5, 2.2, 0, 0, TAU);
    ctx.fill();
  }

  ctx.restore();

  const openMap = new THREE.CanvasTexture(canvas);
  openMap.colorSpace = THREE.SRGBColorSpace;
  openMap.anisotropy = 4;
  openMap.generateMipmaps = true;
  openMap.minFilter = THREE.LinearMipmapLinearFilter;
  openMap.magFilter = THREE.LinearFilter;
  openMap.needsUpdate = true;

  // Textura blinkMap (512x512 o 1024x1024 si highRes) usando exactamente las mismas métricas / 2
  const bBase = 512;
  const bSize = highRes ? 1024 : 512;
  const bScale = highRes ? 2 : 1;
  const bCanvas = document.createElement('canvas');
  bCanvas.width = bSize;
  bCanvas.height = bSize;
  const bCtx = bCanvas.getContext('2d');

  bCtx.save();
  bCtx.scale(bScale, bScale);

  bCtx.fillStyle = skinCss;
  bCtx.fillRect(0, 0, bBase, bBase);

  const bWarmGlow = bCtx.createRadialGradient(256, 265, 30, 256, 265, 195);
  bWarmGlow.addColorStop(0, 'rgba(255, 244, 238, 0.16)');
  bWarmGlow.addColorStop(1, 'rgba(225, 165, 168, 0.0)');
  bCtx.fillStyle = bWarmGlow;
  bCtx.fillRect(0, 0, bBase, bBase);

  paintBangsShadow(bCtx, bBase, bBase, hairShadowTint);

  const bEyeDx = eyeDx * 0.5;
  const bEyeY = M.eyeY * 0.5;
  const bEw = spec.ew * 0.5;
  const bEh = spec.eh * 0.5;

  for (const [ex, side] of [[256 - bEyeDx, -1], [256 + bEyeDx, 1]]) {
    bCtx.save();
    bCtx.translate(ex, bEyeY);
    bCtx.scale(side, 1);

    // Pliegue sutil del párpado cerrado
    bCtx.strokeStyle = shadeHex(skin.hex, 0.70);
    bCtx.lineWidth = spec.foldWidth * 0.5;
    bCtx.lineCap = 'round';
    bCtx.beginPath();
    bCtx.moveTo(-bEw * 0.72, -bEh * 0.34);
    bCtx.quadraticCurveTo(0, -bEh * 0.52, bEw * 0.74, -bEh * 0.30);
    bCtx.stroke();

    // Pestañas cerradas gruesas (18 px en base 1024 -> 9.0 px en base 512)
    bCtx.strokeStyle = '#140d1e';
    bCtx.lineCap = 'round';
    bCtx.lineWidth = isMale ? 8.2 : 9.0;
    bCtx.beginPath();
    bCtx.moveTo(-bEw * 0.88, bEh * 0.04);
    bCtx.bezierCurveTo(-bEw * 0.34, bEh * 0.32, bEw * 0.36, bEh * 0.32, bEw * 0.94, bEh * 0.02);
    bCtx.stroke();

    if (!isMale) {
      bCtx.lineWidth = 3.8;
      bCtx.beginPath();
      bCtx.moveTo(bEw * 0.80, bEh * 0.06);
      bCtx.lineTo(bEw * 1.12, -bEh * 0.08);
      bCtx.stroke();
    }

    bCtx.restore();
  }

  bCtx.restore();

  const blinkMap = new THREE.CanvasTexture(bCanvas);
  blinkMap.colorSpace = THREE.SRGBColorSpace;
  blinkMap.anisotropy = 4;
  blinkMap.generateMipmaps = true;
  blinkMap.minFilter = THREE.LinearMipmapLinearFilter;
  blinkMap.magFilter = THREE.LinearFilter;
  blinkMap.needsUpdate = true;

  const entry = { openMap, blinkMap, eyeBoundsUV: getFaceUV(archetype) };
  _faceTexCache.set(cacheKey, entry);
  return entry;
}
