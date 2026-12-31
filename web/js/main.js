import * as THREE from "three";
import { OrbitControls } from "../vendor/OrbitControls.js";

const canvas = document.getElementById("stage");
const errorBox = document.getElementById("error");
const caption = document.getElementById("caption");
const thought = document.getElementById("thought");
const playBtn = document.getElementById("playBtn");
const pauseBtn = document.getElementById("pauseBtn");
const repeatBtn = document.getElementById("repeatBtn");
const tirutzBtn = document.getElementById("tirutzBtn");

const GROUND_Y = 0.26;
const PLATFORM2_X = 24;
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const WAGON_GRAIN_SLOTS = [
  [-0.24, 0.78, -0.05], [0.24, 0.78, -0.05],
  [-0.22, 0.78, 0.32], [0.22, 0.78, 0.32],
  [-0.2, 0.78, 0.66], [0.2, 0.78, 0.66],
  [0.0, 0.92, 0.16], [0.0, 0.92, 0.48],
];
const APPLE_COLORS = [0xa51d16, 0x8e1612, 0xb42318, 0x6f9a32, 0x8fb83a, 0xc4b24a, 0xa51d16, 0x5e8a28];

const clock = new THREE.Clock();
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpHold = new THREE.Vector3();
const tmpThought = new THREE.Vector3();

let renderer, scene, camera, controls, sunLight;
let playing = false;
let repeating = false;
let paused = false;
let storyTime = 0;
let captionShown = false;
let thoughtWanted = false;
let camTween = null;
let activePlatform = 1;
let platform2Revealed = false;
let lastWagonX = 0;
let lastWagonZ = 0;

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

let sharedGrainTex = null;
function createGrainTexture() {
  if (sharedGrainTex) return sharedGrainTex;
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
  sharedGrainTex = tex;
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
  const kernelGeo = getGrainKernelGeometry();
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
    const kernel = mesh(kernelGeo, kernelMat, x, GROUND_Y + 0.02, z, true);
    kernel.scale.setScalar(0.85 + rand() * 0.4);
    kernel.rotation.set((rand() - 0.5) * 0.4, rand() * Math.PI, (rand() - 0.5) * 0.35);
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

function buildThreshingFloor(options = {}) {
  // Ancient threshing floor (goren / bei darei) from Bava Metzia 21a-21b.
  const floorGroup = new THREE.Group();
  const rand = createRng(options.seed ?? 404);
  const wheatCenter = Boolean(options.wheatCenter);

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
  if (wheatCenter) {
    scatterWheatBed(floorGroup, grainMat, rand, 0.05, -0.05, 2.4, 1.7, 90, 40, 12);
  } else {
    scatterWheatBed(floorGroup, grainMat, rand, 0.05, -0.05, 3.35, 2.15, 480, 310, 76);
    scatterWheatBed(floorGroup, grainMat, rand, 1.95, 0.72, 1.3, 1.0, 180, 120, 32);
  }

  // Main gathered wheat heap (back-left) and secondary heap (back-right).
  const mainHeap = makeGrainHeap(1.58, 1.18, grainMat, strawMat, rand);
  mainHeap.position.set(-2.35, GROUND_Y, -3.15);
  floorGroup.add(mainHeap);

  const sideHeap = makeGrainHeap(1.08, 0.76, grainMat, strawMat, rand);
  sideHeap.position.set(3.25, GROUND_Y, -3.25);
  floorGroup.add(sideHeap);

  // Winnowing fork (mizreh) leaning against the main grain heap on platform 1 only;
  // platform 2 leans the threshing stick here instead.
  if (!wheatCenter) {
    const fork = makeWinnowingFork();
    fork.position.set(-0.92, GROUND_Y, -2.85);
    fork.rotation.set(0.16, -0.32, 0.56);
    floorGroup.add(fork);
  }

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

function makePlatformPedestal() {
  const g = new THREE.Group();
  const base = mesh(new THREE.CylinderGeometry(7.4, 7.8, 0.55, 64), mat(0x5a3a22, { roughness: 0.7 }), 0, -0.1, 0, false);
  const rim = mesh(new THREE.TorusGeometry(7.35, 0.12, 10, 80), mat(0xb08a45, { metalness: 0.45, roughness: 0.4 }), 0, 0.18, 0, false);
  rim.rotation.x = Math.PI / 2;
  const earth = mesh(new THREE.CylinderGeometry(7.15, 7.15, 0.18, 64), mat(0x8a6a3c, { roughness: 0.95 }), 0, 0.16, 0, false);
  g.add(base, rim, earth);
  return g;
}

function makeHorse(coat = 0x6a4324) {
  const g = new THREE.Group();
  const coatMat = mat(coat, { roughness: 0.86 });
  const dark = mat(0x2a1a10, { roughness: 0.92 });
  const hoof = mat(0x3a2a1c, { roughness: 0.8 });

  const body = mesh(new THREE.SphereGeometry(0.28, 12, 10), coatMat, 0, 0.78, 0.02);
  body.scale.set(0.95, 0.82, 1.55);
  const chest = mesh(new THREE.SphereGeometry(0.22, 10, 8), coatMat, 0, 0.8, -0.38);
  chest.scale.set(0.9, 0.95, 0.9);
  const neck = mesh(new THREE.CylinderGeometry(0.09, 0.13, 0.42, 8), coatMat, 0, 1.08, -0.52);
  neck.rotation.x = 0.55;
  const head = mesh(new THREE.SphereGeometry(0.13, 10, 8), coatMat, 0, 1.28, -0.74);
  head.scale.set(0.78, 0.72, 1.25);
  const muzzle = mesh(new THREE.SphereGeometry(0.07, 8, 6), mat(0x5a3820, { roughness: 0.8 }), 0, 1.2, -0.9);
  const earL = mesh(new THREE.ConeGeometry(0.035, 0.12, 6), coatMat, 0.06, 1.42, -0.7);
  const earR = earL.clone();
  earR.position.x = -0.06;
  const mane = mesh(new THREE.BoxGeometry(0.05, 0.28, 0.14), dark, 0, 1.12, -0.5);
  mane.rotation.x = 0.55;
  const tail = mesh(new THREE.CylinderGeometry(0.032, 0.014, 0.46, 6), dark, 0, 0.62, 0.48);
  tail.rotation.x = -0.32;
  g.add(body, chest, neck, head, muzzle, earL, earR, mane, tail);

  const legs = [];
  [[0.12, -0.28], [-0.12, -0.28], [0.12, 0.28], [-0.12, 0.28]].forEach(([x, z]) => {
    const leg = mesh(new THREE.CylinderGeometry(0.045, 0.04, 0.62, 7), coatMat, x, 0.34, z);
    const hoofMesh = mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.07, 7), hoof, x, 0.04, z, false);
    g.add(leg, hoofMesh);
    legs.push(leg);
  });
  g.userData.legs = legs;
  return g;
}

function makeWagon() {
  const g = new THREE.Group();
  const wood = mat(0x7a4e28, { roughness: 0.86 });
  const dark = mat(0x4e3218, { roughness: 0.9 });
  const iron = mat(0x3d3832, { metalness: 0.45, roughness: 0.5 });

  const bed = mesh(new THREE.BoxGeometry(1.15, 0.1, 1.7), wood, 0, 0.62, 0.12);
  const sideL = mesh(new THREE.BoxGeometry(0.08, 0.38, 1.7), wood, 0.54, 0.84, 0.12);
  const sideR = mesh(new THREE.BoxGeometry(0.08, 0.38, 1.7), wood, -0.54, 0.84, 0.12);
  const back = mesh(new THREE.BoxGeometry(1.15, 0.38, 0.08), wood, 0, 0.84, 0.93);
  const front = mesh(new THREE.BoxGeometry(1.15, 0.28, 0.08), wood, 0, 0.8, -0.7);
  const seat = mesh(new THREE.BoxGeometry(0.7, 0.08, 0.32), dark, 0, 0.98, -0.42);
  g.add(bed, sideL, sideR, back, front, seat);

  const wheels = [];
  const spokeMat = mat(0x3a2412, { roughness: 0.9 });
  [[0.62, 0.62], [-0.62, 0.62], [0.62, -0.38], [-0.62, -0.38]].forEach(([x, z]) => {
    const wheel = new THREE.Group();
    wheel.position.set(x, 0.34, z);
    const rim = mesh(new THREE.TorusGeometry(0.28, 0.045, 8, 16), dark, 0, 0, 0);
    rim.rotation.y = Math.PI / 2;
    const spokeA = mesh(new THREE.BoxGeometry(0.03, 0.5, 0.04), spokeMat, 0, 0, 0, false);
    const spokeB = mesh(new THREE.BoxGeometry(0.03, 0.04, 0.5), spokeMat, 0, 0, 0, false);
    const hub = mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.1, 8), iron, 0, 0, 0, false);
    hub.rotation.z = Math.PI / 2;
    wheel.add(rim, spokeA, spokeB, hub);
    g.add(wheel);
    wheels.push(wheel);
  });

  const pole = mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.15, 7), dark, 0, 0.58, -1.15);
  pole.rotation.x = Math.PI / 2;
  g.add(pole);

  const horseL = makeHorse(0x8a5630);
  const horseR = makeHorse(0x4a2f1d);
  horseL.position.set(0.34, 0, -1.72);
  horseR.position.set(-0.34, 0, -1.72);
  g.add(horseL, horseR);

  g.userData.wheels = wheels;
  g.userData.horses = [horseL, horseR];
  g.userData.grainLoad = new THREE.Group();
  g.add(g.userData.grainLoad);
  return g;
}

function getGrainKernelGeometry() {
  if (!sharedGrainKernelGeo) {
    sharedGrainKernelGeo = new THREE.SphereGeometry(0.022, 7, 5);
    // Wheat berry: longer than it is wide, plump rather than a flat cracker.
    sharedGrainKernelGeo.scale(1.7, 0.95, 0.8);
  }
  return sharedGrainKernelGeo;
}

function makeThreshingStick() {
  const g = new THREE.Group();
  const wood = mat(0x6d4524, { roughness: 0.84 });
  const grip = mat(0x4a2e16, { roughness: 0.8 });
  const shaft = mesh(new THREE.CylinderGeometry(0.026, 0.03, 1.28, 8), wood, 0, 0.64, 0);
  const head = mesh(new THREE.CylinderGeometry(0.046, 0.03, 0.38, 8), wood, 0, 1.42, 0);
  const band = mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.06, 8), grip, 0, 0.18, 0, false);
  g.add(shaft, head, band);
  return g;
}

function makeStandingWheat() {
  const group = new THREE.Group();
  const rand = createRng(818);
  const stemMat = mat(0xe2c15a, { roughness: 0.7 });
  const earMat = mat(0xd4a63a, { roughness: 0.68 });
  const stalks = [];
  for (let i = 0; i < 42; i++) {
    const a = rand() * Math.PI * 2;
    const d = Math.sqrt(rand()) * 1.55;
    const stalk = new THREE.Group();
    const h = 0.72 + rand() * 0.38;
    const stem = mesh(new THREE.CylinderGeometry(0.018, 0.028, h, 6), stemMat, 0, h * 0.5, 0);
    const ear = mesh(new THREE.CylinderGeometry(0.035, 0.05, 0.22, 6), earMat, 0, h + 0.08, 0);
    const awn = mesh(new THREE.BoxGeometry(0.12, 0.01, 0.012), stemMat, 0.05, h + 0.18, 0, false);
    stalk.add(stem, ear, awn);
    stalk.position.set(Math.cos(a) * d, GROUND_Y, Math.sin(a) * d);
    stalk.rotation.y = rand() * Math.PI;
    stalk.rotation.z = (rand() - 0.5) * 0.12;
    stalk.userData.phase = rand() * Math.PI * 2;
    stalk.userData.baseH = h;
    stalk.userData.baseRotZ = stalk.rotation.z;
    group.add(stalk);
    stalks.push(stalk);
  }
  group.userData.stalks = stalks;
  return group;
}

let sharedGrainKernelGeo = null;
function makeGrainClump(color = 0xe0b24a, seed = 1) {
  const g = new THREE.Group();
  const rand = createRng(907 + seed * 131);
  const geo = getGrainKernelGeometry();
  const kernelMats = [
    mat(color, { roughness: 0.72 }),
    mat(0xf0d27a, { roughness: 0.68 }),
    mat(0xc9963a, { roughness: 0.76 }),
    mat(0xe4bc58, { roughness: 0.7 }),
  ];
  const creaseMat = mat(0x8a5a22, { roughness: 0.8 });
  for (let i = 0; i < 46; i++) {
    const a = rand() * Math.PI * 2;
    const t = Math.sqrt(rand());
    const r = t * 0.27;
    const y = 0.014 + (1 - t) * 0.11 + rand() * 0.012;
    const kernel = new THREE.Group();
    const berry = mesh(geo, kernelMats[i % kernelMats.length], 0, 0, 0, false);
    const crease = mesh(new THREE.BoxGeometry(0.034, 0.006, 0.007), creaseMat, 0, 0.012, 0, false);
    kernel.add(berry, crease);
    kernel.position.set(Math.cos(a) * r, y, Math.sin(a) * r * 0.92);
    kernel.rotation.set((rand() - 0.5) * 0.7, rand() * Math.PI, (rand() - 0.5) * 0.55);
    kernel.scale.setScalar(0.9 + rand() * 0.35);
    g.add(kernel);
  }
  return g;
}

function makePocketBag() {
  const g = new THREE.Group();
  const cloth = mat(0x8a6234, { roughness: 0.9 });
  const body = mesh(new THREE.SphereGeometry(0.16, 10, 8), cloth, 0, 0.12, 0);
  body.scale.set(0.9, 1.15, 0.75);
  const mouth = mesh(new THREE.CylinderGeometry(0.08, 0.11, 0.08, 8), cloth, 0, 0.28, 0, false);
  g.add(body, mouth);
  g.scale.setScalar(0.85);
  return g;
}

function p2(x, y, z) {
  return new THREE.Vector3(PLATFORM2_X + x, y, z);
}

function buildTirutzPlatform() {
  const platform = new THREE.Group();
  platform.position.x = PLATFORM2_X;
  platform.add(makePlatformPedestal(), buildThreshingFloor({ seed: 505, wheatCenter: true }));

  actors.standingWheat = makeStandingWheat();
  platform.add(actors.standingWheat);

  scene.add(platform);
  actors.platform2 = platform;

  actors.threshStick = makeThreshingStick();
  actors.threshStick.visible = false;

  actors.takenGrain = [];
  actors.leftGrain = [];
  const takenSpots = [[-0.55, 0.35], [-0.15, 0.55], [0.28, 0.32], [0.62, 0.08], [-0.42, -0.12], [0.05, -0.28], [0.48, -0.38], [-0.08, 0.12]];
  const leftSpots = [[-0.72, -0.42], [-0.22, -0.55], [0.22, -0.62], [0.7, -0.18], [-0.58, 0.62], [0.38, 0.68], [0.78, 0.42], [-0.35, 0.02]];
  takenSpots.forEach(([x, z], i) => {
    const clump = makeGrainClump(i % 2 ? 0xe0b858 : 0xf0ca6e, i + 1);
    clump.position.copy(p2(x, GROUND_Y, z));
    clump.visible = false;
    clump.userData.home = clump.position.clone();
    scene.add(clump);
    actors.takenGrain.push(clump);
  });
  leftSpots.forEach(([x, z], i) => {
    const clump = makeGrainClump(i % 2 ? 0xd9ad4a : 0xebbf5d, i + 20);
    clump.position.copy(p2(x, GROUND_Y, z));
    clump.visible = false;
    clump.userData.home = clump.position.clone();
    scene.add(clump);
    actors.leftGrain.push(clump);
  });

  actors.wagon = makeWagon();
  actors.wagonGrain = WAGON_GRAIN_SLOTS.map(([x, y, z], i) => {
    const loadClump = makeGrainClump(i % 2 ? 0xe0b858 : 0xf0ca6e, i + 40);
    loadClump.position.set(x, y - 0.06, z);
    loadClump.scale.set(1.15, 1.35, 1.15);
    loadClump.visible = false;
    actors.wagon.userData.grainLoad.add(loadClump);
    return loadClump;
  });
  actors.driver = makePerson({ robe: 0x5a3d28, sash: 0xc4a15a, tall: 1.0 });
  actors.grainFinder = makePerson({ robe: 0x3f4a38, sash: 0xb85a3a, beard: false, tall: 0.97 });
  actors.pocketBag = makePocketBag();
  actors.wagon.visible = false;
  actors.driver.visible = false;
  actors.grainFinder.visible = false;
  actors.pocketBag.visible = false;
  scene.add(actors.wagon, actors.driver, actors.grainFinder, actors.pocketBag, actors.threshStick);

  platform.visible = false;
}

function buildWorld() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0xc9955a);
  scene.fog = new THREE.Fog(0xc9955a, 36, 68);

  scene.add(new THREE.HemisphereLight(0xffe2b0, 0x6a4a28, 0.95));
  sunLight = new THREE.DirectionalLight(0xffd7a0, 1.45);
  sunLight.position.set(6, 12, 5);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 36;
  sunLight.shadow.camera.left = -10;
  sunLight.shadow.camera.right = 10;
  sunLight.shadow.camera.top = 10;
  sunLight.shadow.camera.bottom = -10;
  scene.add(sunLight);
  scene.add(sunLight.target);
  const fill = new THREE.DirectionalLight(0x9bb7d4, 0.28);
  fill.position.set(-6, 5, -3);
  scene.add(fill);

  scene.add(makePlatformPedestal(), buildThreshingFloor());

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
  buildTirutzPlatform();
  aimSunAtActivePlatform();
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

function resetTirutzActors() {
  if (!actors.wagon) return;
  actors.wagon.visible = false;
  actors.driver.visible = false;
  actors.grainFinder.visible = false;
  actors.pocketBag.visible = false;
  actors.driver.scale.setScalar(1);
  actors.grainFinder.scale.setScalar(1);
  resetArms(actors.driver);
  resetArms(actors.grainFinder);
  if (actors.standingWheat) {
    actors.standingWheat.visible = true;
    actors.standingWheat.userData.stalks.forEach((stalk) => {
      stalk.scale.set(1, 1, 1);
      stalk.rotation.x = 0;
      stalk.rotation.z = stalk.userData.baseRotZ ?? 0;
    });
  }
  if (actors.threshStick) {
    actors.threshStick.visible = false;
  }
  [...(actors.takenGrain || []), ...(actors.leftGrain || [])].forEach((clump) => {
    clump.visible = false;
    clump.position.copy(clump.userData.home);
    clump.scale.setScalar(1);
  });
  (actors.wagonGrain || []).forEach((clump) => {
    clump.visible = false;
  });
  lastWagonX = WAGON_IN[0].x;
  lastWagonZ = WAGON_IN[0].z;
}

function resetStory(opts = {}) {
  playing = false;
  paused = false;
  storyTime = 0;
  captionShown = false;
  thoughtWanted = false;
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
  resetTirutzActors();
  if (!opts.keepCamera && camera && controls) goToTopCamera(false);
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
  const thinker = activePlatform === 2 ? actors.grainFinder : actors.finder;
  const showThought = activePlatform === 2 ? thoughtWanted : !caption.hidden;
  if (!showThought || !thinker || !thinker.visible) {
    thought.hidden = true;
    return;
  }

  const tall = thinker.userData.tall ?? 1;
  tmpThought.set(0.18 * tall, 1.62 * tall, 0.02 * tall);
  thinker.localToWorld(tmpThought);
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

const WAGON_IN = [
  p2(-8.7, GROUND_Y, 1.35),
  p2(-4.4, GROUND_Y, 2.2),
  p2(-0.2, GROUND_Y, 2.2),
  p2(1.9, GROUND_Y, 0.0),
  p2(3.15, GROUND_Y, -0.1),
];
const WAGON_OUT = [
  p2(3.15, GROUND_Y, -0.1),
  p2(7.0, GROUND_Y, -0.42),
  p2(11.4, GROUND_Y, -0.82),
];
const DRIVER_DISMOUNT = [
  p2(3.15, GROUND_Y, -0.1),
  p2(2.35, GROUND_Y, 0.72),
];
const DRIVER_TO_WHEAT = [
  p2(2.35, GROUND_Y, 0.72),
  p2(1.7, GROUND_Y, 0.42),
  p2(1.15, GROUND_Y, 0.62),
];
const DRIVER_TO_WAGON = [
  p2(1.15, GROUND_Y, 0.62),
  p2(1.85, GROUND_Y, 0.28),
  p2(2.35, GROUND_Y, 0.72),
];
const GRAIN_FINDER_IN = [
  p2(-6.5, GROUND_Y, -1.25),
  p2(-2.4, GROUND_Y, -0.55),
  p2(1.25, GROUND_Y, 0.18),
];
const GRAIN_FINDER_OUT = [
  p2(1.25, GROUND_Y, 0.18),
  p2(-2.2, GROUND_Y, -0.45),
  p2(-6.8, GROUND_Y, -1.15),
];
const WHEAT_LOOK = p2(0.05, GROUND_Y, 0.0);

function placeRider(person, wagon, localX, localY, localZ) {
  tmpHold.set(localX, localY, localZ);
  tmpHold.applyAxisAngle(Y_AXIS, wagon.rotation.y);
  person.position.copy(wagon.position).add(tmpHold);
  person.rotation.y = wagon.rotation.y;
}

function holdThreshStick(person, swing = 0) {
  person.userData.holding = true;
  person.userData.armR.rotation.x = -0.85 + swing;
  person.userData.armR.rotation.z = -0.35;
  tmpHold.set(-0.4 * person.userData.tall, 0.92 * person.userData.tall, -0.18);
  tmpHold.applyAxisAngle(Y_AXIS, person.rotation.y);
  actors.threshStick.visible = true;
  actors.threshStick.position.copy(person.position).add(tmpHold);
  actors.threshStick.rotation.set(0.55 + swing, person.rotation.y, -0.85);
}

function holdPocketBag(person) {
  tmpHold.set(-0.36 * person.userData.tall, 0.52 * person.userData.tall, 0.1);
  tmpHold.applyAxisAngle(Y_AXIS, person.rotation.y);
  actors.pocketBag.visible = true;
  actors.pocketBag.position.copy(person.position).add(tmpHold);
  actors.pocketBag.rotation.y = person.rotation.y;
}

function animateWagon(moving, t) {
  const wagon = actors.wagon;
  const dist = Math.hypot(wagon.position.x - lastWagonX, wagon.position.z - lastWagonZ);
  wagon.userData.wheels.forEach((wheel) => {
    wheel.rotation.x -= dist * 3.4;
  });
  lastWagonX = wagon.position.x;
  lastWagonZ = wagon.position.z;
  wagon.userData.horses.forEach((horse, hi) => {
    horse.userData.legs.forEach((leg, li) => {
      leg.rotation.x = moving ? Math.sin(t * 9 + li * 0.9 + hi) * 0.38 : 0;
    });
  });
}

function setStandingWheatIdle() {
  const wheat = actors.standingWheat;
  wheat.visible = true;
  wheat.userData.stalks.forEach((stalk) => {
    stalk.scale.set(1, 1, 1);
    stalk.rotation.x = 0;
    stalk.rotation.z = stalk.userData.baseRotZ ?? 0;
  });
  [...actors.takenGrain, ...actors.leftGrain].forEach((clump) => {
    clump.visible = false;
  });
}

function setWheatThresh(u) {
  const wheat = actors.standingWheat;
  wheat.visible = u < 0.98;
  wheat.userData.stalks.forEach((stalk, i) => {
    const local = Math.min(1, Math.max(0, (u - i * 0.012) / 0.4));
    stalk.scale.set(1, Math.max(0.08, 1 - local * 0.85), 1);
    stalk.rotation.x = local * 1.35;
    stalk.rotation.z = (stalk.userData.baseRotZ ?? 0) + local * 0.4;
  });
  const grainU = Math.min(1, Math.max(0, (u - 0.22) / 0.78));
  [...actors.takenGrain, ...actors.leftGrain].forEach((clump) => {
    clump.visible = grainU > 0.04;
    clump.scale.setScalar(Math.max(0.08, grainU));
    clump.position.copy(clump.userData.home);
  });
}

function showAllGrain() {
  actors.standingWheat.visible = false;
  [...actors.takenGrain, ...actors.leftGrain].forEach((clump) => {
    clump.visible = true;
    clump.scale.setScalar(1);
    clump.position.copy(clump.userData.home);
  });
}

function showLeftGrainOnly() {
  actors.standingWheat.visible = false;
  actors.takenGrain.forEach((clump) => {
    clump.visible = false;
  });
  actors.leftGrain.forEach((clump) => {
    clump.visible = true;
    clump.scale.setScalar(1);
    clump.position.copy(clump.userData.home);
  });
}

function setWagonGrainCount(count) {
  (actors.wagonGrain || []).forEach((clump, i) => {
    clump.visible = i < count;
  });
}

function applyTirutzStory(s, t) {
  const wagon = actors.wagon;
  const driver = actors.driver;
  const finder = actors.grainFinder;

  wagon.visible = false;
  driver.visible = false;
  finder.visible = false;
  actors.pocketBag.visible = false;
  finder.scale.setScalar(1);
  resetArms(driver);
  resetArms(finder);
  setWagonGrainCount(0);
  thoughtWanted = false;

  if (s < 0.45) {
    setStandingWheatIdle();
    [...actors.takenGrain, ...actors.leftGrain].forEach((clump) => {
      clump.visible = false;
    });
    actors.threshStick.visible = false;
    lastWagonX = WAGON_IN[0].x;
    lastWagonZ = WAGON_IN[0].z;
    hideCaption();
    return;
  }

  let wagonMoving = false;
  let driverMoving = false;
  let finderMoving = false;
  let driverSitting = false;
  let driverOnHorse = false;
  let driverHoldingStick = false;
  let driverGathering = false;
  let threshSwing = 0;

  if (s < 4.2) {
    wagon.visible = true;
    driver.visible = true;
    wagonMoving = followPath(wagon, WAGON_IN, (s - 0.45) / 3.75);
    placeRider(driver, wagon, 0, 0.78, -0.28);
    driverSitting = true;
    holdThreshStick(driver);
    driverHoldingStick = true;
    setStandingWheatIdle();
    hideCaption();
  } else if (s < 5.0) {
    const u = (s - 4.2) / 0.8;
    wagon.visible = true;
    wagon.position.copy(WAGON_IN[WAGON_IN.length - 1]);
    faceAlong(wagon, 1, -0.08);
    driver.visible = true;
    driverMoving = followPath(driver, DRIVER_DISMOUNT, u);
    holdThreshStick(driver);
    driverHoldingStick = true;
    setStandingWheatIdle();
    hideCaption();
  } else if (s < 6.5) {
    wagon.visible = true;
    wagon.position.copy(WAGON_IN[WAGON_IN.length - 1]);
    faceAlong(wagon, 1, -0.08);
    driver.visible = true;
    driver.position.copy(DRIVER_DISMOUNT[DRIVER_DISMOUNT.length - 1]);
    faceAlong(driver, WHEAT_LOOK.x - driver.position.x, WHEAT_LOOK.z - driver.position.z);
    holdThreshStick(driver);
    driverHoldingStick = true;
    setStandingWheatIdle();
    hideCaption();
  } else if (s < 7.6) {
    wagon.visible = true;
    wagon.position.copy(WAGON_IN[WAGON_IN.length - 1]);
    faceAlong(wagon, 1, -0.08);
    driver.visible = true;
    driverMoving = followPath(driver, DRIVER_TO_WHEAT, (s - 6.5) / 1.1);
    holdThreshStick(driver);
    driverHoldingStick = true;
    setStandingWheatIdle();
    hideCaption();
  } else if (s < 11.2) {
    const u = (s - 7.6) / 3.6;
    wagon.visible = true;
    wagon.position.copy(WAGON_IN[WAGON_IN.length - 1]);
    faceAlong(wagon, 1, -0.08);
    driver.visible = true;
    driver.position.copy(DRIVER_TO_WHEAT[DRIVER_TO_WHEAT.length - 1]);
    faceAlong(driver, WHEAT_LOOK.x - driver.position.x, WHEAT_LOOK.z - driver.position.z);
    threshSwing = Math.sin(s * 11) * 0.85;
    holdThreshStick(driver, threshSwing);
    driverHoldingStick = true;
    setWheatThresh(u);
    hideCaption();
  } else if (s < 13.7) {
    const u = (s - 11.2) / 2.5;
    wagon.visible = true;
    wagon.position.copy(WAGON_IN[WAGON_IN.length - 1]);
    faceAlong(wagon, 1, -0.08);
    driver.visible = true;
    showAllGrain();
    if (u < 0.45) {
      holdThreshStick(driver);
      driverHoldingStick = true;
      driverGathering = true;
      driver.position.copy(DRIVER_TO_WHEAT[DRIVER_TO_WHEAT.length - 1]);
      faceAlong(driver, WHEAT_LOOK.x - driver.position.x, WHEAT_LOOK.z - driver.position.z);
      driver.userData.armR.rotation.x = -0.7 - Math.sin(s * 7) * 0.25;
      driver.userData.armL.rotation.x = -0.45 + Math.sin(s * 7) * 0.18;
      actors.takenGrain.forEach((clump, i) => {
        const local = Math.min(1, Math.max(0, (u / 0.45 - i * 0.06) / 0.45));
        clump.position.lerpVectors(clump.userData.home, driver.position, local * 0.65);
        clump.position.y = GROUND_Y + Math.sin(local * Math.PI) * 0.28 + local * 0.45;
      });
    } else {
      driverMoving = followPath(driver, DRIVER_TO_WAGON, (u - 0.45) / 0.55);
      holdThreshStick(driver);
      driverHoldingStick = true;
      const loadU = (u - 0.45) / 0.55;
      let loadedCount = 0;
      actors.takenGrain.forEach((clump, i) => {
        const local = Math.min(1, Math.max(0, (loadU - i * 0.06) / 0.4));
        tmpA.copy(driver.position);
        tmpA.y += 0.7;
        tmpB.copy(wagon.position);
        tmpB.y += 0.88;
        clump.visible = local < 1;
        if (local >= 1) loadedCount += 1;
        clump.position.lerpVectors(tmpA, tmpB, local);
        clump.position.y += Math.sin(local * Math.PI) * 0.35;
      });
      setWagonGrainCount(loadedCount);
    }
    actors.leftGrain.forEach((clump) => {
      clump.visible = true;
      clump.position.copy(clump.userData.home);
    });
    hideCaption();
  } else if (s < 14.6) {
    wagon.visible = true;
    wagon.position.copy(WAGON_IN[WAGON_IN.length - 1]);
    faceAlong(wagon, 1, -0.08);
    setWagonGrainCount(actors.wagonGrain.length);
    driver.visible = true;
    placeRider(driver, wagon, 0.34, 0.96, -1.72);
    driverOnHorse = true;
    holdThreshStick(driver);
    driverHoldingStick = true;
    showLeftGrainOnly();
    hideCaption();
  } else if (s < 17.6) {
    wagon.visible = true;
    driver.visible = true;
    wagonMoving = followPath(wagon, WAGON_OUT, (s - 14.6) / 3.0);
    setWagonGrainCount(actors.wagonGrain.length);
    placeRider(driver, wagon, 0.34, 0.96, -1.72);
    driverOnHorse = true;
    holdThreshStick(driver);
    driverHoldingStick = true;
    showLeftGrainOnly();
    hideCaption();
  } else if (s < 20.3) {
    finder.visible = true;
    finderMoving = followPath(finder, GRAIN_FINDER_IN, (s - 17.6) / 2.7);
    showLeftGrainOnly();
    actors.threshStick.visible = false;
    hideCaption();
  } else if (s < 21.6) {
    finder.visible = true;
    finder.position.copy(GRAIN_FINDER_IN[GRAIN_FINDER_IN.length - 1]);
    faceAlong(finder, WHEAT_LOOK.x - finder.position.x, WHEAT_LOOK.z - finder.position.z);
    showLeftGrainOnly();
    actors.threshStick.visible = false;
    hideCaption();
    thoughtWanted = true;
  } else if (s < 23.0) {
    finder.visible = true;
    finder.position.copy(GRAIN_FINDER_IN[GRAIN_FINDER_IN.length - 1]);
    faceAlong(finder, WHEAT_LOOK.x - finder.position.x, WHEAT_LOOK.z - finder.position.z);
    showLeftGrainOnly();
    actors.threshStick.visible = false;
    thoughtWanted = true;
    showCaption();
  } else if (s < 26.5) {
    const u = (s - 23.0) / 3.5;
    finder.visible = true;
    finder.position.copy(GRAIN_FINDER_IN[GRAIN_FINDER_IN.length - 1]);
    faceAlong(finder, WHEAT_LOOK.x - finder.position.x, WHEAT_LOOK.z - finder.position.z);
    finder.position.y = GROUND_Y - 0.06;
    finder.userData.armR.rotation.x = -0.55 - Math.sin(s * 6) * 0.25;
    finder.userData.armL.rotation.x = -0.3 + Math.sin(s * 6) * 0.16;
    actors.standingWheat.visible = false;
    actors.threshStick.visible = false;
    actors.takenGrain.forEach((clump) => {
      clump.visible = false;
    });
    if (u < 0.18) {
      actors.pocketBag.visible = true;
      actors.pocketBag.scale.setScalar(0.2 + u * 3.2);
      holdPocketBag(finder);
      actors.leftGrain.forEach((clump) => {
        clump.visible = true;
        clump.scale.setScalar(1);
        clump.position.copy(clump.userData.home);
      });
    } else {
      actors.pocketBag.scale.setScalar(0.95);
      holdPocketBag(finder);
      const bagU = (u - 0.18) / 0.82;
      actors.leftGrain.forEach((clump, i) => {
        const local = Math.min(1, Math.max(0, (bagU - i * 0.08) / 0.35));
        tmpB.copy(actors.pocketBag.position);
        clump.visible = local < 1;
        clump.scale.setScalar(Math.max(0.15, 1 - local * 0.7));
        clump.position.lerpVectors(clump.userData.home, tmpB, local);
        clump.position.y += Math.sin(local * Math.PI) * 0.32;
      });
    }
    thoughtWanted = true;
    showCaption();
  } else if (s < 29.5) {
    finder.visible = true;
    finderMoving = followPath(finder, GRAIN_FINDER_OUT, (s - 26.5) / 3.0);
    actors.pocketBag.scale.setScalar(0.95);
    holdPocketBag(finder);
    actors.standingWheat.visible = false;
    actors.threshStick.visible = false;
    actors.takenGrain.forEach((clump) => {
      clump.visible = false;
    });
    actors.leftGrain.forEach((clump) => {
      clump.visible = false;
    });
    thoughtWanted = true;
    showCaption();
  } else {
    if (repeating) {
      storyTime = 0;
      captionShown = false;
      thoughtWanted = false;
      caption.hidden = true;
      thought.hidden = true;
      resetTirutzActors();
      return;
    }
    resetStory();
    return;
  }

  if (wagon.visible) animateWagon(wagonMoving, t);
  if (driver.visible && !driverSitting && !driverOnHorse) {
    walkBob(driver, t, driverMoving);
    if (driverGathering) driver.position.y = GROUND_Y - 0.06;
  }
  if (finder.visible) walkBob(finder, t, finderMoving);
  if (driverHoldingStick) holdThreshStick(driver, threshSwing);
}

function updateStory(dt, t) {
  if (!playing) {
    if (activePlatform === 1) {
      idleApples.forEach((apple, i) => {
        apple.rotation.y += apple.userData.spin * 0.01;
        apple.position.y = GROUND_Y + Math.sin(t * 1.3 + i) * 0.008;
      });
    } else if (actors.standingWheat) {
      actors.standingWheat.userData.stalks.forEach((stalk) => {
        stalk.rotation.z = Math.sin(t * 1.6 + stalk.userData.phase) * 0.06;
      });
    }
    return;
  }

  if (!paused) storyTime += dt;
  if (activePlatform === 2) applyTirutzStory(storyTime, paused ? storyTime : t);
  else applyStory(storyTime, paused ? storyTime : t);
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

function platformOriginX() {
  return activePlatform === 2 ? PLATFORM2_X : 0;
}

function startCameraPosition() {
  // Start from above. A tiny Z offset keeps OrbitControls stable at the pole.
  return new THREE.Vector3(platformOriginX(), startCameraDistance(), 0.42);
}

function topCamTarget() {
  return new THREE.Vector3(platformOriginX(), TOP_CAM_TARGET.y, TOP_CAM_TARGET.z);
}

function normalCamPos() {
  return new THREE.Vector3(NORMAL_CAM_POS.x + platformOriginX(), NORMAL_CAM_POS.y, NORMAL_CAM_POS.z);
}

function normalCamTarget() {
  return new THREE.Vector3(NORMAL_CAM_TARGET.x + platformOriginX(), NORMAL_CAM_TARGET.y, NORMAL_CAM_TARGET.z);
}

function placeStartCamera() {
  camTween = null;
  camera.position.copy(startCameraPosition());
  controls.target.copy(topCamTarget());
  controls.update();
}

function aimSunAtActivePlatform() {
  if (!sunLight) return;
  const ox = platformOriginX();
  sunLight.position.set(6 + ox, 12, 5);
  sunLight.target.position.set(ox, 0, 0);
  sunLight.target.updateMatrixWorld();
}

function updateTirutzButton() {
  tirutzBtn.classList.toggle("active", activePlatform === 2);
  tirutzBtn.setAttribute("aria-pressed", String(activePlatform === 2));
}

function revealPlatform2() {
  platform2Revealed = true;
  actors.platform2.visible = true;
  if (actors.threshStick) actors.threshStick.visible = false;
}

function switchPlatform() {
  resetStory({ keepCamera: true });
  if (activePlatform === 1) {
    revealPlatform2();
    activePlatform = 2;
  } else {
    activePlatform = 1;
    setIdleApples(true, 1);
  }
  aimSunAtActivePlatform();
  updateTirutzButton();
  goToTopCamera(false);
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
    camera.position.copy(normalCamPos());
    controls.target.copy(normalCamTarget());
    controls.update();
    return;
  }
  startCamTween(normalCamPos(), normalCamTarget());
}

function goToTopCamera(immediate) {
  if (immediate) {
    placeStartCamera();
    return;
  }
  startCamTween(startCameraPosition(), topCamTarget(), 1.6);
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

  camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 90);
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
  tirutzBtn.addEventListener("click", switchPlatform);
  resetStory();
  updateTirutzButton();

  const params = new URLSearchParams(location.search);
  const urlPaused = params.get("pause") === "1";
  if (params.get("platform") === "2") {
    revealPlatform2();
    activePlatform = 2;
    aimSunAtActivePlatform();
    updateTirutzButton();
    resetStory({ keepCamera: true });
    placeStartCamera();
  }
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
        activePlatform,
        platform2Revealed,
        thoughtWanted,
        wagonVisible: Boolean(actors.wagon?.visible),
        wagonPos: actors.wagon ? actors.wagon.position.toArray().map((n) => Number(n.toFixed(3))) : null,
        wagonRotY: actors.wagon ? Number(actors.wagon.rotation.y.toFixed(3)) : null,
        driverVisible: Boolean(actors.driver?.visible),
        driverPos: actors.driver ? actors.driver.position.toArray().map((n) => Number(n.toFixed(3))) : null,
        grainFinderVisible: Boolean(actors.grainFinder?.visible),
        wheatVisible: Boolean(actors.standingWheat?.visible),
        leftGrainVisible: (actors.leftGrain || []).filter((clump) => clump.visible).length,
        takenGrainVisible: (actors.takenGrain || []).filter((clump) => clump.visible).length,
        wagonGrainVisible: (actors.wagonGrain || []).filter((clump) => clump.visible).length,
        bagVisible: Boolean(actors.pocketBag?.visible),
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
