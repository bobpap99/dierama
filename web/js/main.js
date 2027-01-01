import * as THREE from "three";
import { OrbitControls } from "../vendor/OrbitControls.js";

const canvas = document.getElementById("stage");
const errorBox = document.getElementById("error");
const caption = document.getElementById("caption");
const thought = document.getElementById("thought");
const thoughtText = thought.querySelector("p");
const ownerTag = document.getElementById("ownerTag");
const finderTag = document.getElementById("finderTag");
const playBtn = document.getElementById("playBtn");
const pauseBtn = document.getElementById("pauseBtn");
const repeatBtn = document.getElementById("repeatBtn");
const tirutzBtn = document.getElementById("tirutzBtn");
const stopBtn = document.getElementById("stopBtn");
const proofText = document.getElementById("proofText");
const answerText = document.getElementById("answerText");
const wrongStamp = document.getElementById("wrongStamp");
const rightStamp = document.getElementById("rightStamp");
const bridgeCard = document.getElementById("bridge");

const GROUND_Y = 0.26;
const PLATFORM2_X = 24;
const HORIZON = "#e8cf9c";
const KEEP_IT = "can i keep it";
const LEAVE_IT = "Not worth gathering, I\u2019ll leave it";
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

let renderer, scene, camera, controls, sunLight, sky;
let playing = false;
let repeating = false;
let paused = false;
let storyTime = 0;
// What the active person is thinking: { person, kind: "text" | "basket", text }.
let thoughtSpec = null;
let userZoomed = false;
// Play runs the proof and then the answer, unless the viewer asks to stop in between.
let stopAfterProof = false;
// True while the rejected proof is held on screen, waiting for the viewer.
let holding = false;
// True when the answer was reached from the proof, so the whole case replays together.
let wholeCase = false;
let camTween = null;
let activePlatform = 1;
let platform2Revealed = false;
let lastWagonX = 0;
let lastWagonZ = 0;

const NORMAL_CAM_POS = new THREE.Vector3(3.95, 2.55, 6.25);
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

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth01 = (v) => {
  const u = clamp01(v);
  return u * u * (3 - 2 * u);
};

function lathe(points, material, phiStart = 0, phiLength = Math.PI * 2) {
  const geo = new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), 28, phiStart, phiLength);
  return mesh(geo, material, 0, 0, 0);
}

// Limbs hang from a pivot at the shoulder or hip. Positive rotation.x swings them forward (-Z).
function makeLimb({ upperMat, lowerMat, upperR, lowerR, upperLen, lowerLen }) {
  const limb = new THREE.Group();
  const upper = mesh(new THREE.CapsuleGeometry(upperR, upperLen, 4, 10), upperMat, 0, -upperLen / 2, 0);
  const joint = new THREE.Group();
  joint.position.y = -upperLen;
  const lower = mesh(new THREE.CapsuleGeometry(lowerR, lowerLen, 4, 10), lowerMat, 0, -lowerLen / 2, 0);
  joint.add(lower);
  limb.add(upper, joint);
  limb.userData.joint = joint;
  return limb;
}

// role "owner": older householder, grey beard, turban, long robe and mantle.
// role "finder": young traveller, beardless, short blue tunic, staff and shoulder bag.
function makePerson(role) {
  const owner = role === "owner";
  const tall = owner ? 1.08 : 0.98;
  const HIP = 0.62;
  const g = new THREE.Group();
  const rig = new THREE.Group();
  rig.scale.setScalar(tall);
  const torso = new THREE.Group();
  torso.position.y = HIP;
  const upper = new THREE.Group();
  upper.position.y = -HIP;
  torso.add(upper);
  rig.add(torso);
  g.add(rig);

  const skinMat = mat(owner ? 0xb98560 : 0xd19a6c, { roughness: 0.7 });
  const robeMat = mat(owner ? 0xe6d3a8 : 0x2f6f9f, { roughness: 0.92 });
  const mantleMat = mat(0x8a2f22, { roughness: 0.9, side: THREE.DoubleSide });
  const trimMat = mat(owner ? 0xd9a441 : 0xe9dfc4, { roughness: 0.8 });
  const hairMat = mat(owner ? 0xc9c4ba : 0x2c190e, { roughness: 0.95 });
  const leatherMat = mat(0x5a3519, { roughness: 0.85 });
  const darkMat = mat(0x1a120c, { roughness: 0.4 });

  if (owner) {
    upper.add(lathe([[0.37, 0.11], [0.34, 0.3], [0.27, 0.65], [0.235, 0.88], [0.235, 1.05], [0.2, 1.19], [0.08, 1.28]], robeMat));
    // Mantle is open at the front, where phi = PI faces -Z.
    upper.add(lathe(
      [[0.41, 0.2], [0.375, 0.42], [0.31, 0.72], [0.285, 0.95], [0.275, 1.1], [0.225, 1.23], [0.1, 1.3]],
      mantleMat, Math.PI + 0.5, Math.PI * 2 - 1.0
    ));
    upper.add(lathe([[0.416, 0.2], [0.406, 0.26]], mat(0xd9a441, { side: THREE.DoubleSide }), Math.PI + 0.5, Math.PI * 2 - 1.0));
    upper.add(mesh(new THREE.CylinderGeometry(0.243, 0.25, 0.08, 24), trimMat, 0, 0.88, 0));
  } else {
    upper.add(lathe([[0.27, 0.46], [0.25, 0.6], [0.2, 0.82], [0.205, 1.0], [0.19, 1.16], [0.08, 1.26]], robeMat));
    upper.add(lathe([[0.274, 0.46], [0.264, 0.51]], trimMat));
    upper.add(mesh(new THREE.CylinderGeometry(0.207, 0.212, 0.06, 20), leatherMat, 0, 0.82, 0));
  }

  const head = new THREE.Group();
  head.position.y = 1.44;
  upper.add(mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.14, 12), skinMat, 0, 1.29, 0));
  upper.add(head);
  const skull = mesh(new THREE.SphereGeometry(0.165, 22, 18), skinMat, 0, 0, 0);
  skull.scale.set(0.93, 1.08, 0.96);
  const nose = mesh(new THREE.ConeGeometry(0.03, 0.085, 8), skinMat, 0, -0.01, -0.17);
  nose.rotation.x = -0.35;
  head.add(skull, nose);
  [-1, 1].forEach((side) => {
    const ear = mesh(new THREE.SphereGeometry(0.035, 8, 8), skinMat, side * 0.155, -0.005, 0.005);
    ear.scale.set(0.5, 1, 0.7);
    const white = mesh(new THREE.SphereGeometry(0.027, 10, 8), mat(0xf6efe2, { roughness: 0.4 }), side * 0.058, 0.035, -0.137, false);
    const pupil = mesh(new THREE.SphereGeometry(0.015, 8, 8), darkMat, side * 0.057, 0.034, -0.16, false);
    const brow = mesh(new THREE.BoxGeometry(0.06, 0.014, 0.02), hairMat, side * 0.06, 0.08, -0.152, false);
    brow.rotation.z = side * (owner ? -0.16 : 0.1);
    head.add(ear, white, pupil, brow);
  });

  if (owner) {
    const beard = mesh(new THREE.SphereGeometry(0.13, 16, 12), hairMat, 0, -0.14, -0.075);
    beard.scale.set(0.95, 1.45, 0.72);
    const moustache = mesh(new THREE.CapsuleGeometry(0.018, 0.09, 4, 8), hairMat, 0, -0.058, -0.165, false);
    moustache.rotation.z = Math.PI / 2;
    head.add(beard, moustache);
    const clothMat = mat(0xf2ead6, { roughness: 0.95 });
    const dome = mesh(new THREE.SphereGeometry(0.17, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), clothMat, 0, 0.1, 0.01);
    head.add(dome);
    [[0.165, 0.045, 0.1, 0.12], [0.15, 0.045, 0.155, -0.14], [0.115, 0.04, 0.205, 0.1]].forEach(([r, tube, y, tilt]) => {
      const wrap = mesh(new THREE.TorusGeometry(r, tube, 10, 26), clothMat, 0, y, 0.01);
      wrap.rotation.set(Math.PI / 2 + tilt * 0.5, tilt, 0);
      head.add(wrap);
    });
  } else {
    const hair = mesh(new THREE.SphereGeometry(0.175, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), hairMat, 0, 0.05, 0.025);
    hair.rotation.x = 0.25;
    head.add(hair);
    for (let i = 0; i < 13; i++) {
      const a = (i / 13) * Math.PI * 2;
      const front = Math.cos(a) < -0.5;
      head.add(mesh(new THREE.SphereGeometry(0.05, 8, 8), hairMat, Math.sin(a) * 0.145, front ? 0.135 : 0.06, Math.cos(a) * 0.14 + 0.015));
    }
    const mouth = mesh(new THREE.CapsuleGeometry(0.008, 0.045, 3, 6), mat(0x8a4035), 0, -0.085, -0.15, false);
    mouth.rotation.z = Math.PI / 2;
    head.add(mouth);
  }

  const arms = [1, -1].map((side) => {
    const arm = makeLimb({
      upperMat: owner ? mantleMat : robeMat,
      lowerMat: owner ? robeMat : skinMat,
      upperR: owner ? 0.075 : 0.062, lowerR: owner ? 0.062 : 0.042,
      upperLen: 0.26, lowerLen: 0.24,
    });
    arm.position.set(side * (owner ? 0.25 : 0.225), 1.15, 0);
    const hand = mesh(new THREE.SphereGeometry(0.05, 12, 10), skinMat, 0, -0.3, 0);
    hand.scale.set(0.8, 1.2, 0.95);
    const thumb = mesh(new THREE.CapsuleGeometry(0.014, 0.035, 3, 6), skinMat, -side * 0.035, -0.285, -0.03, false);
    arm.userData.joint.add(hand, thumb);
    arm.userData.hand = hand;
    arm.userData.side = side;
    upper.add(arm);
    return arm;
  });

  const legs = [1, -1].map((side) => {
    const leg = makeLimb({
      upperMat: owner ? robeMat : skinMat, lowerMat: skinMat,
      upperR: 0.07, lowerR: 0.052, upperLen: 0.29, lowerLen: 0.27,
    });
    leg.position.set(side * 0.1, HIP, 0);
    const foot = mesh(new THREE.CapsuleGeometry(0.05, 0.12, 4, 8), leatherMat, 0, -0.29, -0.05);
    foot.rotation.x = Math.PI / 2;
    foot.scale.set(1, 1, 0.7);
    leg.userData.joint.add(foot);
    rig.add(leg);
    return leg;
  });

  g.userData = { role, tall, rig, torso, head, armL: arms[0], armR: arms[1], legL: legs[0], legR: legs[1] };

  if (owner) {
    // Shoulder straps for the basket carried on the back, where the owner can't see it.
    const straps = new THREE.Group();
    [-1, 1].forEach((side) => {
      const strap = mesh(new THREE.TorusGeometry(0.25, 0.02, 8, 20, Math.PI), leatherMat, side * 0.14, 1.0, 0.03, false);
      strap.rotation.y = Math.PI / 2;
      straps.add(strap);
    });
    upper.add(straps);
    g.userData.straps = straps;
  } else {
    // Strap runs snugly over the right shoulder, across the chest and back, to the left hip.
    const strapLine = new THREE.CatmullRomCurve3([
      [-0.13, 1.225, 0], [-0.07, 1.13, -0.165], [0.05, 0.98, -0.215], [0.17, 0.85, -0.165],
      [0.245, 0.79, 0], [0.17, 0.85, 0.165], [0.05, 0.98, 0.215], [-0.07, 1.13, 0.165],
    ].map(([x, y, z]) => new THREE.Vector3(x, y, z)), true);
    const strap = mesh(new THREE.TubeGeometry(strapLine, 48, 0.018, 8, true), leatherMat, 0, 0, 0, false);
    const bag = new THREE.Group();
    const bagMat = mat(0xb98a4e, { roughness: 0.95 });
    const sack = mesh(new THREE.SphereGeometry(0.15, 16, 12), bagMat, 0, -0.03, 0);
    sack.scale.set(0.62, 1, 1);
    const flap = mesh(new THREE.SphereGeometry(0.155, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.42), leatherMat, 0, -0.015, 0);
    flap.scale.set(0.64, 1, 1);
    bag.add(sack, flap);
    bag.position.set(0.31, 0.76, 0.02);
    upper.add(strap, bag);
    const staff = new THREE.Group();
    staff.add(mesh(new THREE.CylinderGeometry(0.02, 0.026, 1.55, 8), mat(0x7a5128, { roughness: 0.9 }), 0, 0.775, 0));
    staff.add(mesh(new THREE.SphereGeometry(0.036, 10, 8), mat(0x5c3a1b), 0, 1.55, 0));
    g.add(staff);
    g.userData.bag = bag;
    g.userData.staff = staff;
  }
  resetPose(g);
  return g;
}

function setLimb(limb, swing, bend = 0, out = 0) {
  const side = limb.userData.side ?? 0;
  limb.rotation.set(swing, 0, side * out);
  limb.userData.joint.rotation.x = bend;
}

function resetPose(person) {
  const d = person.userData;
  person.scale.setScalar(1);
  d.rig.position.y = 0;
  d.torso.rotation.set(0, 0, 0);
  d.head.rotation.set(0, 0, 0);
  setLimb(d.armL, 0.04, 0.18, 0.14);
  setLimb(d.armR, 0.04, 0.18, 0.14);
  setLimb(d.legL, 0, 0);
  setLimb(d.legR, 0, 0);
  if (d.straps) d.straps.visible = false;
  if (d.staff) {
    d.staff.position.set(-0.4, 0, -0.24);
    d.staff.rotation.set(0, 0, 0);
    setLimb(d.armR, 0.4, 0.75, 0.24);
    d.bag.scale.setScalar(0.8);
  }
}

// Legs are driven by distance walked, so the feet keep pace with the ground.
function strideLegs(person, distance, strength = 1) {
  const d = person.userData;
  const phase = distance * 5.0;
  const swing = Math.sin(phase);
  const amp = (d.role === "owner" ? 0.36 : 0.5) * strength;
  setLimb(d.legL, swing * amp, -Math.max(0, Math.cos(phase)) * amp * 1.3);
  setLimb(d.legR, -swing * amp, -Math.max(0, -Math.cos(phase)) * amp * 1.3);
  d.rig.position.y = Math.abs(Math.cos(phase)) * 0.028 * strength;
  d.torso.rotation.y = swing * 0.06 * strength;
  d.torso.rotation.x = -0.05 * strength;
  setLimb(d.armL, -swing * 0.42 * strength, 0.3, 0.12);
  if (d.staff) {
    const plant = Math.sin(phase * 0.5);
    d.staff.position.z = -0.24 - plant * 0.1 * strength;
    d.staff.rotation.x = plant * 0.12 * strength;
    setLimb(d.armR, 0.4 + plant * 0.14 * strength, 0.75, 0.24);
  } else {
    setLimb(d.armR, swing * 0.42 * strength, 0.3, 0.12);
  }
}

function idleBreath(person, t) {
  person.userData.torso.rotation.x += Math.sin(t * 1.7) * 0.012;
  person.userData.head.rotation.y += Math.sin(t * 0.8) * 0.05;
}

const pathCurves = new WeakMap();
function pathCurve(points) {
  if (!pathCurves.has(points)) pathCurves.set(points, new THREE.CatmullRomCurve3(points, false, "centripetal"));
  return pathCurves.get(points);
}

// Moves an object along a smooth curve, facing the direction of travel. Returns distance covered.
function followPath(object, points, u) {
  const curve = pathCurve(points);
  const k = clamp01(u);
  curve.getPointAt(k, object.position);
  curve.getTangentAt(k, tmpA);
  faceAlong(object, tmpA.x, tmpA.z);
  return k * curve.getLength();
}

function walkAlong(person, points, u) {
  const distance = followPath(person, points, u);
  strideLegs(person, distance, smooth01(Math.min(u, 1 - u) * 14));
}

function standAt(person, points, atEnd = true) {
  followPath(person, points, atEnd ? 1 : 0);
}

function yawToward(person, point) {
  return Math.atan2(-(point.x - person.position.x), -(point.z - person.position.z));
}

function turnToward(person, point, u) {
  const from = person.rotation.y;
  const delta = Math.atan2(Math.sin(yawToward(person, point) - from), Math.cos(yawToward(person, point) - from));
  person.rotation.y = from + delta * smooth01(u);
}

// amount 0..1 lowers into a crouch; reach animates the picking hand.
function crouch(person, amount, reach = 0) {
  const d = person.userData;
  d.rig.position.y = -0.24 * amount;
  setLimb(d.legL, 1.05 * amount, -1.75 * amount);
  setLimb(d.legR, 0.45 * amount, -1.45 * amount);
  d.torso.rotation.x = -(0.55 + reach * 0.16) * amount;
  setLimb(d.armR, THREE.MathUtils.lerp(0.4, 1.15 + reach * 0.4, amount), THREE.MathUtils.lerp(0.75, 0.25, amount), 0.12);
  setLimb(d.armL, 0.35 * amount, 0.9 * amount, 0.3);
  if (d.staff && amount > 0.4) {
    // Staff rests on the ground while both hands are busy.
    d.staff.position.set(-0.55, 0.04, 0.65);
    d.staff.rotation.set(-Math.PI / 2, 0, 0.15);
  }
}

// Bakes meshes that never move relative to root into one mesh per material, which is far
// quicker to draw than thousands of separate straws and kernels.
function mergeStatic(root) {
  root.updateMatrixWorld(true);
  const toRoot = root.matrixWorld.clone().invert();
  const batches = new Map();
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.material.transparent) return;
    const m = o.material;
    const key = [m.map?.uuid, m.color.getHex(), m.roughness, m.metalness, m.side, m.flatShading, o.castShadow].join();
    if (!batches.has(key)) batches.set(key, []);
    batches.get(key).push(o);
  });
  batches.forEach((meshes) => {
    const parts = meshes.map((o) => {
      const geo = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      return geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(toRoot, o.matrixWorld));
    });
    const merged = new THREE.BufferGeometry();
    [["position", 3], ["normal", 3], ["uv", 2]].forEach(([name, size]) => {
      const data = new Float32Array(parts.reduce((n, p) => n + p.attributes[name].array.length, 0));
      let offset = 0;
      parts.forEach((p) => {
        data.set(p.attributes[name].array, offset);
        offset += p.attributes[name].array.length;
      });
      merged.setAttribute(name, new THREE.BufferAttribute(data, size));
    });
    const baked = mesh(merged, meshes[0].material, 0, 0, 0, meshes[0].castShadow);
    meshes.forEach((o) => o.removeFromParent());
    root.add(baked);
  });
  return root;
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
  const bands = [0.1, 0.2, 0.3].map((y) => {
    const band = mesh(new THREE.TorusGeometry(0.325 + y * 0.26, 0.016, 6, 24), dark, 0, y, 0, false);
    band.rotation.x = Math.PI / 2;
    return band;
  });
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    const stave = mesh(new THREE.BoxGeometry(0.03, 0.38, 0.02), dark, Math.sin(a) * 0.375, 0.19, Math.cos(a) * 0.375, false);
    stave.rotation.order = "YXZ";
    stave.rotation.set(0.26, a, 0);
    g.add(stave);
  }
  g.add(body, base, rim, ...bands);
  g.scale.setScalar(BASKET_SCALE);
  return g;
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

// Owner enters on the west (left) road and leaves on the north (back) road.
// The finder only ever uses the east (right) road, so the two never share a side.
const OWNER_IN = [
  new THREE.Vector3(-8.6, GROUND_Y, 1.0),
  new THREE.Vector3(-5.0, GROUND_Y, 1.25),
  new THREE.Vector3(-1.6, GROUND_Y, 1.05),
  new THREE.Vector3(0.95, GROUND_Y, 0.35),
];
const OWNER_STUMBLE = [
  new THREE.Vector3(0.95, GROUND_Y, 0.35),
  new THREE.Vector3(1.45, GROUND_Y, 0.08),
  new THREE.Vector3(1.75, GROUND_Y, -0.45),
];
const OWNER_OUT = [
  new THREE.Vector3(1.75, GROUND_Y, -0.45),
  new THREE.Vector3(1.8, GROUND_Y, -1.9),
  new THREE.Vector3(1.6, GROUND_Y, -4.4),
  new THREE.Vector3(1.6, GROUND_Y, -9.4),
];
const FINDER_IN = [
  new THREE.Vector3(8.8, GROUND_Y, -1.35),
  new THREE.Vector3(5.6, GROUND_Y, -1.0),
  new THREE.Vector3(3.2, GROUND_Y, 0.1),
  new THREE.Vector3(1.55, GROUND_Y, 0.7),
];
const FINDER_OUT = [
  new THREE.Vector3(1.55, GROUND_Y, 0.7),
  new THREE.Vector3(3.2, GROUND_Y, 0.1),
  new THREE.Vector3(5.6, GROUND_Y, -1.0),
  new THREE.Vector3(8.8, GROUND_Y, -1.35),
];
const APPLE_LOOK = new THREE.Vector3(0.4, GROUND_Y, 0.85);
const BASKET_SCALE = 0.8;
const KEPT_APPLES = 6;

function makeStoryApples() {
  const slots = [];
  const ring = (count, r, y, phase) => {
    for (let i = 0; i < count; i++) {
      const a = phase + (i / count) * Math.PI * 2;
      slots.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r));
    }
  };
  ring(5, 0.205, 0.05, 0.2);
  ring(5, 0.235, 0.25, 0.8);
  ring(4, 0.15, 0.42, 0.3);
  // The first KEPT_APPLES stay in the basket. The rest fall in one pile behind the owner.
  const spill = [
    [0.12, 0.58], [0.48, 0.5], [0.8, 0.82], [0.32, 0.9],
    [0.62, 1.16], [-0.12, 0.88], [0.08, 1.24], [0.95, 1.18],
  ];
  slots.forEach((slot, i) => {
    const apple = makeApple(APPLE_COLORS[i % APPLE_COLORS.length], 0.8);
    apple.visible = false;
    apple.userData.slot = slot;
    if (i >= KEPT_APPLES) {
      const [x, z] = spill[i - KEPT_APPLES];
      apple.userData.spill = new THREE.Vector3(x, GROUND_Y, z);
    }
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

    // Leave openings for the three roads: owner in (west), owner out (north), finder (east).
    const inEastGap = x > 5.0 && z > -2.3 && z < 0.2;
    const inWestGap = x < -4.2 && z > -2.1 && z < 2.2;
    const inNorthGap = z < -4.5 && x > 0.3 && x < 2.9;
    if (inEastGap || inWestGap || inNorthGap) continue;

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
  sideHeap.position.set(4.0, GROUND_Y, -3.3);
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
    [-0.75, -4.75, 0.92, 1.2, -0.15],
    [3.05, -4.75, 0.98, 0.9, 0.1],
    [5.25, -2.75, 0.96, 1.8, -0.12],
    [5.0, -3.45, 1.04, 0.4, 0.16],
  ];
  sheafSpots.forEach(([x, z, s, ry, rz]) => {
    const sheaf = makeWheatSheaf(s, grainMat, bandMat);
    sheaf.position.set(x, GROUND_Y, z);
    sheaf.rotation.set(rz * 0.6, ry, rz);
    floorGroup.add(sheaf);
  });

  // Wooden threshing sledge (morag) resting behind the central action area.
  const sledge = makeThreshingSledge();
  sledge.position.set(-0.5, GROUND_Y, -3.75);
  sledge.rotation.y = 0.32;
  floorGroup.add(sledge);

  // Filled burlap grain sacks grouped beside the heaps.
  const sack1 = makeGrainSack(1.0, burlapMat, ropeMat);
  sack1.position.set(3.75, GROUND_Y, -2.0);
  floorGroup.add(sack1);

  const sack2 = makeGrainSack(0.86, burlapMat, ropeMat);
  sack2.position.set(4.35, GROUND_Y, -2.05);
  sack2.rotation.z = -0.18;
  floorGroup.add(sack2);

  const sack3 = makeGrainSack(0.92, burlapMat, ropeMat);
  sack3.position.set(-3.75, GROUND_Y, -2.05);
  sack3.rotation.z = 0.14;
  floorGroup.add(sack3);

  return mergeStatic(floorGroup);
}

function makePlatformPedestal() {
  const g = new THREE.Group();
  const base = mesh(new THREE.CylinderGeometry(7.4, 7.8, 0.55, 64), mat(0x5a3a22, { roughness: 0.7 }), 0, -0.1, 0, false);
  const rim = mesh(new THREE.TorusGeometry(7.35, 0.12, 10, 80), mat(0x9b8562, { roughness: 0.95 }), 0, 0.18, 0, false);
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
  g.add(bed, sideL, sideR, back, front);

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
  return mergeStatic(g);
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
    // Slightly larger so the leftovers read clearly from a distance.
    clump.userData.baseScale = 1.4;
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
  actors.wagon.visible = false;
  scene.add(actors.wagon, actors.threshStick);

  platform.visible = false;
}

function makeSky() {
  const c = document.createElement("canvas");
  c.width = 4;
  c.height = 512;
  const ctx = c.getContext("2d");
  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, "#5f93bd");
  grad.addColorStop(0.38, "#86b2cf");
  grad.addColorStop(0.45, "#c3d6d3");
  grad.addColorStop(0.485, "#ecdcb4");
  grad.addColorStop(0.5, HORIZON);
  grad.addColorStop(1, HORIZON);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 4, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(
    new THREE.SphereGeometry(140, 32, 24),
    new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false, depthWrite: false, toneMapped: false })
  );
}

function createFieldTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  const ctx = c.getContext("2d");
  const rand = createRng(77);
  ctx.fillStyle = "#b39a5c";
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 9000; i++) {
    const v = rand();
    ctx.fillStyle = v > 0.6 ? "rgba(214, 188, 112, 0.35)" : v > 0.3 ? "rgba(122, 118, 60, 0.3)" : "rgba(104, 78, 40, 0.25)";
    ctx.fillRect(rand() * 512, rand() * 512, 1.5 + rand() * 2, 3 + rand() * 7);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(40, 40);
  tex.anisotropy = 4;
  return tex;
}

function createRoadTexture() {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext("2d");
  const rand = createRng(55);
  const grad = ctx.createLinearGradient(0, 0, 128, 0);
  grad.addColorStop(0, "rgba(206, 176, 120, 0)");
  grad.addColorStop(0.25, "rgba(206, 176, 120, 0.95)");
  grad.addColorStop(0.75, "rgba(206, 176, 120, 0.95)");
  grad.addColorStop(1, "rgba(206, 176, 120, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 500; i++) {
    ctx.fillStyle = rand() > 0.5 ? "rgba(120, 88, 48, 0.2)" : "rgba(240, 218, 170, 0.25)";
    ctx.fillRect(24 + rand() * 80, rand() * 256, 2, 3);
  }
  // Fade both ends so the road melts into the field.
  ctx.globalCompositeOperation = "destination-in";
  const fade = ctx.createLinearGradient(0, 0, 0, 256);
  fade.addColorStop(0, "rgba(0,0,0,0)");
  fade.addColorStop(0.3, "rgba(0,0,0,0.8)");
  fade.addColorStop(0.85, "rgba(0,0,0,0.8)");
  fade.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, 128, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeOliveTree(rand) {
  const tree = new THREE.Group();
  const bark = mat(0x8f7252, { roughness: 0.95 });
  const leafMats = [mat(0xa3b076, { roughness: 0.95 }), mat(0x8c9c62, { roughness: 0.95 })];
  const trunk = mesh(new THREE.CylinderGeometry(0.14, 0.26, 1.3, 8), bark, 0, 0.65, 0);
  trunk.rotation.z = (rand() - 0.5) * 0.25;
  tree.add(trunk);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const r = i === 0 ? 0 : 0.55;
    const puff = mesh(new THREE.IcosahedronGeometry(0.62 + rand() * 0.25, 1), leafMats[i % 2], Math.cos(a) * r, 1.6 + rand() * 0.55, Math.sin(a) * r);
    puff.scale.y = 0.75;
    tree.add(puff);
  }
  return tree;
}

function makeHouse(w, h, d) {
  const house = new THREE.Group();
  const wall = mat(0xd9c19a, { roughness: 0.95 });
  const dark = mat(0x4a3423);
  house.add(mesh(new THREE.BoxGeometry(w, h, d), wall, 0, h / 2, 0));
  house.add(mesh(new THREE.BoxGeometry(w + 0.16, 0.16, d + 0.16), mat(0xc4a77a), 0, h, 0));
  house.add(mesh(new THREE.BoxGeometry(0.6, 1.1, 0.06), dark, -w * 0.18, 0.55, d / 2 + 0.01, false));
  house.add(mesh(new THREE.BoxGeometry(0.4, 0.4, 0.06), dark, w * 0.25, h * 0.62, d / 2 + 0.01, false));
  return house;
}

// Countryside shared by both platforms: fields, roads, olive trees, a village and hills.
function buildScenery() {
  const world = new THREE.Group();
  const rand = createRng(2024);
  const y = 0.14;
  const midX = PLATFORM2_X / 2;

  const field = mesh(new THREE.CircleGeometry(150, 64), new THREE.MeshStandardMaterial({ map: createFieldTexture(), roughness: 1 }), midX, y, 0, false);
  field.rotation.x = -Math.PI / 2;
  world.add(field);

  const roadMat = new THREE.MeshStandardMaterial({ map: createRoadTexture(), transparent: true, roughness: 1, depthWrite: false });
  [0, PLATFORM2_X].forEach((ox) => {
    // West for the owner's arrival, north for the owner leaving, east for the finder.
    [[-9.6, 1.0, Math.PI / 2, 5.4], [1.6, -14.5, 0, 17], [9.6, -1.35, Math.PI / 2, 5.4]].forEach(([x, z, turn, length]) => {
      const road = mesh(new THREE.PlaneGeometry(2.6, length), roadMat, ox + x, y + 0.012, z, false);
      road.rotation.set(-Math.PI / 2, 0, turn);
      world.add(road);
    });
  });

  for (let i = 0; i < 26; i++) {
    const x = -20 + (i / 25) * 66 + (rand() - 0.5) * 2;
    const z = -15 - rand() * 14;
    // Keep the north roads clear.
    if (Math.abs(x - 1.6) < 2.6 || Math.abs(x - 1.6 - PLATFORM2_X) < 2.6) continue;
    const tree = makeOliveTree(rand);
    tree.position.set(x, y, z);
    tree.scale.setScalar(0.95 + rand() * 0.6);
    tree.rotation.y = rand() * 6;
    world.add(tree);
  }

  // Standing grain in the fields behind each floor.
  const stalks = new THREE.InstancedMesh(new THREE.ConeGeometry(0.05, 0.8, 4), mat(0xd6b050, { roughness: 0.9 }), 1500);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const patches = [[-6.5, -10.2], [8.2, -10.0], [PLATFORM2_X - 6.5, -10.2], [PLATFORM2_X + 8.2, -10.0]];
  for (let i = 0; i < 1500; i++) {
    const [px, pz] = patches[i % patches.length];
    q.setFromEuler(e.set((rand() - 0.5) * 0.25, 0, (rand() - 0.5) * 0.25));
    m.compose(tmpA.set(px + (rand() - 0.5) * 8, y + 0.36, pz + (rand() - 0.5) * 2.6), q, tmpB.set(1, 0.8 + rand() * 0.5, 1));
    stalks.setMatrixAt(i, m);
  }
  stalks.computeBoundingSphere();
  world.add(stalks);

  [0, PLATFORM2_X].forEach((ox) => {
    [[-3.5, -27, 3, 2.2, 2.6], [-0.6, -29, 2.4, 3, 2.4], [5.2, -28, 3.2, 2.4, 2.6], [8.6, -30, 2.6, 2, 2.4]].forEach(([x, z, w, h, d]) => {
      const house = makeHouse(w, h, d);
      house.position.set(ox + x, y, z);
      world.add(house);
    });
  });

  const hillMat = [mat(0x9a9660, { roughness: 1 }), mat(0xa89a68, { roughness: 1 })];
  for (let i = 0; i < 15; i++) {
    const a = Math.PI * (1.02 + (i / 14) * 0.96);
    const hill = mesh(new THREE.SphereGeometry(1, 28, 14), hillMat[i % 2], midX + Math.cos(a) * 66, y - 1, Math.sin(a) * 52, false);
    hill.scale.set(15 + rand() * 9, 2.6 + rand() * 2.4, 9);
    world.add(hill);
  }
  return mergeStatic(world);
}

function buildWorld() {
  scene = new THREE.Scene();
  scene.fog = new THREE.Fog(HORIZON, 26, 92);
  sky = makeSky();
  scene.add(sky, buildScenery());

  scene.add(new THREE.HemisphereLight(0xdfeaf2, 0x8a6a40, 1.15));
  sunLight = new THREE.DirectionalLight(0xffdca6, 2.3);
  sunLight.position.set(6, 12, 5);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.radius = 5;
  sunLight.shadow.bias = -0.0004;
  sunLight.shadow.normalBias = 0.02;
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

  actors.platform1 = new THREE.Group();
  actors.platform1.add(makePlatformPedestal(), buildThreshingFloor());
  scene.add(actors.platform1);

  actors.idleGroup = scatterIdleApples();
  scene.add(actors.idleGroup);

  // The same two people act in both scenes.
  actors.owner = makePerson("owner");
  actors.finder = makePerson("finder");
  actors.basket = makeBasket();
  scene.add(actors.owner, actors.finder, actors.basket);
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

function updatePauseButton() {
  pauseBtn.disabled = !playing;
  pauseBtn.classList.toggle("active", paused && playing);
  pauseBtn.setAttribute("aria-pressed", String(paused && playing));
  pauseBtn.textContent = paused && playing ? "Resume" : "Pause";
  if (playing) playBtn.textContent = paused ? "Paused" : "Playing";
}

function resetTirutzActors() {
  actors.wagon.visible = false;
  actors.threshStick.visible = false;
  setStandingWheatIdle();
  [...actors.takenGrain, ...actors.leftGrain].forEach((clump) => {
    clump.position.copy(clump.userData.home);
    clump.scale.setScalar(clump.userData.baseScale ?? 1);
  });
  setWagonGrainCount(0);
  lastWagonX = WAGON_IN[0].x;
  lastWagonZ = WAGON_IN[0].z;
}

function resetStory(opts = {}) {
  playing = false;
  paused = false;
  storyTime = 0;
  thoughtSpec = null;
  wholeCase = false;
  setHolding(false);
  setVerdict(null);
  bridgeCard.hidden = true;
  hideCaption();
  thought.hidden = true;
  playBtn.disabled = false;
  playBtn.textContent = "Play";
  updatePauseButton();
  setIdleApples(true, 1);
  hidePeople();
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
  if (playing && !holding) return;
  setHolding(false);
  setVerdict(null);
  playing = true;
  paused = false;
  storyTime = 0;
  userZoomed = false;
  thoughtSpec = null;
  hideCaption();
  playBtn.disabled = true;
  updatePauseButton();
  goToNormalCamera(false);
}

function showCaption() {
  proofText.hidden = activePlatform !== 1;
  answerText.hidden = activePlatform !== 2;
  caption.hidden = false;
}

// verdict: "wrong" greys the scene and stamps it, "right" adds the check, null clears both.
function setVerdict(verdict) {
  wrongStamp.hidden = verdict !== "wrong";
  rightStamp.hidden = verdict !== "right";
  canvas.classList.toggle("rejected", verdict === "wrong");
}

function setHolding(on) {
  holding = on;
  tirutzBtn.classList.toggle("next", on);
  if (on) {
    playBtn.disabled = false;
    playBtn.textContent = "Replay";
    pauseBtn.disabled = true;
  }
}

function toggleStopAfterProof() {
  stopAfterProof = !stopAfterProof;
  stopBtn.classList.toggle("active", stopAfterProof);
  stopBtn.setAttribute("aria-pressed", String(stopAfterProof));
  stopBtn.textContent = stopAfterProof ? "■ Stop after scene 1 On" : "■ Stop after scene 1";
}

function hideCaption() {
  caption.hidden = true;
}

function projectAbove(person, height, out) {
  out.copy(person.position);
  out.y += height * person.userData.tall;
  out.project(camera);
  if (out.z > 1) return false;
  out.x = (out.x * 0.5 + 0.5) * window.innerWidth;
  out.y = (-out.y * 0.5 + 0.5) * window.innerHeight;
  return true;
}

function updateOverlays() {
  [[actors.owner, ownerTag], [actors.finder, finderTag]].forEach(([person, tag]) => {
    const shown = playing && person.visible && projectAbove(person, 1.78, tmpThought);
    tag.hidden = !shown;
    if (shown) tag.style.transform = `translate(${tmpThought.x}px, ${tmpThought.y}px) translate(-50%, -100%)`;
  });

  if (!thoughtSpec || !playing || !projectAbove(thoughtSpec.person, 1.78, tmpThought)) {
    thought.hidden = true;
    return;
  }
  const picture = thoughtSpec.kind === "basket";
  thought.classList.toggle("picture", picture);
  if (!picture && thoughtText.textContent !== thoughtSpec.text) thoughtText.textContent = thoughtSpec.text;
  thought.hidden = false;
  // Keep the whole bubble on screen, clear of the title bar.
  const half = thought.offsetWidth / 2 + 12;
  const x = Math.min(window.innerWidth - half, Math.max(half, tmpThought.x));
  const y = Math.max(thought.offsetHeight + 140, tmpThought.y);
  thought.style.left = `${x}px`;
  thought.style.top = `${y}px`;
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
    clump.scale.setScalar(Math.max(0.08, grainU) * (clump.userData.baseScale ?? 1));
    clump.position.copy(clump.userData.home);
  });
}

function showAllGrain() {
  actors.standingWheat.visible = false;
  [...actors.takenGrain, ...actors.leftGrain].forEach((clump) => {
    clump.visible = true;
    clump.scale.setScalar(clump.userData.baseScale ?? 1);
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
    clump.scale.setScalar(clump.userData.baseScale ?? 1);
    clump.position.copy(clump.userData.home);
  });
}

function setWagonGrainCount(count) {
  (actors.wagonGrain || []).forEach((clump, i) => {
    clump.visible = i < count;
  });
}

const spilledApples = () => storyApples.slice(KEPT_APPLES);

function slotWorld(apple, out) {
  return actors.basket.localToWorld(out.copy(apple.userData.slot));
}

// The basket rides on the owner's back. extraTilt tips its mouth backward.
function carryBasket(owner, extraTilt = 0) {
  const d = owner.userData;
  d.straps.visible = true;
  setLimb(d.armL, 0.35, 2.0, 0.2);
  setLimb(d.armR, 0.35, 2.0, 0.2);
  const basket = actors.basket;
  basket.visible = true;
  basket.rotation.order = "YXZ";
  basket.rotation.set(0.08 + extraTilt, owner.rotation.y, 0);
  basket.position.copy(owner.localToWorld(tmpHold.set(0, 0.72 + d.rig.position.y, 0.55)));
  basket.updateMatrixWorld();
}

function showApplesInBasket(apples) {
  apples.forEach((apple) => {
    apple.visible = true;
    slotWorld(apple, apple.position);
    apple.rotation.set(0.2, apple.userData.slot.x * 9, 0.15);
  });
}

function showSpilledApples() {
  spilledApples().forEach((apple, i) => {
    apple.visible = true;
    apple.position.copy(apple.userData.spill);
    apple.rotation.set(0, i * 1.3, 0);
  });
}

// Moves items one by one from the ground into the finder's shoulder bag.
function gatherIntoBag(finder, items, homeKey, u) {
  finder.updateMatrixWorld(true);
  finder.userData.bag.getWorldPosition(tmpB);
  let gathered = 0;
  const step = 0.72 / items.length;
  items.forEach((item, i) => {
    const k = clamp01((u - i * step) / 0.26);
    const e = smooth01(k);
    item.visible = k < 1;
    item.position.lerpVectors(item.userData[homeKey], tmpB, e);
    item.position.y += Math.sin(e * Math.PI) * 0.3;
    item.scale.setScalar((item.userData.baseScale ?? 1) * (1 - 0.6 * smooth01((k - 0.55) / 0.45)));
    gathered += k;
  });
  setBagFill(finder, gathered / items.length);
}

function setBagFill(finder, fill) {
  finder.userData.bag.scale.set(0.8 + fill * 0.55, 0.8 + fill * 0.45, 0.8 + fill * 0.5);
}

function finderPicksUp(finder, s, start, end) {
  const amount = smooth01((s - start) / 0.45) * smooth01((end - s) / 0.45);
  crouch(finder, amount, Math.sin((s - start) * 7) * 0.5 + 0.5);
}

function setActivePlatform(n) {
  actors.platform1.visible = true;
  if (n === 2) revealPlatform2();
  activePlatform = n;
  updateTirutzButton();
}

// The proof has just been rejected: loop it, hold it, or carry on into the answer.
function finishProof() {
  if (stopAfterProof && repeating) {
    storyTime = 0;
    setVerdict(null);
    hideCaption();
  } else if (stopAfterProof) {
    storyTime = PROOF.end;
    if (!holding) setHolding(true);
  } else {
    bridgeToAnswer();
  }
}

// Glides from the rejected proof to the threshing floor while Rav Ukva bar Hama's words show.
function bridgeToAnswer() {
  setHolding(false);
  setVerdict(null);
  hideCaption();
  hidePeople();
  thoughtSpec = null;
  paused = false;
  wholeCase = true;
  userZoomed = false;
  setActivePlatform(2);
  resetTirutzActors();
  storyTime = -BRIDGE_SECONDS;
  bridgeCard.hidden = false;
  playBtn.disabled = true;
  updatePauseButton();
  const shot = shotAt(0);
  const target = new THREE.Vector3(shot.x, shot.y, shot.z);
  const angle = tmpA.copy(NORMAL_CAM_POS).sub(NORMAL_CAM_TARGET).setLength(shot.distance);
  startCamTween(target.clone().add(angle), target, BRIDGE_SECONDS);
}

function finishAnswer() {
  const again = repeating;
  const fromStart = wholeCase;
  if (!again) {
    resetStory({ keepCamera: true });
    if (fromStart) {
      setActivePlatform(1);
      setIdleApples(true, 1);
    }
    goToTopCamera(false);
    return;
  }
  resetStory({ keepCamera: true });
  if (fromStart) setActivePlatform(1);
  startStory();
}

function hidePeople() {
  [actors.owner, actors.finder].forEach((person) => {
    person.visible = false;
    resetPose(person);
  });
  actors.basket.visible = false;
  storyApples.forEach((apple) => {
    apple.visible = false;
    apple.scale.setScalar(apple.userData.baseScale);
  });
}

// Scene 1, the proof: the owner doesn't know the pile fell.
const PROOF = { ownerIn: 0.7, stumble: 5.6, ownerOut: 7.1, empty: 12.4, finderIn: 13.0, find: 17.4, gather: 19.4, leave: 23.6, reject: 25.5, gone: 28.0, end: 31.5 };
const BRIDGE_SECONDS = 3.6;

function applyStory(now) {
  const T = PROOF;
  if (now >= T.end) {
    finishProof();
    if (activePlatform === 2) return;
  }
  // From the rejection on, the scene stays frozen on the finder leaving with the apples.
  const rejected = now >= T.reject && (now < T.end || holding);
  const s = Math.min(rejected ? T.reject : now, storyTime);
  setVerdict(rejected ? "wrong" : null);
  const { owner, finder } = actors;
  hidePeople();
  thoughtSpec = null;

  if (s < T.ownerIn) {
    setIdleApples(true, Math.max(0.001, 1 - s / T.ownerIn));
    hideCaption();
    return;
  }
  setIdleApples(false, 1);
  if (s >= T.gather) showCaption();
  else hideCaption();

  if (s < T.stumble) {
    owner.visible = true;
    walkAlong(owner, OWNER_IN, (s - T.ownerIn) / (T.stumble - T.ownerIn));
    carryBasket(owner);
    showApplesInBasket(storyApples);
  } else if (s < T.ownerOut) {
    const u = (s - T.stumble) / (T.ownerOut - T.stumble);
    owner.visible = true;
    walkAlong(owner, OWNER_STUMBLE, u);
    const jolt = Math.sin(clamp01(u / 0.65) * Math.PI);
    owner.userData.torso.rotation.x = -0.05 - jolt * 0.3;
    carryBasket(owner, jolt * 0.75);
    showApplesInBasket(storyApples.slice(0, KEPT_APPLES));
    spilledApples().forEach((apple, i) => {
      const k = clamp01((u - 0.12 - i * 0.035) / 0.5);
      const from = slotWorld(apple, tmpA);
      const to = apple.userData.spill;
      apple.visible = true;
      apple.position.lerpVectors(from, to, 1 - (1 - k) * (1 - k));
      const drop = clamp01(k / 0.7);
      const bounce = k > 0.7 ? Math.sin(((k - 0.7) / 0.3) * Math.PI) * 0.07 : 0;
      apple.position.y = THREE.MathUtils.lerp(from.y, GROUND_Y, drop * drop) + bounce;
      apple.rotation.set((1 - k) * 5, i * 1.3, (1 - k) * 3);
    });
  } else if (s < T.empty) {
    const u = (s - T.ownerOut) / (T.empty - T.ownerOut);
    owner.visible = true;
    walkAlong(owner, OWNER_OUT, u);
    carryBasket(owner);
    showApplesInBasket(storyApples.slice(0, KEPT_APPLES));
    showSpilledApples();
    if (u > 0.04 && u < 0.86) thoughtSpec = { person: owner, kind: "basket" };
  } else if (s < T.finderIn) {
    showSpilledApples();
  } else if (s < T.find) {
    finder.visible = true;
    walkAlong(finder, FINDER_IN, (s - T.finderIn) / (T.find - T.finderIn));
    showSpilledApples();
  } else if (s < T.gather) {
    finder.visible = true;
    standAt(finder, FINDER_IN);
    turnToward(finder, APPLE_LOOK, (s - T.find) / 0.5);
    finder.userData.head.rotation.x = -0.35 * smooth01((s - T.find) / 0.5);
    idleBreath(finder, s);
    showSpilledApples();
    if (s > T.find + 0.35) thoughtSpec = { person: finder, kind: "text", text: KEEP_IT };
  } else if (s < T.leave) {
    finder.visible = true;
    standAt(finder, FINDER_IN);
    turnToward(finder, APPLE_LOOK, 1);
    finderPicksUp(finder, s, T.gather, T.leave);
    gatherIntoBag(finder, spilledApples(), "spill", (s - T.gather - 0.3) / (T.leave - T.gather - 0.6));
    thoughtSpec = { person: finder, kind: "text", text: KEEP_IT };
  } else if (s < T.gone) {
    const turn = 0.6;
    finder.visible = true;
    finderLeaves(finder, FINDER_OUT, APPLE_LOOK, s - T.leave, turn, T.gone - T.leave);
    if (!rejected) thoughtSpec = { person: finder, kind: "text", text: KEEP_IT };
  }
}

function finderLeaves(finder, path, look, elapsed, turn, total) {
  if (elapsed < turn) {
    standAt(finder, path, false);
    const away = tmpThought.copy(path[1]);
    finder.rotation.y = yawToward(finder, look);
    turnToward(finder, away, elapsed / turn);
  } else {
    walkAlong(finder, path, (elapsed - turn) / (total - turn));
  }
  setBagFill(finder, 1);
}

// Scene 2, the answer: the owner sees the leftover grain and leaves it knowingly.
const ANSWER = {
  wagonIn: 0.45, dismount: 5.0, toWheat: 5.7, thresh: 6.4, gather: 10.0, load: 11.3, lookBack: 13.0,
  mount: 16.8, wagonOut: 17.6, empty: 22.4, finderIn: 23.0, find: 27.4, pick: 29.4, leave: 33.6, gone: 38.0, end: 51,
};
const WAGON_IN = [
  p2(-10.5, GROUND_Y, 0.9),
  p2(-6.4, GROUND_Y, 1.3),
  p2(-2.6, GROUND_Y, 2.5),
  p2(0.9, GROUND_Y, 2.75),
  p2(2.75, GROUND_Y, 1.7),
  p2(3.0, GROUND_Y, 0.35),
];
const WAGON_OUT = [
  p2(3.0, GROUND_Y, 0.35),
  p2(2.85, GROUND_Y, -0.9),
  p2(1.95, GROUND_Y, -2.7),
  p2(1.6, GROUND_Y, -5.0),
  p2(1.6, GROUND_Y, -10.5),
];
const OWNER_TO_WHEAT = [
  p2(2.05, GROUND_Y, 0.85),
  p2(1.85, GROUND_Y, 0.75),
  p2(1.62, GROUND_Y, 0.6),
];
const OWNER_TO_WAGON = [
  p2(1.62, GROUND_Y, 0.6),
  p2(1.85, GROUND_Y, 0.75),
  p2(2.05, GROUND_Y, 0.85),
];
const GRAIN_FINDER_IN = [
  p2(8.8, GROUND_Y, -1.35),
  p2(5.6, GROUND_Y, -1.0),
  p2(3.2, GROUND_Y, 0.0),
  p2(1.35, GROUND_Y, 0.35),
];
const GRAIN_FINDER_OUT = [...GRAIN_FINDER_IN].reverse();
const WHEAT_LOOK = p2(0.05, GROUND_Y, 0.0);
const WAGON_LOOK = p2(3.0, GROUND_Y, 0.8);

function rideWagon(person, wagon) {
  tmpHold.set(0, 0.68, -0.22).applyAxisAngle(Y_AXIS, wagon.rotation.y);
  person.position.copy(wagon.position).add(tmpHold);
  person.rotation.y = wagon.rotation.y;
  // Hands forward on the reins.
  setLimb(person.userData.armL, 0.75, 0.6, 0.02);
  setLimb(person.userData.armR, 0.75, 0.6, 0.02);
}

// strike: 0 = stick raised, 1 = stick on the wheat, null = carried upright.
function holdThreshStick(person, strike = null) {
  const d = person.userData;
  const stick = actors.threshStick;
  let tilt = -0.12;
  if (strike === null) {
    setLimb(d.armR, 0.5, 0.8, 0.2);
  } else {
    setLimb(d.armR, THREE.MathUtils.lerp(2.3, 0.85, strike), 0.35, 0.05);
    setLimb(d.armL, THREE.MathUtils.lerp(2.1, 0.8, strike), 0.5, -0.12);
    d.torso.rotation.x = THREE.MathUtils.lerp(0.06, -0.42, strike);
    tilt = THREE.MathUtils.lerp(0.35, -1.72, strike);
  }
  person.updateMatrixWorld(true);
  d.armR.userData.hand.getWorldPosition(tmpHold);
  stick.visible = true;
  stick.rotation.order = "YXZ";
  stick.rotation.set(tilt, person.rotation.y, 0);
  stick.position.set(0, -0.35, 0).applyEuler(stick.rotation).add(tmpHold);
  if (strike === null) stick.position.y = Math.max(person.position.y, stick.position.y);
}

function applyTirutzStory(s) {
  const T = ANSWER;
  bridgeCard.hidden = !wholeCase || s > 2.4;
  setVerdict(s >= T.leave + 1 ? "right" : null);
  const { wagon, owner, finder } = actors;
  hidePeople();
  wagon.visible = false;
  actors.threshStick.visible = false;
  setWagonGrainCount(0);
  thoughtSpec = null;

  if (s < T.wagonIn) {
    setStandingWheatIdle();
    lastWagonX = WAGON_IN[0].x;
    lastWagonZ = WAGON_IN[0].z;
    hideCaption();
    return;
  }
  if (s >= T.leave) showCaption();
  else hideCaption();

  // Props first: wheat, loose grain and wagon.
  if (s < T.thresh) setStandingWheatIdle();
  else if (s < T.gather) setWheatThresh((s - T.thresh) / (T.gather - T.thresh));
  else if (s < T.load) showAllGrain();
  else showLeftGrainOnly();

  if (s < T.empty) {
    wagon.visible = true;
    if (s < T.dismount) followPath(wagon, WAGON_IN, 1 - Math.pow(1 - (s - T.wagonIn) / (T.dismount - T.wagonIn), 1.35));
    else if (s < T.wagonOut) followPath(wagon, WAGON_IN, 1);
    else followPath(wagon, WAGON_OUT, Math.pow((s - T.wagonOut) / (T.empty - T.wagonOut), 1.3));
    animateWagon(s < T.dismount || s >= T.wagonOut, s);
    owner.visible = true;
  }

  if (s < T.dismount) {
    rideWagon(owner, wagon);
  } else if (s < T.toWheat) {
    rideWagon(owner, wagon);
    stepBetween(owner, OWNER_TO_WHEAT[0], (s - T.dismount) / (T.toWheat - T.dismount));
  } else if (s < T.thresh) {
    walkAlong(owner, OWNER_TO_WHEAT, (s - T.toWheat) / (T.thresh - T.toWheat));
    holdThreshStick(owner);
  } else if (s < T.gather) {
    standAt(owner, OWNER_TO_WHEAT);
    turnToward(owner, WHEAT_LOOK, 1);
    const beat = ((s - T.thresh) * 1.4) % 1;
    holdThreshStick(owner, beat < 0.6 ? 1 - smooth01(beat / 0.6) : Math.pow((beat - 0.6) / 0.4, 2));
  } else if (s < T.load) {
    const u = (s - T.gather) / (T.load - T.gather);
    standAt(owner, OWNER_TO_WHEAT);
    turnToward(owner, WHEAT_LOOK, 1);
    owner.userData.torso.rotation.x = -0.5 * Math.sin(u * Math.PI);
    setLimb(owner.userData.armL, 1.1, 0.5, -0.05);
    setLimb(owner.userData.armR, 1.1, 0.5, -0.05);
    armfulPoint(owner, tmpB);
    actors.takenGrain.forEach((clump, i) => {
      const k = smooth01((u - i * 0.06) / 0.5);
      clump.position.lerpVectors(clump.userData.home, tmpB, k);
      clump.position.y += Math.sin(k * Math.PI) * 0.25;
    });
  } else if (s < T.lookBack) {
    const u = (s - T.load) / (T.lookBack - T.load);
    walkAlong(owner, OWNER_TO_WAGON, u / 0.4);
    if (u > 0.4) turnToward(owner, WAGON_LOOK, (u - 0.4) / 0.15);
    setLimb(owner.userData.armL, 1.1, 0.5, -0.05);
    setLimb(owner.userData.armR, 1.1, 0.5, -0.05);
    armfulPoint(owner, tmpA);
    tmpB.copy(wagon.position);
    tmpB.y += 0.9;
    let loaded = 0;
    actors.takenGrain.forEach((clump, i) => {
      const k = clamp01((u - 0.5 - i * 0.03) / 0.28);
      clump.visible = k < 1;
      if (k >= 1) loaded += 1;
      clump.position.lerpVectors(tmpA, tmpB, k);
      clump.position.y += Math.sin(k * Math.PI) * 0.35;
    });
    setWagonGrainCount(loaded);
  } else if (s < T.mount) {
    // The deliberate beat: turn back, see what is left, wave it off.
    const e = s - T.lookBack;
    standAt(owner, OWNER_TO_WAGON);
    owner.rotation.y = yawToward(owner, WAGON_LOOK);
    turnToward(owner, WHEAT_LOOK, e / 0.7);
    if (e > 3.2) turnToward(owner, WAGON_LOOK, (e - 3.2) / 0.6);
    owner.userData.head.rotation.x = -0.3 * smooth01(e / 0.7) * smooth01((3.4 - e) / 0.4);
    idleBreath(owner, s);
    const wave = smooth01((e - 1.5) / 0.35) * smooth01((3.1 - e) / 0.35);
    setLimb(owner.userData.armR, 0.04 + wave * 1.25, 0.18 + wave * (0.45 + Math.sin(e * 9) * 0.3), 0.14 + wave * 0.15);
    setWagonGrainCount(actors.wagonGrain.length);
    if (e > 0.5) thoughtSpec = { person: owner, kind: "text", text: LEAVE_IT };
  } else if (s < T.empty) {
    rideWagon(owner, wagon);
    if (s < T.wagonOut) stepBetween(owner, OWNER_TO_WAGON[2], 1 - (s - T.mount) / (T.wagonOut - T.mount));
    setWagonGrainCount(actors.wagonGrain.length);
    if (s < T.wagonOut + 2.2) thoughtSpec = { person: owner, kind: "text", text: LEAVE_IT };
  } else if (s < T.finderIn) {
    // Nobody here: only the grain that was left.
  } else if (s < T.find) {
    finder.visible = true;
    walkAlong(finder, GRAIN_FINDER_IN, (s - T.finderIn) / (T.find - T.finderIn));
  } else if (s < T.pick) {
    finder.visible = true;
    standAt(finder, GRAIN_FINDER_IN);
    turnToward(finder, WHEAT_LOOK, (s - T.find) / 0.5);
    finder.userData.head.rotation.x = -0.35 * smooth01((s - T.find) / 0.5);
    idleBreath(finder, s);
    if (s > T.find + 0.35) thoughtSpec = { person: finder, kind: "text", text: KEEP_IT };
  } else if (s < T.leave) {
    finder.visible = true;
    standAt(finder, GRAIN_FINDER_IN);
    turnToward(finder, WHEAT_LOOK, 1);
    finderPicksUp(finder, s, T.pick, T.leave);
    gatherIntoBag(finder, actors.leftGrain, "home", (s - T.pick - 0.3) / (T.leave - T.pick - 0.6));
    thoughtSpec = { person: finder, kind: "text", text: KEEP_IT };
  } else {
    actors.leftGrain.forEach((clump) => {
      clump.visible = false;
    });
    if (s < T.gone) {
      finder.visible = true;
      finderLeaves(finder, GRAIN_FINDER_OUT, WHEAT_LOOK, s - T.leave, 0.6, T.gone - T.leave);
      if (s < T.gone - 0.9) thoughtSpec = { person: finder, kind: "text", text: KEEP_IT };
    } else if (s >= T.end) {
      finishAnswer();
    }
  }
}

function armfulPoint(person, out) {
  return person.localToWorld(out.set(0, 0.85, -0.42));
}

// Blends from the current (wagon) spot down to a point on the ground.
function stepBetween(person, ground, u) {
  const k = smooth01(u);
  tmpA.copy(person.position);
  person.position.lerpVectors(tmpA, ground, k);
  person.position.y += Math.sin(k * Math.PI) * 0.12;
  strideLegs(person, k * 1.2, Math.sin(k * Math.PI));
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
  if (activePlatform === 2) applyTirutzStory(storyTime);
  else applyStory(storyTime);
}

// Camera focus over story time: [seconds, x, y, z, distance]. The camera slides with the
// focus, so a viewer who orbits keeps their own angle.
const PROOF_SHOTS = [
  [0.7, -1.6, 1.30, 0.7, 8.6],
  [3.4, -0.6, 1.30, 0.6, 7.8],
  [5.4, 0.9, 1.30, 0.4, 6.6],
  [7.2, 1.2, 1.50, 0.1, 6.8],
  [9.6, 1.2, 1.75, -1.5, 8.2],
  [11.6, 1.1, 1.80, -1.8, 8.8],
  [13.4, 1.9, 1.30, 0.3, 7.4],
  [17.2, 1.2, 1.30, 0.5, 6.2],
  [23.6, 1.2, 1.30, 0.5, 6.0],
  [25.5, 2.6, 1.30, 0.1, 7.4],
];
const ANSWER_SHOTS = [
  [0.45, -1.4, 1.30, 0.9, 9.2],
  [4.8, 1.3, 1.30, 0.5, 7.6],
  [7.0, 1.0, 1.30, 0.3, 6.6],
  [12.8, 1.4, 1.30, 0.4, 6.6],
  [14.0, 1.2, 1.40, 0.4, 6.2],
  [16.8, 1.4, 1.60, 0.2, 7.2],
  [19.4, 1.3, 2.00, -1.0, 8.8],
  [21.4, 1.3, 1.70, -1.4, 8.8],
  [23.6, 1.7, 1.30, 0.2, 7.6],
  [27.2, 0.9, 1.30, 0.2, 6.2],
  [33.6, 0.9, 1.30, 0.2, 6.0],
  [37.0, 1.4, 1.30, 0.0, 8.2],
];

function shotAt(s) {
  const shots = activePlatform === 2 ? ANSWER_SHOTS : PROOF_SHOTS;
  let i = shots.findIndex((shot) => shot[0] > s);
  if (i < 0) i = shots.length;
  const a = shots[Math.max(0, i - 1)];
  const b = shots[Math.min(shots.length - 1, i)];
  const k = b[0] > a[0] ? smooth01((s - a[0]) / (b[0] - a[0])) : 0;
  const v = a.map((n, j) => THREE.MathUtils.lerp(n, b[j], k));
  // Stand further back on tall, narrow screens.
  const fit = Math.min(1.7, Math.max(1, 1.35 / camera.aspect));
  return { x: v[1] + platformOriginX(), y: v[2], z: v[3], distance: v[4] * fit };
}

function followAction(dt, snap = false) {
  if (!playing || (paused && !snap)) return;
  const shot = shotAt(storyTime);
  const k = snap ? 1 : 1 - Math.exp(-dt * 2.4);
  tmpA.set(shot.x, shot.y, shot.z).sub(controls.target).multiplyScalar(k);
  controls.target.add(tmpA);
  camera.position.add(tmpA);
  if (userZoomed) return;
  tmpA.copy(camera.position).sub(controls.target);
  const distance = tmpA.length();
  tmpA.setLength(THREE.MathUtils.lerp(distance, shot.distance, k));
  camera.position.copy(controls.target).add(tmpA);
}

function tick() {
  const dt = Math.min(0.05, clock.getDelta());
  const t = clock.elapsedTime;
  updateStory(dt, t);
  if (camTween) {
    if (!(paused && wholeCase)) updateCamTween(dt);
    aimSunAtActivePlatform(THREE.MathUtils.clamp(controls.target.x, 0, PLATFORM2_X));
  } else {
    aimSunAtActivePlatform();
    followAction(dt);
    controls.update();
    // Once the camera settles, only the scene being viewed is drawn.
    actors.platform1.visible = activePlatform === 1;
    actors.platform2.visible = activePlatform === 2;
  }
  sky.position.set(camera.position.x, 0, camera.position.z);
  updateOverlays();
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

function aimSunAtActivePlatform(ox = platformOriginX()) {
  if (!sunLight) return;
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
  if (holding) {
    bridgeToAnswer();
    return;
  }
  actors.platform1.visible = true;
  resetStory({ keepCamera: true });
  if (activePlatform === 1) {
    revealPlatform2();
    activePlatform = 2;
  } else {
    activePlatform = 1;
    setIdleApples(true, 1);
  }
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

  camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 220);
  buildWorld();

  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.48;
  controls.minDistance = 2.4;
  controls.maxDistance = 22;
  controls.target.set(0.0, 0.35, 0.0);
  // Once the viewer zooms, stop adjusting distance for them until the next Play.
  canvas.addEventListener("wheel", () => { userZoomed = true; }, { passive: true });
  canvas.addEventListener("touchmove", (event) => { if (event.touches.length > 1) userZoomed = true; }, { passive: true });
  placeStartCamera();

  playBtn.addEventListener("click", startStory);
  pauseBtn.addEventListener("click", togglePause);
  repeatBtn.addEventListener("click", toggleRepeat);
  tirutzBtn.addEventListener("click", switchPlatform);
  stopBtn.addEventListener("click", toggleStopAfterProof);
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
    followAction(0, true);
  }
  updatePauseButton();

  window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  window.__dierama = {
    seek(seconds) {
      if (!playing) startStory();
      camTween = null;
      storyTime = seconds;
      updateStory(0, seconds);
      goToNormalCamera(true);
      followAction(0, true);
      paused = true;
      updatePauseButton();
    },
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
        ownerVisible: actors.owner.visible,
        ownerPos: actors.owner.position.toArray(),
        finderVisible: actors.finder.visible,
        finderPos: actors.finder.position.toArray(),
        basketVisible: actors.basket.visible,
        basketPos: actors.basket.position.toArray(),
        applesVisible: storyApples.filter((apple) => apple.visible).length,
        appleY: storyApples.map((apple) => Number(apple.position.y.toFixed(3))),
        activePlatform,
        holding,
        wholeCase,
        verdict: wrongStamp.hidden ? (rightStamp.hidden ? null : "right") : "wrong",
        bridgeVisible: !bridgeCard.hidden,
        platform2Revealed,
        thoughtKind: thoughtSpec?.kind ?? null,
        wagonVisible: Boolean(actors.wagon?.visible),
        wagonPos: actors.wagon ? actors.wagon.position.toArray().map((n) => Number(n.toFixed(3))) : null,
        wagonRotY: actors.wagon ? Number(actors.wagon.rotation.y.toFixed(3)) : null,
        wheatVisible: Boolean(actors.standingWheat?.visible),
        leftGrainVisible: (actors.leftGrain || []).filter((clump) => clump.visible).length,
        takenGrainVisible: (actors.takenGrain || []).filter((clump) => clump.visible).length,
        wagonGrainVisible: (actors.wagonGrain || []).filter((clump) => clump.visible).length,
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
