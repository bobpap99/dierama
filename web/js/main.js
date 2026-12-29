import * as THREE from "three";
import { OrbitControls } from "../vendor/OrbitControls.js";

const canvas = document.getElementById("stage");
const errorBox = document.getElementById("error");
const caption = document.getElementById("caption");
const playBtn = document.getElementById("playBtn");
const repeatBtn = document.getElementById("repeatBtn");

const GROUND_Y = 0.26;
const APPLE_COLORS = [0xa51d16, 0x8e1612, 0xb42318, 0x6f9a32, 0x8fb83a, 0xc4b24a, 0xa51d16, 0x5e8a28];

const clock = new THREE.Clock();
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpHold = new THREE.Vector3();

let renderer, scene, camera, controls;
let playing = false;
let repeating = false;
let paused = false;
let storyTime = 0;
let captionShown = false;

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

function applePoints(scale) {
  const raw = [
    [0.022, 0.0],
    [0.078, 0.02],
    [0.148, 0.08],
    [0.186, 0.18],
    [0.178, 0.30],
    [0.148, 0.40],
    [0.102, 0.465],
    [0.052, 0.495],
    [0.026, 0.458],
    [0.016, 0.422],
  ];
  return raw.map(([x, y]) => new THREE.Vector2(x * scale, y * scale));
}

function makeApple(color, scale = 1) {
  const g = new THREE.Group();
  const skin = mat(color, { roughness: 0.34, emissive: color, emissiveIntensity: 0.06 });
  const body = mesh(new THREE.LatheGeometry(applePoints(scale), 18), skin, 0, 0, 0);
  const blushColor = color === 0x7a9a2e || color === 0x6f8f28 || color === 0xa8b83a || color === 0xd4c04a ? 0xe7d36a : 0xe2b24a;
  const blush = mesh(
    new THREE.SphereGeometry(0.07 * scale, 10, 8),
    mat(blushColor, { roughness: 0.4 }),
    0.085 * scale,
    0.24 * scale,
    0.07 * scale,
    false
  );
  blush.scale.set(1.05, 0.9, 0.42);
  const stem = mesh(
    new THREE.CylinderGeometry(0.012 * scale, 0.02 * scale, 0.18 * scale, 6),
    mat(0x4a2e18, { roughness: 0.72 }),
    0.004 * scale,
    0.50 * scale,
    0
  );
  stem.rotation.z = 0.18;
  const leaf = mesh(
    new THREE.SphereGeometry(0.07 * scale, 8, 6),
    mat(0x3f7d32, { roughness: 0.68 }),
    0.075 * scale,
    0.55 * scale,
    0.01 * scale
  );
  leaf.scale.set(1.9, 0.2, 0.7);
  leaf.rotation.z = -0.55;
  g.add(body, blush, stem, leaf);
  g.userData.radius = 0.2 * scale;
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
  let s = 21;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  const spots = [];
  for (let i = 0; i < 28; i++) {
    const x = (rand() - 0.5) * 4.2;
    const z = (rand() - 0.5) * 3.0;
    if (spots.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < 0.2)) {
      i--;
      continue;
    }
    spots.push({ x, z });
    const apple = makeApple(APPLE_COLORS[i % APPLE_COLORS.length], 1.18 + rand() * 0.22);
    apple.position.set(x, GROUND_Y, z);
    apple.rotation.y = rand() * Math.PI * 2;
    apple.userData.spin = (rand() - 0.5) * 0.12;
    group.add(apple);
    idleApples.push(apple);
  }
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

function buildWorld() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0xc9955a);
  scene.fog = new THREE.Fog(0xc9955a, 16, 30);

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
  const ground = mesh(new THREE.CircleGeometry(6.6, 64), mat(0xc2a066, { roughness: 0.92 }), 0, 0.255, 0, false);
  ground.rotation.x = -Math.PI / 2;
  scene.add(base, rim, earth, ground);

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
    apple.scale.setScalar(scale);
  });
}

function resetArms(person) {
  person.userData.holding = false;
  person.userData.armL.rotation.set(0, 0, 0.22);
  person.userData.armR.rotation.set(0, 0, -0.22);
}

function resetStory() {
  playing = false;
  storyTime = 0;
  captionShown = false;
  caption.hidden = true;
  playBtn.disabled = false;
  playBtn.textContent = "Play";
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
    apple.scale.setScalar(1);
  });
}

function toggleRepeat() {
  repeating = !repeating;
  repeatBtn.classList.toggle("active", repeating);
  repeatBtn.setAttribute("aria-pressed", String(repeating));
  repeatBtn.textContent = repeating ? "↻ Repeat On" : "↻ Repeat";
}

function startStory() {
  if (playing) return;
  playing = true;
  storyTime = 0;
  captionShown = false;
  caption.hidden = true;
  playBtn.disabled = true;
  playBtn.textContent = "Playing";
}

function showCaption() {
  captionShown = true;
  caption.hidden = false;
}

function hideCaption() {
  captionShown = false;
  caption.hidden = true;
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
  applyStory(storyTime, t);
}

function tick() {
  const dt = Math.min(0.05, clock.getDelta());
  const t = clock.elapsedTime;
  updateStory(dt, t);
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(tick);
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

  camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 50);
  camera.position.set(3.55, 2.75, 5.05);
  buildWorld();

  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.48;
  controls.minDistance = 2.4;
  controls.maxDistance = 14;
  controls.target.set(1.45, 0.52, 0.42);

  playBtn.addEventListener("click", startStory);
  repeatBtn.addEventListener("click", toggleRepeat);
  resetStory();

  const params = new URLSearchParams(location.search);
  paused = params.get("pause") === "1";
  if (params.get("autoplay") === "1") startStory();
  const startT = Number(params.get("t"));
  if (Number.isFinite(startT) && startT > 0) {
    if (!playing) startStory();
    storyTime = startT;
    updateStory(0, startT);
  }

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
