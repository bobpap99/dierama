import * as THREE from "three";
import { OrbitControls } from "../vendor/OrbitControls.js";

const canvas = document.getElementById("stage");
const errorBox = document.getElementById("error");
const caption = document.getElementById("caption");
const thought = document.getElementById("thought");
const playBtn = document.getElementById("playBtn");
const pauseBtn = document.getElementById("pauseBtn");
const repeatBtn = document.getElementById("repeatBtn");

const GROUND_Y = 0.26;
const APPLE_COLORS = [0xa51d16, 0x8e1612, 0xb42318, 0x6f9a32, 0x8fb83a, 0xc4b24a, 0xa51d16, 0x5e8a28];

const clock = new THREE.Clock();
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpHold = new THREE.Vector3();
const tmpThought = new THREE.Vector3();

let renderer, scene, camera, controls;
let playing = false;
let repeating = false;
let paused = false;
let storyTime = 0;
let captionShown = false;
let camTween = null;

const NORMAL_CAM_POS = new THREE.Vector3(3.95, 3.35, 6.25);
const NORMAL_CAM_TARGET = new THREE.Vector3(0.85, 0.55, -0.35);
const TOP_CAM_TARGET = new THREE.Vector3(0.0, 0.35, 0.0);

const idleApples = [];
const storyApples = [];
const actors = {};

function showError(err) {
  errorBox.hidden = false;
  errorBox.textContent = String(err && err.stack ? err.stack : err);
}

function faceAlong(object, dx, dz) {
  if (dx * dx + dz * dz < 1e-8) return;
  // Local forward is -Z. Check: moving toward -Z (dx=0, dz=-1) gives rotation.y = 0.
  object.rotation.y = Math.atan2(-dx, -dz);
}

function mat(color, extras = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: extras.roughness ?? 0.82,
    metalness: extras.metalness ?? 0.04,
    emissive: extras.emissive ?? 0x000000,
    emissiveIntensity: extras.emissiveIntensity ?? 0,
    side: extras.side ?? THREE.FrontSide,
  });
}

function mesh(geo, material, x, y, z, cast = true) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.castShadow = cast;
  m.receiveShadow = true;
  return m;
}

const appleSkinCache = new Map();
let sharedAppleBodyGeo = null;
let sharedAppleStemGeo = null;
let sharedAppleLeafGeo = null;
let sharedAppleCalyxGeo = null;

function createAppleSkinTexture(hexColor) {
  if (appleSkinCache.has(hexColor)) return appleSkinCache.get(hexColor);

  const base = new THREE.Color(hexColor);
  const dark = base.clone().multiplyScalar(0.62);
  const bright = base.clone().lerp(new THREE.Color(0xf4d26a), 0.34);
  const blush = base.clone().lerp(new THREE.Color(hexColor === 0x6f9a32 || hexColor === 0x8fb83a || hexColor === 0x5e8a28 ? 0xecd96a : 0xf0aa42), 0.52);

  const w = 256;
  const h = 128;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  const rand = createRng((hexColor & 0x7fff) + 73);

  // Vertical gradient: darker calyx basin (bottom) -> bright mid-cheek -> russet/deep stem cavity (top).
  // Note: LatheGeometry V runs 0 (bottom dimple) -> 1 (top stem cavity).
  const vGrad = ctx.createLinearGradient(0, h, 0, 0);
  vGrad.addColorStop(0.0, "#" + dark.getHexString());
  vGrad.addColorStop(0.18, "#" + base.getHexString());
  vGrad.addColorStop(0.55, "#" + bright.getHexString());
  vGrad.addColorStop(0.84, "#" + base.getHexString());
  vGrad.addColorStop(1.0, "#7f6330");
  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, w, h);

  // Soft warm sunlit blush patch on one side of the apple.
  const bx = w * (0.28 + rand() * 0.44);
  const by = h * 0.46;
  const bGrad = ctx.createRadialGradient(bx, by, 6, bx, by, 58);
  bGrad.addColorStop(0, `rgba(${Math.round(blush.r * 255)}, ${Math.round(blush.g * 255)}, ${Math.round(blush.b * 255)}, 0.55)`);
  bGrad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = bGrad;
  ctx.fillRect(0, 0, w, h);

  // Natural vertical apple skin striations.
  for (let i = 0; i < 65; i++) {
    const x = rand() * w;
    const sw = 1 + rand() * 3.5;
    const isLight = rand() > 0.48;
    const col = isLight ? bright : dark;
    ctx.fillStyle = `rgba(${Math.round(col.r * 255)}, ${Math.round(col.g * 255)}, ${Math.round(col.b * 255)}, ${0.08 + rand() * 0.16})`;
    ctx.fillRect(x, h * 0.08, sw, h * 0.84);
  }

  // Subtle pale lenticel speckles typical of crisp apple skin.
  for (let i = 0; i < 190; i++) {
    const x = rand() * w;
    const y = h * (0.14 + rand() * 0.72);
    const r = 0.6 + rand() * 1.1;
    ctx.fillStyle = `rgba(248, 232, 178, ${0.18 + rand() * 0.25})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 2;
  appleSkinCache.set(hexColor, tex);
  return tex;
}

function getAppleGeometries() {
  if (sharedAppleBodyGeo) {
    return {
      body: sharedAppleBodyGeo,
      stem: sharedAppleStemGeo,
      leaf: sharedAppleLeafGeo,
      calyx: sharedAppleCalyxGeo,
    };
  }

  // Classic wider-than-tall apple silhouette with bottom calyx basin and recessed top stem cavity.
  const profile = [
    [0.008, 0.036],
    [0.038, 0.022],
    [0.078, 0.0],
    [0.128, 0.024],
    [0.168, 0.075],
    [0.194, 0.145],
    [0.205, 0.215],
    [0.192, 0.278],
    [0.156, 0.322],
    [0.102, 0.342],
    [0.058, 0.322],
    [0.032, 0.285],
    [0.008, 0.256],
  ].map(([x, y]) => new THREE.Vector2(x, y));

  const body = new THREE.LatheGeometry(profile, 28);
  // Subtle natural 5-lobe apple contour around cheeks and shoulders.
  const pos = body.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    if (r > 0.04) {
      const theta = Math.atan2(z, x);
      const lobeFactor = Math.sin(Math.min(1, y / 0.34) * Math.PI);
      const mul = 1 + Math.cos(theta * 5) * 0.032 * lobeFactor;
      pos.setX(i, x * mul);
      pos.setZ(i, z * mul);
    }
  }
  body.computeVertexNormals();

  // Gently curved woody stem rising out of the recessed cavity.
  const stemCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.0, 0.248, 0.0),
    new THREE.Vector3(0.008, 0.325, 0.004),
    new THREE.Vector3(0.032, 0.398, -0.004),
    new THREE.Vector3(0.058, 0.448, 0.002),
  ]);
  const stem = new THREE.TubeGeometry(stemCurve, 10, 0.0135, 7, false);

  // Sculpted curved apple leaf with pointed tip.
  const leafShape = new THREE.Shape();
  leafShape.moveTo(0, 0);
  leafShape.quadraticCurveTo(0.075, 0.055, 0.165, 0.01);
  leafShape.quadraticCurveTo(0.195, 0.0, 0.215, 0.0);
  leafShape.quadraticCurveTo(0.195, 0.0, 0.165, -0.01);
  leafShape.quadraticCurveTo(0.075, -0.055, 0, 0);
  const leaf = new THREE.ShapeGeometry(leafShape, 10);
  const lp = leaf.attributes.position;
  for (let i = 0; i < lp.count; i++) {
    const lx = lp.getX(i);
    const ly = lp.getY(i);
    // Gentle arch along length and slight V-fold across midrib.
    const archZ = Math.sin((lx / 0.215) * Math.PI) * 0.028 - Math.abs(ly) * 0.18;
    lp.setZ(i, archZ);
  }
  leaf.rotateX(-Math.PI / 2);
  leaf.computeVertexNormals();

  // Small 5-pointed blossom-end calyx tucked into the bottom basin.
  const calyx = new THREE.CylinderGeometry(0.026, 0.012, 0.022, 5);

  sharedAppleBodyGeo = body;
  sharedAppleStemGeo = stem;
  sharedAppleLeafGeo = leaf;
  sharedAppleCalyxGeo = calyx;
  return { body, stem, leaf, calyx };
}

function makeApple(color, scale = 1) {
  const g = new THREE.Group();
  const geo = getAppleGeometries();

  const skin = new THREE.MeshStandardMaterial({
    map: createAppleSkinTexture(color),
    roughness: 0.26,
    metalness: 0.02,
    emissive: color,
    emissiveIntensity: 0.04,
  });
  const body = mesh(geo.body, skin, 0, 0, 0);

  const calyx = mesh(
    geo.calyx,
    mat(0x3a2b1c, { roughness: 0.92 }),
    0,
    0.032,
    0,
    false
  );

  const stem = mesh(
    geo.stem,
    mat(0x4b2f18, { roughness: 0.85 }),
    0,
    0,
    0
  );

  const leaf = mesh(
    geo.leaf,
    mat(0x3e7d2b, { roughness: 0.6, side: THREE.DoubleSide }),
    0.022,
    0.365,
    0.0
  );
  leaf.rotation.set(0.18, 0.25, -0.32);

  g.add(body, calyx, stem, leaf);
  g.scale.setScalar(scale);
  g.userData.baseScale = scale;
  g.userData.radius = 0.205 * scale;
  return g;
}

function makePerson({ robe, sash, skin = 0xc9956a, beard = true, tall = 1 }) {
  const g = new THREE.Group();
  const robeMat = mat(robe, { roughness: 0.9 });
  const skinMat = mat(skin, { roughness: 0.7 });
  const sashMat = mat(sash, { roughness: 0.75 });
  const hairMat = mat(0x2a1a10, { roughness: 0.95 });

  const body = mesh(new THREE.CylinderGeometry(0.2 * tall, 0.28 * tall, 0.82 * tall, 12), robeMat, 0, 0.78 * tall, 0);
  const skirt = mesh(new THREE.CylinderGeometry(0.28 * tall, 0.4 * tall, 0.55 * tall, 12), robeMat, 0, 0.3 * tall, 0);
  const belt = mesh(new THREE.CylinderGeometry(0.23 * tall, 0.23 * tall, 0.08 * tall, 12), sashMat, 0, 0.92 * tall, 0);
  const head = mesh(new THREE.SphereGeometry(0.17 * tall, 14, 12), skinMat, 0, 1.38 * tall, 0);
  const cap = mesh(new THREE.SphereGeometry(0.175 * tall, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), hairMat, 0, 1.43 * tall, 0);
  // Nose sits on local -Z, the same forward axis faceAlong uses.
  const nose = mesh(new THREE.SphereGeometry(0.035 * tall, 8, 6), skinMat, 0, 1.36 * tall, -0.15 * tall);
  const eyeMat = mat(0x1a120c, { roughness: 0.4 });
  const eyeL = mesh(new THREE.SphereGeometry(0.022 * tall, 6, 6), eyeMat, 0.055 * tall, 1.4 * tall, -0.14 * tall);
  const eyeR = eyeL.clone();
  eyeR.position.x = -0.055 * tall;
  g.add(body, skirt, belt, head, cap, nose, eyeL, eyeR);

  if (beard) {
    const beardMesh = mesh(new THREE.SphereGeometry(0.12 * tall, 10, 8), hairMat, 0, 1.24 * tall, -0.09 * tall);
    beardMesh.scale.set(0.95, 1.2, 0.72);
    g.add(beardMesh);
  }

  const armL = mesh(new THREE.CylinderGeometry(0.05 * tall, 0.055 * tall, 0.58 * tall, 8), robeMat, 0.3 * tall, 0.92 * tall, 0);
  const armR = armL.clone();
  armR.position.x = -0.3 * tall;
  armL.rotation.z = 0.22;
  armR.rotation.z = -0.22;
  const handL = mesh(new THREE.SphereGeometry(0.045 * tall, 8, 6), skinMat, 0.36 * tall, 0.64 * tall, 0);
  const handR = handL.clone();
  handR.position.x = -0.36 * tall;
  g.add(armL, armR, handL, handR);

  const sandalL = mesh(new THREE.BoxGeometry(0.12 * tall, 0.05 * tall, 0.22 * tall), mat(0x4a2e18), 0.1 * tall, 0.03 * tall, -0.03 * tall);
  const sandalR = sandalL.clone();
  sandalR.position.x = -0.1 * tall;
  g.add(sandalL, sandalR);

  g.userData.armL = armL;
  g.userData.armR = armR;
  g.userData.handL = handL;
  g.userData.handR = handR;
  g.userData.tall = tall;
  return g;
}

function walkBob(person, t, moving) {
  const amp = moving ? 0.035 : 0.008;
  person.position.y = GROUND_Y + Math.abs(Math.sin(t * (moving ? 8 : 2))) * amp;
  const swing = moving ? Math.sin(t * 8) * 0.35 : Math.sin(t * 1.4) * 0.05;
  person.userData.armL.rotation.x = swing;
  if (!person.userData.holding) person.userData.armR.rotation.x = -swing;
}

function followPath(person, points, t) {
  const clamped = Math.min(1, Math.max(0, t));
  const n = points.length - 1;
  const f = clamped * n;
  const i = Math.min(Math.floor(f), n - 1);
  const u = f - i;
  tmpA.copy(points[i]);
  tmpB.copy(points[i + 1]);
  person.position.lerpVectors(tmpA, tmpB, u);
  faceAlong(person, tmpB.x - tmpA.x, tmpB.z - tmpA.z);
  return clamped > 0 && clamped < 1;
}

function makeBasket() {
  const g = new THREE.Group();
  const wicker = mat(0x8a5a2b, { roughness: 0.78 });
  const dark = mat(0x6a4220, { roughness: 0.82 });
  const body = mesh(new THREE.CylinderGeometry(0.42, 0.32, 0.38, 16, 1, true), wicker, 0, 0.19, 0);
  body.material.side = THREE.DoubleSide;
  const base = mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.05, 16), dark, 0, 0.025, 0);
  const rim = mesh(new THREE.TorusGeometry(0.42, 0.03, 8, 20), dark, 0, 0.38, 0, false);
  rim.rotation.x = Math.PI / 2;
  const handle = mesh(new THREE.TorusGeometry(0.28, 0.024, 8, 16, Math.PI), dark, 0, 0.4, 0, false);
  g.add(body, base, rim, handle);
  return g;
}

function holdPoint(person, out) {
  // Basket rides on the carrier's right side. Local right is -X when facing -Z.
  tmpHold.set(-0.58 * person.userData.tall, 0.58 * person.userData.tall, 0.04);
  tmpHold.applyAxisAngle(new THREE.Vector3(0, 1, 0), person.rotation.y);
  return out.copy(person.position).add(tmpHold);
}

function scatterIdleApples() {
  const group = new THREE.Group();
  // Idle apples sit in a Y.B monogram, readable from the top-down start view.
  const glyphs = {
    Y: [
      "X...X",
      ".X.X.",
      "..X..",
      "..X..",
      "..X..",
      "..X..",
      "..X..",
    ],
    B: [
      "XXXX.",
      "X...X",
      "X...X",
      "XXXX.",
      "X...X",
      "X...X",
      "XXXX.",
    ],
  };
  const spacing = 0.43;
  const rows = 7;
  const letterWidth = 5;
  const gap = 0.52;
  const periodGap = 0.48;
  const totalWidth = letterWidth * spacing + gap + spacing + periodGap + letterWidth * spacing;
  const originX = -totalWidth / 2 + 0.08;
  const originZ = -((rows - 1) * spacing) / 2 - 0.08;
  const spots = [];

  const addGlyph = (pattern, startX) => {
    pattern.forEach((row, r) => {
      [...row].forEach((cell, c) => {
        if (cell !== "X") return;
        spots.push({
          x: startX + c * spacing,
          z: originZ + r * spacing,
        });
      });
    });
  };

  addGlyph(glyphs.Y, originX);
  spots.push({
    x: originX + letterWidth * spacing + gap,
    z: originZ + (rows - 1) * spacing,
  });
  addGlyph(glyphs.B, originX + letterWidth * spacing + gap + spacing + periodGap);

  const yCount = glyphs.Y.join("").split("X").length - 1;
  spots.forEach((spot, i) => {
    const color = i < yCount
      ? (i % 2 === 0 ? 0xa51d16 : 0xb42318)
      : i === yCount
        ? 0xc4b24a
        : (i % 2 === 0 ? 0x6f9a32 : 0x5e8a28);
    const apple = makeApple(color, 1.08);
    apple.position.set(spot.x, GROUND_Y, spot.z);
    apple.rotation.y = (i * 0.73) % (Math.PI * 2);
    apple.userData.spin = ((i % 5) - 2) * 0.025;
    group.add(apple);
    idleApples.push(apple);
  });
  return group;
}

const BASKET_TIP = {
  pos: new THREE.Vector3(0.42, GROUND_Y + 0.24, 0.18),
  rot: new THREE.Euler(0.12, 0.2, 1.48),
};
const CARRIER_IN = [
  new THREE.Vector3(-3.15, GROUND_Y, 1.35),
  new THREE.Vector3(-0.7, GROUND_Y, 0.85),
  new THREE.Vector3(1.35, GROUND_Y, 0.28),
];
const CARRIER_SLIP = [
  new THREE.Vector3(1.35, GROUND_Y, 0.28),
  new THREE.Vector3(2.55, GROUND_Y, -0.05),
];
const CARRIER_OUT = [
  new THREE.Vector3(2.55, GROUND_Y, -0.05),
  new THREE.Vector3(4.15, GROUND_Y, -0.42),
  new THREE.Vector3(6.5, GROUND_Y, -1.05),
];
const FINDER_IN = [
  new THREE.Vector3(5.7, GROUND_Y, -1.55),
  new THREE.Vector3(3.7, GROUND_Y, -0.85),
  new THREE.Vector3(2.45, GROUND_Y, -0.28),
];
const FINDER_TO_BASKET = [
  new THREE.Vector3(2.45, GROUND_Y, -0.28),
  new THREE.Vector3(1.45, GROUND_Y, -0.05),
  new THREE.Vector3(0.95, GROUND_Y, 0.22),
];
const FINDER_OUT = [
  new THREE.Vector3(0.95, GROUND_Y, 0.22),
  new THREE.Vector3(-0.55, GROUND_Y, -0.35),
  new THREE.Vector3(-5.6, GROUND_Y, -1.2),
];
const APPLE_LOOK = new THREE.Vector3(1.95, GROUND_Y, 0.72);

function makeStoryApples() {
  const spots = [
    [1.28, 1.05], [1.70, 1.28], [2.14, 1.08], [2.58, 0.78],
    [1.40, 0.48], [1.84, 0.22], [2.28, 0.42], [2.70, 0.18],
    [1.64, 0.72], [2.08, 0.68],
  ];
  const slots = [
    [-0.12, 0.11, -0.08], [0.0, 0.11, -0.1], [0.12, 0.11, -0.08],
    [-0.14, 0.11, 0.06], [0.0, 0.11, 0.08], [0.14, 0.11, 0.06],
    [-0.08, 0.21, -0.02], [0.08, 0.21, -0.02], [0.0, 0.21, 0.08], [-0.02, 0.29, 0.0],
  ];
  spots.forEach((spot, i) => {
    const apple = makeApple(APPLE_COLORS[i % APPLE_COLORS.length], 1.12);
    apple.visible = false;
    apple.userData.spill = new THREE.Vector3(spot[0], GROUND_Y, spot[1]);
    apple.userData.slot = new THREE.Vector3(slots[i][0], slots[i][1], slots[i][2]);
    scene.add(apple);
    storyApples.push(apple);
  });
}

function createRng(seed) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function createFloorTexture() {
  const size = 512;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  const rand = createRng(109);
  const cx = size / 2;
  const cy = size / 2;

  const grad = ctx.createRadialGradient(cx, cy, size * 0.06, cx, cy, size * 0.5);
  grad.addColorStop(0, "#d4b476");
  grad.addColorStop(0.55, "#c59f5f");
  grad.addColorStop(0.86, "#ae8849");
  grad.addColorStop(1, "#8c6936");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Packed concentric sweep tracks left by threshing and sweeping the floor.
  for (let i = 0; i < 42; i++) {
    const r = size * (0.09 + (i / 42) * 0.39);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = i % 2 === 0 ? "rgba(110, 76, 36, 0.14)" : "rgba(242, 214, 148, 0.14)";
    ctx.lineWidth = 2 + (i % 4) * 1.4;
    ctx.stroke();
  }

  // Fine compacted soil grit.
  for (let i = 0; i < 3600; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 1 + rand() * 2.5;
    const dark = rand() > 0.45;
    ctx.fillStyle = dark ? `rgba(92, 62, 28, ${0.08 + rand() * 0.16})` : `rgba(240, 212, 148, ${0.08 + rand() * 0.14})`;
    ctx.fillRect(x, y, w, w);
  }

  // Light golden chaff and short straw flecks dusted across the threshing floor.
  for (let i = 0; i < 1100; i++) {
    const angle = rand() * Math.PI * 2;
    const dist = Math.sqrt(rand()) * size * 0.48;
    const x = cx + Math.cos(angle) * dist;
    const y = cy + Math.sin(angle) * dist;
    const len = 4 + rand() * 11;
    const dir = rand() * Math.PI;
    const outerBoost = dist > size * 0.3 ? 0.38 : 0.2;
    ctx.beginPath();
    ctx.moveTo(x - Math.cos(dir) * len * 0.5, y - Math.sin(dir) * len * 0.5);
    ctx.lineTo(x + Math.cos(dir) * len * 0.5, y + Math.sin(dir) * len * 0.5);
    ctx.strokeStyle = rand() > 0.3
      ? `rgba(228, 192, 102, ${outerBoost + rand() * 0.26})`
      : `rgba(186, 144, 62, ${outerBoost + rand() * 0.22})`;
    ctx.lineWidth = 0.8 + rand() * 1.1;
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createGrainTexture() {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  const rand = createRng(311);

  ctx.fillStyle = "#cfa042";
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 4200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rx = 1 + rand() * 2.2;
    const ry = 0.8 + rand() * 1.4;
    const v = rand();
    ctx.fillStyle = v > 0.66
      ? "rgba(244, 212, 120, 0.72)"
      : v > 0.3
        ? "rgba(186, 134, 42, 0.65)"
        : "rgba(138, 94, 26, 0.45)";
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rand() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  return tex;
}

function createBurlapTexture() {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#a8875a";
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < size; i += 4) {
    ctx.fillStyle = i % 8 === 0 ? "rgba(74, 52, 26, 0.16)" : "rgba(232, 204, 152, 0.12)";
    ctx.fillRect(0, i, size, 2);
    ctx.fillRect(i, 0, 2, size);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function makeGrainHeap(radius, height, grainMat, strawMat, rand) {
  const g = new THREE.Group();
  const pts = [
    new THREE.Vector2(radius, 0.0),
    new THREE.Vector2(radius * 0.88, height * 0.18),
    new THREE.Vector2(radius * 0.66, height * 0.44),
    new THREE.Vector2(radius * 0.42, height * 0.72),
    new THREE.Vector2(radius * 0.2, height * 0.92),
    new THREE.Vector2(0.001, height),
  ];
  const mound = mesh(new THREE.LatheGeometry(pts, 28), grainMat, 0, 0, 0);
  g.add(mound);

  // Fringe of spilled stalks around the foot of the pile.
  const stalkGeo = new THREE.BoxGeometry(0.32, 0.014, 0.028);
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + (rand() - 0.5) * 0.22;
    const d = radius * (0.9 + rand() * 0.28);
    const stalk = mesh(stalkGeo, strawMat, Math.cos(a) * d, 0.008, Math.sin(a) * d, false);
    stalk.rotation.y = a + (rand() - 0.5) * 1.1;
    stalk.scale.x = 0.7 + rand() * 0.8;
    g.add(stalk);
  }
  return g;
}

function makeWheatSheaf(scale, grainMat, bandMat) {
  const g = new THREE.Group();
  const lower = mesh(new THREE.CylinderGeometry(0.11 * scale, 0.22 * scale, 0.42 * scale, 12), grainMat, 0, 0.21 * scale, 0);
  const waist = mesh(new THREE.TorusGeometry(0.12 * scale, 0.024 * scale, 6, 16), bandMat, 0, 0.43 * scale, 0);
  waist.rotation.x = Math.PI / 2;
  const upper = mesh(new THREE.CylinderGeometry(0.24 * scale, 0.11 * scale, 0.5 * scale, 12), grainMat, 0, 0.66 * scale, 0);
  const crown = mesh(new THREE.SphereGeometry(0.23 * scale, 10, 8), grainMat, 0, 0.9 * scale, 0);
  crown.scale.set(1, 0.45, 1);
  g.add(lower, waist, upper, crown);
  return g;
}

function makeThreshingSledge() {
  // Ancient wooden morag (threshing board) with curved front runners and crossbars.
  const g = new THREE.Group();
  const wood = mat(0x744d2a, { roughness: 0.88 });
  const darkWood = mat(0x4e321a, { roughness: 0.9 });
  const flint = mat(0x2f2a26, { roughness: 0.65 });

  for (let i = -1; i <= 1; i++) {
    const z = i * 0.24;
    const plank = mesh(new THREE.BoxGeometry(1.38, 0.07, 0.2), wood, 0, 0.08, z);
    const nose = mesh(new THREE.BoxGeometry(0.42, 0.065, 0.195), wood, 0.82, 0.15, z);
    nose.rotation.z = 0.42;
    g.add(plank, nose);
    for (let x = -0.5; x <= 0.5; x += 0.33) {
      g.add(mesh(new THREE.BoxGeometry(0.06, 0.045, 0.05), flint, x, 0.025, z, false));
    }
  }
  const bar1 = mesh(new THREE.BoxGeometry(0.14, 0.08, 0.78), darkWood, -0.38, 0.14, 0);
  const bar2 = mesh(new THREE.BoxGeometry(0.14, 0.08, 0.78), darkWood, 0.34, 0.14, 0);
  const hitch = mesh(new THREE.TorusGeometry(0.09, 0.018, 6, 12), mat(0x52463a, { metalness: 0.4, roughness: 0.5 }), 0.99, 0.23, 0, false);
  hitch.rotation.y = Math.PI / 2;
  g.add(bar1, bar2, hitch);
  return g;
}

function makeWinnowingFork() {
  const g = new THREE.Group();
  const wood = mat(0x7d5530, { roughness: 0.86 });
  const shaft = mesh(new THREE.CylinderGeometry(0.026, 0.03, 1.85, 8), wood, 0, 0.92, 0);
  const head = mesh(new THREE.BoxGeometry(0.42, 0.055, 0.05), wood, 0, 1.82, 0);
  g.add(shaft, head);
  for (let i = -1.5; i <= 1.5; i += 1) {
    const tine = mesh(new THREE.CylinderGeometry(0.01, 0.02, 0.38, 6), wood, i * 0.11, 2.0, 0.05);
    tine.rotation.x = 0.26;
    g.add(tine);
  }
  return g;
}

function makeGrainSack(scale, burlapMat, ropeMat) {
  const g = new THREE.Group();
  const body = mesh(new THREE.SphereGeometry(0.32 * scale, 14, 12), burlapMat, 0, 0.32 * scale, 0);
  body.scale.set(0.95, 1.12, 0.86);
  const tie = mesh(new THREE.TorusGeometry(0.11 * scale, 0.022 * scale, 6, 12), ropeMat, 0, 0.63 * scale, 0);
  tie.rotation.x = Math.PI / 2;
  const mouth = mesh(new THREE.ConeGeometry(0.14 * scale, 0.16 * scale, 10), burlapMat, 0, 0.7 * scale, 0);
  mouth.rotation.x = Math.PI;
  g.add(body, tie, mouth);
  return g;
}

function scatterWheatBed(floorGroup, grainMat, rand, cx, cz, rx, rz, stalks, kernels, ears) {
  const stalkGeo = new THREE.BoxGeometry(0.52, 0.022, 0.038);
  const kernelGeo = new THREE.SphereGeometry(0.038, 7, 6);
  const earGeo = new THREE.CylinderGeometry(0.028, 0.046, 0.28, 7);
  const awnGeo = new THREE.BoxGeometry(0.16, 0.008, 0.01);
  const stalkMat = mat(0xf0d27a, { roughness: 0.72 });
  const darkStalkMat = mat(0xd4ae52, { roughness: 0.8 });
  const kernelMat = mat(0xe8bc55, { roughness: 0.7 });
  const earMat = grainMat;

  const place = () => {
    const a = rand() * Math.PI * 2;
    const d = Math.sqrt(rand());
    return [cx + Math.cos(a) * d * rx, cz + Math.sin(a) * d * rz];
  };

  for (let i = 0; i < stalks; i++) {
    const [x, z] = place();
    const stalk = mesh(stalkGeo, rand() > 0.35 ? stalkMat : darkStalkMat, x, GROUND_Y + 0.012, z, true);
    stalk.rotation.y = rand() * Math.PI;
    stalk.rotation.z = (rand() - 0.5) * 0.18;
    stalk.scale.set(0.7 + rand() * 1.15, 1, 0.85 + rand() * 0.55);
    floorGroup.add(stalk);
  }

  for (let i = 0; i < kernels; i++) {
    const [x, z] = place();
    const kernel = mesh(kernelGeo, kernelMat, x, GROUND_Y + 0.026, z, true);
    kernel.scale.set(1.2 + rand() * 0.55, 0.58 + rand() * 0.22, 0.75 + rand() * 0.3);
    kernel.rotation.y = rand() * Math.PI;
    floorGroup.add(kernel);
  }

  for (let i = 0; i < ears; i++) {
    const [x, z] = place();
    const ear = mesh(earGeo, earMat, x, GROUND_Y + 0.03, z, true);
    ear.rotation.set(Math.PI / 2 + (rand() - 0.5) * 0.25, rand() * Math.PI, (rand() - 0.5) * 0.35);
    ear.scale.setScalar(0.9 + rand() * 0.5);
    floorGroup.add(ear);
    const awn = mesh(awnGeo, stalkMat, x, GROUND_Y + 0.034, z, false);
    awn.rotation.copy(ear.rotation);
    awn.position.x += Math.cos(ear.rotation.y) * 0.16;
    awn.position.z -= Math.sin(ear.rotation.y) * 0.16;
    floorGroup.add(awn);
  }
}

function buildThreshingFloor() {
  // Ancient threshing floor (goren / bei darei) from Bava Metzia 21a-21b.
  const floorGroup = new THREE.Group();
  const rand = createRng(404);

  const floorTex = createFloorTexture();
  const ground = mesh(
    new THREE.CircleGeometry(6.65, 64),
    new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.94, metalness: 0.02 }),
    0,
    0.255,
    0,
    false
  );
  ground.rotation.x = -Math.PI / 2;
  floorGroup.add(ground);

  const grainTex = createGrainTexture();
  const grainMat = new THREE.MeshStandardMaterial({ map: grainTex, roughness: 0.92, metalness: 0.01 });
  const strawMat = mat(0xd8b45a, { roughness: 0.9 });
  const bandMat = mat(0x7c5428, { roughness: 0.92 });
  const ropeMat = mat(0x8e6b3a, { roughness: 0.9 });
  const burlapMat = new THREE.MeshStandardMaterial({ map: createBurlapTexture(), roughness: 0.95, metalness: 0.0 });

  // Low dry-stone border ring with open gaps for the carrier/finder paths and low front rim for the camera.
  const stoneColors = [0xa89474, 0x998465, 0xb5a282, 0x8d795c];
  const stoneGeo = new THREE.DodecahedronGeometry(0.32, 0);
  const stoneCount = 46;
  for (let i = 0; i < stoneCount; i++) {
    const angle = (i / stoneCount) * Math.PI * 2;
    const x = Math.cos(angle) * 6.32;
    const z = Math.sin(angle) * 6.32;

    // Leave entry/exit openings for the carrier and finder.
    const inEastGap = x > 5.0 && z > -2.3 && z < 0.2;
    const inWestGap = x < -4.2 && z > -2.1 && z < 2.2;
    if (inEastGap || inWestGap) continue;

    // Keep the front camera arc low so it never obscures the view.
    const frontArc = x > -1.0 && z > 2.2;
    const heightScale = frontArc ? 0.34 + rand() * 0.14 : 0.68 + rand() * 0.45;
    const stone = mesh(
      stoneGeo,
      mat(stoneColors[i % stoneColors.length], { roughness: 0.95 }),
      x + (rand() - 0.5) * 0.18,
      GROUND_Y + 0.14 * heightScale,
      z + (rand() - 0.5) * 0.18
    );
    stone.scale.set(1.1 + rand() * 0.45, heightScale, 0.72 + rand() * 0.35);
    stone.rotation.set(rand() * 0.2, -angle + (rand() - 0.5) * 0.4, rand() * 0.2);
    floorGroup.add(stone);
  }

  // Swept ring of loose golden straw around the perimeter.
  const stalkGeo = new THREE.BoxGeometry(0.28, 0.012, 0.024);
  for (let i = 0; i < 120; i++) {
    const angle = rand() * Math.PI * 2;
    const r = 3.05 + rand() * 2.85;
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    // Avoid heavy straw directly on the walking lanes.
    if (Math.abs(z + 0.25 * x - 0.45) < 0.5 && r < 4.8) continue;
    const stalk = mesh(stalkGeo, strawMat, x, GROUND_Y + 0.004, z, false);
    stalk.rotation.y = rand() * Math.PI;
    stalk.scale.x = 0.55 + rand() * 1.15;
    floorGroup.add(stalk);
  }

  // Thick wheat bed under the idle Y.B apples, plus extra wheat where the basket spills.
  scatterWheatBed(floorGroup, grainMat, rand, 0.05, -0.05, 3.35, 2.15, 480, 310, 76);
  scatterWheatBed(floorGroup, grainMat, rand, 1.95, 0.72, 1.3, 1.0, 180, 120, 32);

  // Main gathered wheat heap (back-left) and secondary heap (back-right).
  const mainHeap = makeGrainHeap(1.58, 1.18, grainMat, strawMat, rand);
  mainHeap.position.set(-2.35, GROUND_Y, -3.15);
  floorGroup.add(mainHeap);

  const sideHeap = makeGrainHeap(1.08, 0.76, grainMat, strawMat, rand);
  sideHeap.position.set(3.25, GROUND_Y, -3.25);
  floorGroup.add(sideHeap);

  // Winnowing fork (mizreh) leaning against the main grain heap.
  const fork = makeWinnowingFork();
  fork.position.set(-0.92, GROUND_Y, -2.85);
  fork.rotation.set(0.16, -0.32, 0.56);
  floorGroup.add(fork);

  // Tied wheat sheaves stacked along the back edge.
  const sheafSpots = [
    [-4.35, -2.55, 0.95, 0.2, 0.14],
    [-3.95, -3.05, 1.05, 0.65, -0.18],
    [-0.25, -4.55, 1.0, 0.4, 0.12],
    [0.28, -4.38, 0.92, 1.2, -0.15],
    [1.45, -4.55, 0.98, 0.9, 0.1],
    [4.65, -2.65, 0.96, 1.8, -0.12],
    [4.48, -3.28, 1.04, 0.4, 0.16],
  ];
  sheafSpots.forEach(([x, z, s, ry, rz]) => {
    const sheaf = makeWheatSheaf(s, grainMat, bandMat);
    sheaf.position.set(x, GROUND_Y, z);
    sheaf.rotation.set(rz * 0.6, ry, rz);
    floorGroup.add(sheaf);
  });

  // Wooden threshing sledge (morag) resting behind the central action area.
  const sledge = makeThreshingSledge();
  sledge.position.set(0.22, GROUND_Y, -3.35);
  sledge.rotation.y = 0.32;
  floorGroup.add(sledge);

  // Filled burlap grain sacks grouped beside the heaps.
  const sack1 = makeGrainSack(1.0, burlapMat, ropeMat);
  sack1.position.set(1.62, GROUND_Y, -3.82);
  floorGroup.add(sack1);

  const sack2 = makeGrainSack(0.86, burlapMat, ropeMat);
  sack2.position.set(2.18, GROUND_Y, -3.62);
  sack2.rotation.z = -0.18;
  floorGroup.add(sack2);

  const sack3 = makeGrainSack(0.92, burlapMat, ropeMat);
  sack3.position.set(-3.75, GROUND_Y, -2.05);
  sack3.rotation.z = 0.14;
  floorGroup.add(sack3);

  return floorGroup;
}

function buildWorld() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0xc9955a);
  scene.fog = new THREE.Fog(0xc9955a, 18, 34);

  scene.add(new THREE.HemisphereLight(0xffe2b0, 0x6a4a28, 0.95));
  const sun = new THREE.DirectionalLight(0xffd7a0, 1.45);
  sun.position.set(6, 12, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 28;
  sun.shadow.camera.left = -10;
  sun.shadow.camera.right = 10;
  sun.shadow.camera.top = 10;
  sun.shadow.camera.bottom = -10;
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0x9bb7d4, 0.28);
  fill.position.set(-6, 5, -3);
  scene.add(fill);

  const base = mesh(new THREE.CylinderGeometry(7.4, 7.8, 0.55, 64), mat(0x5a3a22, { roughness: 0.7 }), 0, -0.1, 0, false);
  const rim = mesh(new THREE.TorusGeometry(7.35, 0.12, 10, 80), mat(0xb08a45, { metalness: 0.45, roughness: 0.4 }), 0, 0.18, 0, false);
  rim.rotation.x = Math.PI / 2;
  const earth = mesh(new THREE.CylinderGeometry(7.15, 7.15, 0.18, 64), mat(0x8a6a3c, { roughness: 0.95 }), 0, 0.16, 0, false);
  scene.add(base, rim, earth, buildThreshingFloor());

  actors.idleGroup = scatterIdleApples();
  scene.add(actors.idleGroup);

  actors.carrier = makePerson({ robe: 0x6d4a2c, sash: 0xc9a15a });
  actors.finder = makePerson({ robe: 0x3d4c6b, sash: 0xb85a3a, beard: false, tall: 0.98 });
  actors.basket = makeBasket();
  actors.carrier.visible = false;
  actors.finder.visible = false;
  actors.basket.visible = false;
  scene.add(actors.carrier, actors.finder, actors.basket);
  makeStoryApples();
}

function setIdleApples(visible, scale = 1) {
  actors.idleGroup.visible = visible;
  idleApples.forEach((apple) => {
    apple.scale.setScalar((apple.userData.baseScale ?? 1) * scale);
  });
}

function resetArms(person) {
  person.userData.holding = false;
  person.userData.armL.rotation.set(0, 0, 0.22);
  person.userData.armR.rotation.set(0, 0, -0.22);
}

function updatePauseButton() {
  pauseBtn.disabled = !playing;
  pauseBtn.classList.toggle("active", paused && playing);
  pauseBtn.setAttribute("aria-pressed", String(paused && playing));
  pauseBtn.textContent = paused && playing ? "Resume" : "Pause";
  if (playing) playBtn.textContent = paused ? "Paused" : "Playing";
}

function resetStory() {
  playing = false;
  paused = false;
  storyTime = 0;
  captionShown = false;
  caption.hidden = true;
  thought.hidden = true;
  playBtn.disabled = false;
  playBtn.textContent = "Play";
  updatePauseButton();
  setIdleApples(true, 1);
  actors.carrier.visible = false;
  actors.finder.visible = false;
  actors.basket.visible = false;
  actors.basket.rotation.set(0, 0, 0);
  actors.finder.scale.setScalar(1);
  resetArms(actors.carrier);
  resetArms(actors.finder);
  storyApples.forEach((apple) => {
    apple.visible = false;
    apple.scale.setScalar(apple.userData.baseScale ?? 1);
  });
  if (camera && controls) goToTopCamera(false);
}

function toggleRepeat() {
  repeating = !repeating;
  repeatBtn.classList.toggle("active", repeating);
  repeatBtn.setAttribute("aria-pressed", String(repeating));
  repeatBtn.textContent = repeating ? "↻ Repeat On" : "↻ Repeat";
}

function togglePause() {
  if (!playing) return;
  paused = !paused;
  updatePauseButton();
}

function startStory() {
  if (playing) return;
  playing = true;
  paused = false;
  storyTime = 0;
  captionShown = false;
  caption.hidden = true;
  thought.hidden = true;
  playBtn.disabled = true;
  updatePauseButton();
  goToNormalCamera(false);
}

function showCaption() {
  captionShown = true;
  caption.hidden = false;
}

function hideCaption() {
  captionShown = false;
  caption.hidden = true;
  thought.hidden = true;
}

function updateThoughtBubble() {
  if (caption.hidden || !actors.finder || !actors.finder.visible) {
    thought.hidden = true;
    return;
  }

  const tall = actors.finder.userData.tall ?? 1;
  tmpThought.set(0.18 * tall, 1.62 * tall, 0.02 * tall);
  actors.finder.localToWorld(tmpThought);
  tmpThought.project(camera);

  if (tmpThought.z > 1) {
    thought.hidden = true;
    return;
  }

  const x = (tmpThought.x * 0.5 + 0.5) * window.innerWidth;
  const y = (-tmpThought.y * 0.5 + 0.5) * window.innerHeight;
  thought.hidden = false;
  thought.style.left = `${x}px`;
  thought.style.top = `${y}px`;

  const rect = thought.getBoundingClientRect();
  let dx = 0;
  let dy = 0;
  if (rect.left < 12) dx = 12 - rect.left;
  if (rect.right > window.innerWidth - 12) dx = window.innerWidth - 12 - rect.right;
  if (rect.top < 12) dy = 12 - rect.top;
  if (dx || dy) {
    thought.style.left = `${x + dx}px`;
    thought.style.top = `${y + dy}px`;
  }
}

function placeApplesInBasket() {
  const basketPos = actors.basket.position;
  storyApples.forEach((apple) => {
    apple.visible = true;
    apple.position.copy(basketPos).add(apple.userData.slot);
    apple.rotation.set(0, apple.userData.slot.x * 4, 0);
  });
}

function placeSpilledApples() {
  storyApples.forEach((apple) => {
    apple.visible = true;
    apple.position.copy(apple.userData.spill);
    apple.rotation.set(0, apple.userData.spill.x, 0);
  });
}

function placeTippedBasket() {
  actors.basket.visible = true;
  actors.basket.position.copy(BASKET_TIP.pos);
  actors.basket.rotation.copy(BASKET_TIP.rot);
}

function holdBasket(person) {
  person.userData.holding = true;
  person.userData.armR.rotation.x = -0.9;
  person.userData.armR.rotation.z = -0.55;
  holdPoint(person, actors.basket.position);
  actors.basket.visible = true;
  actors.basket.rotation.set(0.08, person.rotation.y, 0.12);
  placeApplesInBasket();
}

function lookAtApples(person) {
  faceAlong(person, APPLE_LOOK.x - person.position.x, APPLE_LOOK.z - person.position.z);
}

function applyStory(s, t) {
  const carrier = actors.carrier;
  const finder = actors.finder;
  const basket = actors.basket;

  carrier.visible = false;
  finder.visible = false;
  basket.visible = false;
  finder.scale.setScalar(1);
  resetArms(carrier);
  resetArms(finder);
  storyApples.forEach((apple) => {
    apple.visible = false;
  });

  if (s < 0.7) {
    const k = 1 - s / 0.7;
    setIdleApples(true, Math.max(0.001, k));
    hideCaption();
    return;
  }

  setIdleApples(false, 1);

  let carrierMoving = false;
  let finderMoving = false;
  let carrierHolding = false;
  let finderHolding = false;
  let finderPacking = false;

  if (s < 4.3) {
    carrier.visible = true;
    carrierMoving = followPath(carrier, CARRIER_IN, (s - 0.7) / 3.2);
    holdBasket(carrier);
    carrierHolding = true;
    hideCaption();
  } else if (s < 5.5) {
    const u = (s - 4.3) / 1.2;
    carrier.visible = true;
    carrierMoving = followPath(carrier, CARRIER_SLIP, u);
    if (u < 0.28) {
      holdBasket(carrier);
      basket.position.y -= u * 0.85;
      basket.rotation.z = 0.12 + u * 1.5;
      carrierHolding = true;
    } else {
      placeTippedBasket();
      const spillU = Math.min(1, (u - 0.28) / 0.72);
      storyApples.forEach((apple, i) => {
        apple.visible = true;
        tmpA.copy(BASKET_TIP.pos);
        tmpA.y += 0.18;
        apple.position.lerpVectors(tmpA, apple.userData.spill, spillU);
        apple.position.y = GROUND_Y + Math.sin(spillU * Math.PI) * (0.5 + (i % 3) * 0.08);
        if (spillU >= 1) apple.position.copy(apple.userData.spill);
      });
    }
    hideCaption();
  } else if (s < 8.2) {
    carrier.visible = s < 8.0;
    if (carrier.visible) {
      carrierMoving = followPath(carrier, CARRIER_OUT, (s - 5.5) / 2.5);
    }
    placeTippedBasket();
    placeSpilledApples();
    hideCaption();
  } else if (s < 11.0) {
    finder.visible = true;
    finderMoving = followPath(finder, FINDER_IN, (s - 8.2) / 2.8);
    placeTippedBasket();
    placeSpilledApples();
    hideCaption();
  } else if (s < 12.2) {
    finder.visible = true;
    finder.position.copy(FINDER_IN[FINDER_IN.length - 1]);
    lookAtApples(finder);
    placeTippedBasket();
    placeSpilledApples();
    showCaption();
  } else if (s < 16.0) {
    const packU = (s - 12.2) / 3.8;
    const rightU = Math.min(1, packU * 2.2);
    finder.visible = true;
    finder.position.copy(FINDER_IN[FINDER_IN.length - 1]);
    lookAtApples(finder);
    finderPacking = true;
    basket.visible = true;
    basket.position.set(
      BASKET_TIP.pos.x,
      THREE.MathUtils.lerp(BASKET_TIP.pos.y, GROUND_Y, rightU),
      BASKET_TIP.pos.z
    );
    basket.rotation.set(
      BASKET_TIP.rot.x * (1 - rightU),
      BASKET_TIP.rot.y * (1 - rightU),
      BASKET_TIP.rot.z * (1 - rightU)
    );
    storyApples.forEach((apple, i) => {
      const local = Math.min(1, Math.max(0, (packU - i * 0.07) / 0.3));
      const end = tmpB.copy(basket.position).add(apple.userData.slot);
      apple.visible = true;
      apple.position.lerpVectors(apple.userData.spill, end, local);
      apple.position.y += Math.sin(local * Math.PI) * 0.38;
      if (local >= 1) apple.position.copy(end);
    });
    showCaption();
  } else if (s < 17.0) {
    finder.visible = true;
    finderMoving = followPath(finder, FINDER_TO_BASKET, (s - 16.0) / 1.0);
    basket.visible = true;
    basket.position.copy(BASKET_TIP.pos);
    basket.position.y = GROUND_Y;
    basket.rotation.set(0, 0, 0);
    placeApplesInBasket();
    if (s >= 16.75) {
      finder.position.copy(FINDER_TO_BASKET[FINDER_TO_BASKET.length - 1]);
      holdBasket(finder);
      finderHolding = true;
      finderMoving = false;
    }
    showCaption();
  } else if (s < 20.2) {
    finder.visible = true;
    finderMoving = followPath(finder, FINDER_OUT, (s - 17.0) / 3.2);
    holdBasket(finder);
    finderHolding = true;
    showCaption();
  } else {
    if (repeating) {
      storyTime = 0;
      captionShown = false;
      caption.hidden = true;
      thought.hidden = true;
      setIdleApples(true, 1);
      return;
    }
    resetStory();
    return;
  }

  if (carrier.visible) walkBob(carrier, t, carrierMoving);
  if (finder.visible) {
    walkBob(finder, t, finderMoving);
    if (finderPacking) {
      finder.position.y = GROUND_Y - 0.08;
      finder.userData.armR.rotation.x = -0.55 - Math.sin(s * 6) * 0.28;
      finder.userData.armL.rotation.x = -0.35 + Math.sin(s * 6) * 0.18;
    }
  }
  if (carrierHolding) {
    carrier.userData.holding = true;
    carrier.userData.armR.rotation.x = -0.9;
    carrier.userData.armR.rotation.z = -0.55;
  }
  if (finderHolding) {
    finder.userData.holding = true;
    finder.userData.armR.rotation.x = -0.9;
    finder.userData.armR.rotation.z = -0.55;
  }
}

function updateStory(dt, t) {
  if (!playing) {
    idleApples.forEach((apple, i) => {
      apple.rotation.y += apple.userData.spin * 0.01;
      apple.position.y = GROUND_Y + Math.sin(t * 1.3 + i) * 0.008;
    });
    return;
  }

  if (!paused) storyTime += dt;
  applyStory(storyTime, paused ? storyTime : t);
}

function tick() {
  const dt = Math.min(0.05, clock.getDelta());
  const t = clock.elapsedTime;
  updateStory(dt, t);
  if (camTween) updateCamTween(dt);
  else controls.update();
  updateThoughtBubble();
  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}

function startCameraDistance() {
  const aspect = window.innerWidth / Math.max(1, window.innerHeight);
  const vFov = THREE.MathUtils.degToRad(camera.fov);
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
  const distForWidth = 3.7 / Math.tan(hFov / 2);
  const distForHeight = 2.6 / Math.tan(vFov / 2);
  return Math.min(controls.maxDistance - 0.4, Math.max(11.2, distForWidth, distForHeight) + 1.1);
}

function startCameraPosition() {
  // Start from above. A tiny Z offset keeps OrbitControls stable at the pole.
  return new THREE.Vector3(0.0, startCameraDistance(), 0.42);
}

function placeStartCamera() {
  camTween = null;
  camera.position.copy(startCameraPosition());
  controls.target.copy(TOP_CAM_TARGET);
  controls.update();
}

function startCamTween(toPos, toTarget, duration = 1.2) {
  camTween = {
    t: 0,
    duration,
    fromPos: camera.position.clone(),
    fromTarget: controls.target.clone(),
    toPos: toPos.clone(),
    toTarget: toTarget.clone(),
  };
}

function updateCamTween(dt) {
  if (!camTween) return;
  camTween.t += dt;
  const u = Math.min(1, camTween.t / camTween.duration);
  const k = u * u * (3 - 2 * u);
  camera.position.lerpVectors(camTween.fromPos, camTween.toPos, k);
  controls.target.lerpVectors(camTween.fromTarget, camTween.toTarget, k);
  camera.lookAt(controls.target);
  if (u >= 1) {
    camTween = null;
    controls.update();
  }
}

function goToNormalCamera(immediate) {
  if (immediate) {
    camTween = null;
    camera.position.copy(NORMAL_CAM_POS);
    controls.target.copy(NORMAL_CAM_TARGET);
    controls.update();
    return;
  }
  startCamTween(NORMAL_CAM_POS, NORMAL_CAM_TARGET);
}

function goToTopCamera(immediate) {
  if (immediate) {
    placeStartCamera();
    return;
  }
  startCamTween(startCameraPosition(), TOP_CAM_TARGET);
}

function init() {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;

  camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 60);
  buildWorld();

  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.48;
  controls.minDistance = 2.4;
  controls.maxDistance = 22;
  controls.target.set(0.0, 0.35, 0.0);
  placeStartCamera();

  playBtn.addEventListener("click", startStory);
  pauseBtn.addEventListener("click", togglePause);
  repeatBtn.addEventListener("click", toggleRepeat);
  resetStory();

  const params = new URLSearchParams(location.search);
  const urlPaused = params.get("pause") === "1";
  if (params.get("autoplay") === "1") startStory();
  const startT = Number(params.get("t"));
  if (Number.isFinite(startT) && startT > 0) {
    if (!playing) startStory();
    storyTime = startT;
    updateStory(0, startT);
  }
  if (urlPaused) paused = true;
  if (playing && (urlPaused || (Number.isFinite(startT) && startT > 0))) {
    goToNormalCamera(true);
  }
  updatePauseButton();

  window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  window.__dierama = {
    state() {
      return {
        playing,
        repeating,
        paused,
        storyTime,
        captionHidden: caption.hidden,
        thoughtHidden: thought.hidden,
        cameraPos: camera.position.toArray().map((n) => Number(n.toFixed(3))),
        cameraTarget: controls.target.toArray().map((n) => Number(n.toFixed(3))),
        cameraTweening: Boolean(camTween),
        thoughtText: thought.querySelector("p")?.textContent ?? "",
        playLabel: playBtn.textContent,
        idleVisible: actors.idleGroup.visible,
        carrierVisible: actors.carrier.visible,
        finderVisible: actors.finder.visible,
        basketVisible: actors.basket.visible,
        basketPos: actors.basket.position.toArray(),
        applesVisible: storyApples.filter((apple) => apple.visible).length,
        appleY: storyApples.map((apple) => Number(apple.position.y.toFixed(3))),
      };
    },
  };

  tick();
}

try {
  init();
} catch (err) {
  showError(err);
}
