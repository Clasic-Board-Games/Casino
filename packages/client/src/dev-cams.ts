// Development only (`npm run dev`, open the casino with ?camdemo): stand-in cameras and mic states so the
// camera cards can be laid out and checked without a LiveKit call. Drawn faces, never real people. Seats are
// matched by name (sign in as Cade, and as Mom, Jake or Grandpa in other tabs). ?micoff / ?camoff turn yours off.
// Never bundled in production: main.ts only imports this file inside an import.meta.env.DEV check.
import { dev } from './cams.js';
import aunt from './dev-cams/aunt.svg?url';
import cade from './dev-cams/cade.svg?url';
import grandpa from './dev-cams/grandpa.svg?url';
import jake from './dev-cams/jake.svg?url';
import mom from './dev-cams/mom.svg?url';
import { voice } from './voice.js';

const q = new URLSearchParams(location.search);
const PEOPLE: Record<string, { img?: string; mic: boolean; talk?: boolean }> = {
  Mom: { img: mom, mic: true, talk: true }, Jake: { img: jake, mic: false }, Grandpa: { mic: true },
  Cade: { img: cade, mic: true }, Aunt: { img: aunt, mic: true },
};
const streams = new Map<string, MediaStream>();

/** A canvas camera: the drawing, gently bobbing, at 15 frames a second. */
function fakeCamera(src: string) {
  let st = streams.get(src);
  if (st) return st;
  const c = Object.assign(document.createElement('canvas'), { width: 640, height: 480 });
  const x = c.getContext('2d')!;
  const img = new Image(); img.src = src;
  const draw = (t: number) => {
    x.fillStyle = '#222'; x.fillRect(0, 0, 640, 480);
    if (img.complete) x.drawImage(img, 0, Math.sin(t / 700) * 6, 640, 480);
    requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
  st = c.captureStream(15);
  streams.set(src, st);
  return st;
}

const who = (name: string, me: boolean) => {
  const p = { ...(PEOPLE[name] ?? { mic: true }) };
  if (me && q.has('micoff')) p.mic = false;
  if (me && q.has('camoff')) p.img = undefined;
  return p;
};
dev.feed = (s, me) => { const p = who(s.name, me); return p.img ? fakeCamera(p.img) : null; };
dev.mic = (s, me) => (who(s.name, me).mic ? 'on' : 'off');
dev.talk = (s, me) => !!who(s.name, me).talk;
dev.on = true;
(voice as unknown as { emit(): void }).emit();
