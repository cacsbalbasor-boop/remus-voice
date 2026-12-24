/* The voice, running on the phone itself. A short clip of acting goes in as the prompt, and new words come out in the
   same voice and the same mood. The model is Pocket TTS by Kyutai (CC BY 4.0), run with ONNX Runtime Web. */
import * as ort from './ort.mjs';

export const RATE = 24000, FRAME = 1920;
const WIDTH = 1024, LATENT = 32, GROW = 48;
let main, flow, decode, words, plan, pieces, voices, sound;
const primed = new Map();           // voice and mood -> the model's memory after hearing that clip

export async function load(get) {
  ort.env.wasm.numThreads = 1; ort.env.wasm.wasmBinary = await get('ort.wasm');
  const open = async name => ort.InferenceSession.create(new Uint8Array(await get(name)), { executionProviders:['wasm'], graphOptimizationLevel:'all' });
  plan = JSON.parse(new TextDecoder().decode(await get('plan.json')));
  pieces = new Map(plan.pieces.map(([p, s], i) => [p, [i, s]]));
  words = new Uint16Array(await get('words.bin')); voices = new Uint16Array(await get('voices.bin'));
  main = await open('main.onnx'); flow = await open('flow.onnx'); decode = await open('decode.onnx');
}

/* Half-size numbers to normal ones */
const table = new Float32Array(65536);
for (let i = 0; i < 65536; i++) { const e = i >> 10 & 31, f = i & 1023; table[i] = (i & 32768 ? -1 : 1) * (e ? 2 ** (e - 15) * (1 + f / 1024) : 2 ** -14 * f / 1024); }
const widen = half => { const x = new Float32Array(half.length); for (let i = 0; i < x.length; i++) x[i] = table[half[i]]; return x; };

/* Text to word pieces: the split with the best total score */
export function split(text) {
  const s = [...('▁' + text.replaceAll(' ', '▁'))], n = s.length, best = new Float64Array(n + 1).fill(-1e9), from = new Array(n + 1); best[0] = 0;
  for (let i = 0; i < n; i++) {
    if (best[i] < -1e8) continue;
    let p = '';
    for (let j = i; j < Math.min(n, i + plan.longest); j++) { p += s[j]; const hit = pieces.get(p); if (hit && hit[0] >= plan.first && best[i] + hit[1] > best[j + 1]) { best[j + 1] = best[i] + hit[1]; from[j + 1] = [i, [hit[0]]]; } }
    if (best[i] - 60 > best[i + 1]) { best[i + 1] = best[i] - 60; from[i + 1] = [i, [...new TextEncoder().encode(s[i])].map(b => pieces.get(`<0x${b.toString(16).toUpperCase().padStart(2, '0')}>`)[0])]; }
  }
  const out = []; for (let i = n; i > 0; i = from[i][0]) out.unshift(...from[i][1]);
  return out;
}

const T = (type, data, dims) => new ort.Tensor(type, data, dims);
/* The model's memory grows a little at a time, so little has to be copied for every step. */
function room(state, used, need) {
  const now = state[0]?.dims[2] || 0; if (now >= need) return state;
  const size = need + GROW;
  return Array.from({ length:plan.layers }, (_, k) => {
    const x = new Float32Array(2 * size * WIDTH).fill(NaN), old = state[k]?.data;
    if (old) for (const half of [0, 1]) x.set(old.subarray(half * now * WIDTH, (half * now + used) * WIDTH), half * size * WIDTH);
    return T('float32', x, [2, 1, size, plan.heads, WIDTH / plan.heads]);
  });
}
async function step(mind, sequence, text, count) {
  const state = room(mind.state, mind.used, mind.used + count), feed = { sequence, text_embeddings:text };
  plan.main.forEach((e, i) => feed[e.name] = e.kind === 'cache' ? state[e.layer] : e.kind === 'step' ? T('int64', new BigInt64Array([BigInt(mind.used)]), [1]) : T('float32', new Float32Array(0), [0]));
  const r = await main.run(feed), next = [];
  plan.main.forEach(e => { if (e.kind === 'cache') next[e.layer] = r[e.out]; });
  return { mind:{ state:next, used:mind.used + count }, cond:r.conditioning, end:r.eos_logit.data[0] };
}
const none = () => T('float32', new Float32Array(0), [1, 0, LATENT]), quiet = () => T('float32', new Float32Array(0), [1, 0, WIDTH]);

async function prime(name) {
  if (primed.has(name)) return primed.get(name);
  const [start, frames] = plan.voices[name], x = widen(voices.subarray(start * WIDTH, (start + frames) * WIDTH));
  const { mind } = await step({ state:[], used:0 }, none(), T('float32', x, [1, frames, WIDTH]), frames);
  if (primed.size > 5) primed.delete(primed.keys().next().value);
  primed.set(name, mind); return mind;
}

function dice(seed) { // the same number gives the same take
  let a = seed >>> 0; const u = () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  return () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(6.283185307 * u());
}

const breathe = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });

/* One sentence or two, up to about 50 pieces. told(share) reports progress and may return true to stop. */
export async function say(text, name, { seed = 1, wild = .7, told } = {}) {
  text = text.trim().replace(/\s+/g, ' '); if (/[\p{L}\p{N}]$/u.test(text)) text += '.'; text = text[0].toUpperCase() + text.slice(1);
  const ids = split(text), n = ids.length, table1 = new Float32Array(n * WIDTH);
  ids.forEach((id, i) => table1.set(widen(words.subarray(id * WIDTH, (id + 1) * WIDTH)), i * WIDTH));
  let { mind } = await step(await prime(name), none(), T('float32', table1, [1, n, WIDTH]), n);
  const roll = dice(seed), tail = text.split(' ').length <= 4 ? 5 : 3, limit = Math.ceil((n / 3 + 2) * 12.5), out = [], guess = n * 2.9;
  let now = new Float32Array(LATENT).fill(NaN), end = -1;
  for (let i = 0; i < limit; i++) {
    const r = await step(mind, T('float32', now, [1, 1, LATENT]), quiet(), 1); mind = r.mind;
    if (end < 0 && r.end > -4) end = i;
    if (end >= 0 && i >= end + tail) break;
    const x = Float32Array.from({ length:LATENT }, () => wild ? roll() * Math.sqrt(wild) : 0);
    const f = (await flow.run({ c:r.cond, s:T('float32', new Float32Array([0]), [1, 1]), t:T('float32', new Float32Array([1]), [1, 1]), x:T('float32', x, [1, LATENT]) })).flow_dir.data;
    now = x.map((v, k) => v + f[k]); out.push(now);
    if (told?.(Math.min(.97, i / guess))) return null;
    if (i % 4 === 3) await breathe(); // lets a Stop come in, and the page draw
  }
  return { sound:await wave(out), finished:end >= 0, frames:out };
}
async function wave(frames) {
  let state = plan.decode.map(e => T(e.type, e.type === 'bool' ? new Uint8Array(e.size).fill(e.fill === 'ones' ? 1 : 0) : e.type === 'int64' ? new BigInt64Array(e.size) : new Float32Array(e.size).fill(e.fill === 'nan' ? NaN : e.fill === 'ones' ? 1 : 0), e.shape));
  const out = new Float32Array(frames.length * FRAME); let at = 0;
  for (let i = 0; i < frames.length; i += 12) {
    const part = frames.slice(i, i + 12), z = new Float32Array(part.length * LATENT); part.forEach((f, k) => z.set(f, k * LATENT));
    const feed = { latent:T('float32', z, [1, part.length, LATENT]) }; plan.decode.forEach((e, k) => feed[e.name] = state[k]);
    const r = await decode.run(feed); state = plan.decode.map(e => r[e.out]); out.set(r.audio_frame.data, at); at += r.audio_frame.data.length;
  }
  return out.subarray(0, at);
}
