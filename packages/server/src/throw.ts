// Rollhouse dice throw: simulated once on the server with rigid-body physics, then sent to every seat so the whole
// table watches the same tumble. The dice values come from the table's RNG; the path is only the look of the throw
// (the client turns each die model so the rolled number is the face that ends up on top).
import * as CANNON from 'cannon-es';
import { THROW_TABLE, type ThrowPath } from '@paper-moon/rules';

const FACES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;
const FPS = 30;
const STEP = 1 / 120;

/** Which box face points up, and how flat the die lies (1 = perfectly flat). */
export function upFace(q: { x: number; y: number; z: number; w: number }) {
  let best = -2, idx = 0;
  FACES.forEach(([x, y, z], i) => {
    // y component of the face normal rotated by q
    const ix = q.w * x + q.y * z - q.z * y, iy = q.w * y + q.z * x - q.x * z, iz = q.w * z + q.x * y - q.y * x, iw = -q.x * x - q.y * y - q.z * z;
    const ry = iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z;
    if (ry > best) { best = ry; idx = i; }
  });
  return { idx, flat: best };
}

/** One attempt. Returns null when the throw breaks a table rule (a die missed the back wall) or ends badly. */
function attempt(rand: () => number): ThrowPath | null {
  const { len: L, wid: W, wall: H } = THROW_TABLE;
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -72, 0) });
  world.broadphase = new CANNON.NaiveBroadphase();
  (world.solver as CANNON.GSSolver).iterations = 16;
  world.allowSleep = true;
  const mDie = new CANNON.Material('die'), mFelt = new CANNON.Material('felt'), mSide = new CANNON.Material('side'), mBack = new CANNON.Material('back');
  world.addContactMaterial(new CANNON.ContactMaterial(mDie, mFelt, { friction: 0.32, restitution: 0.32 }));
  world.addContactMaterial(new CANNON.ContactMaterial(mDie, mSide, { friction: 0.08, restitution: 0.55 }));
  world.addContactMaterial(new CANNON.ContactMaterial(mDie, mBack, { friction: 0.12, restitution: 0.62 }));
  world.addContactMaterial(new CANNON.ContactMaterial(mDie, mDie, { friction: 0.2, restitution: 0.45 }));
  const plane = (mat: CANNON.Material, pos: [number, number, number], axis: [number, number, number] | null, ang: number) => {
    const b = new CANNON.Body({ mass: 0, material: mat, shape: new CANNON.Plane() });
    b.position.set(...pos);
    if (axis) b.quaternion.setFromAxisAngle(new CANNON.Vec3(...axis), ang);
    world.addBody(b);
    return b;
  };
  plane(mFelt, [0, 0, 0], [1, 0, 0], -Math.PI / 2);
  plane(mSide, [-L, 0, 0], [0, 1, 0], Math.PI / 2);
  const back = plane(mBack, [L, 0, 0], [0, 1, 0], -Math.PI / 2);
  plane(mSide, [0, 0, -W], null, 0);
  plane(mSide, [0, 0, W], [0, 1, 0], Math.PI);
  plane(mSide, [0, H + 6, 0], [1, 0, 0], Math.PI / 2); // a lid well above the rail keeps wild throws in the tub

  const hitWall = [false, false];
  const hits: number[] = [];
  const f: number[] = [];
  let frames = 0;
  const vx = 38 + rand() * 8, vy = 4 + rand() * 4, aimZ = (rand() - 0.5) * 7;
  const dice = [0, 1].map(i => {
    const b = new CANNON.Body({ mass: 1, material: mDie, linearDamping: 0.08, angularDamping: 0.12, shape: new CANNON.Box(new CANNON.Vec3(0.5, 0.5, 0.5)) });
    b.position.set(-14.6 + (rand() - 0.5) * 0.6, 4 + i * 0.6, 0.6 - i * 1.2);
    b.quaternion.setFromEuler(rand() * 6.3, rand() * 6.3, rand() * 6.3);
    b.velocity.set(vx + (rand() - 0.5) * 2, vy + (rand() - 0.5) * 1.5, ((aimZ - b.position.z) * vx) / 32 + (rand() - 0.5) * 2);
    b.angularVelocity.set((rand() - 0.5) * 40, (rand() - 0.5) * 40, (rand() - 0.5) * 40);
    b.sleepSpeedLimit = 0.25; b.sleepTimeLimit = 0.25;
    b.addEventListener('collide', (e: { body: CANNON.Body; contact: CANNON.ContactEquation }) => {
      const sp = Math.abs(e.contact.getImpactVelocityAlongNormal());
      if (sp < 1.2) return;
      let kind = 0;
      if (e.body === back) {
        kind = 2; hitWall[i] = true;
        // The rubber diamonds kick the die off at an angle.
        b.velocity.z += (rand() - 0.5) * 4;
        b.angularVelocity.x += (rand() - 0.5) * 30; b.angularVelocity.y += (rand() - 0.5) * 30;
      } else if (e.body.material === mSide) kind = 1;
      else if (e.body.material === mDie) kind = 3;
      hits.push(frames, kind, i, Math.round(Math.min(sp, 60) * 10));
    });
    world.addBody(b);
    return b;
  });
  const record = () => {
    for (const b of dice) f.push(Math.round(b.position.x * 100), Math.round(b.position.y * 100), Math.round(b.position.z * 100),
      Math.round(b.quaternion.x * 1e4), Math.round(b.quaternion.y * 1e4), Math.round(b.quaternion.z * 1e4), Math.round(b.quaternion.w * 1e4));
    frames++;
  };
  record();
  let still = 0;
  const per = Math.round(1 / FPS / STEP);
  for (let s = 1; s <= 7 / STEP; s++) {
    world.step(STEP);
    if (s % per === 0) record();
    const moving = dice.some(b => b.velocity.length() > 0.12 || b.angularVelocity.length() > 0.2);
    still = moving ? 0 : still + 1;
    if (still > 30) break;
  }
  record();
  const ends = dice.map(b => upFace(b.quaternion));
  const ok = hitWall[0] && hitWall[1] && still > 30
    && dice.every(b => b.position.y < 0.56 && Math.abs(b.position.z) < W - 0.6 && Math.abs(b.position.x) < L - 0.6)
    && ends.every(e => e.flat > 0.985)
    && Math.hypot(dice[0].position.x - dice[1].position.x, dice[0].position.z - dice[1].position.z) < 6.5;
  return ok ? { seq: 0, fps: FPS, frames, f, up: [ends[0].idx, ends[1].idx], hits } : null;
}

/** Simulate a throw that follows the table rules: both dice fly down the table, hit the back wall and lie flat. */
export function simulateThrow(seq: number, rand: () => number = Math.random): ThrowPath | null {
  for (let i = 0; i < 80; i++) {
    const p = attempt(rand);
    if (p) { p.seq = seq; return p; }
  }
  return null;
}

/** How long the throw takes to play, in ms (dice in the air until they stop). */
export const throwMs = (p: ThrowPath) => Math.round((p.frames / p.fps) * 1000);
