/* Turns messages from the page into speech. Runs in a worker, so the page stays quick while a line is being performed. */
import { load, say, split, RATE } from './voice.mjs';
import { finish, changeSpeed, gapAfter, join } from './clean.mjs';
import { wav } from './wav.mjs';

const ALIKE = [['neutral', 'calm', 'bored', 'sarcastic'], ['happy', 'excited'], ['sad', 'tender']];
const alike = (a, b) => a === b || ALIKE.some(g => g.includes(a) && g.includes(b));
let ready, stopped = false;

/* ---------- Files: from this phone if they are here, otherwise from the app ---------- */
const store = () => new Promise((ok, no) => { const r = indexedDB.open('remus-phone', 1); r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const wait = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function files(list, tell) {
  let db = null; try { db = await store(); } catch { /* private window: works, but downloads every time */ }
  const total = list.reduce((s, f) => s + f.size, 0), have = {}; let got = 0;
  for (const f of list) if (db) try { const x = await wait(db.transaction('files').objectStore('files').get(f.id)); if (x?.byteLength === f.size) { have[f.path] = true; got += f.size; } } catch { /* read it again below */ }
  const fresh = got < total; tell(got, total, fresh);
  const one = async f => {
    if (have[f.path] === true) try { const x = await wait(db.transaction('files').objectStore('files').get(f.id)); if (x?.byteLength === f.size) return x; } catch { /* download instead */ }
    for (let turn = 0; ; turn++) try {
      const r = await fetch(new URL(f.path, import.meta.url)); if (!r.ok) throw new Error(r.status);
      const x = new Uint8Array(f.size), from = r.body.getReader(); let at = 0;
      for (;;) { const c = await from.read(); if (c.done) break; if (at + c.value.length > f.size) throw new Error('size'); x.set(c.value, at); at += c.value.length; tell(got + at, total, fresh); }
      if (at !== f.size) throw new Error('size');
      got += f.size; if (db) try { await wait(db.transaction('files', 'readwrite').objectStore('files').put(x.buffer, f.id)); } catch { /* no room: still works now */ }
      return x.buffer;
    } catch (e) { if (turn > 2) throw new Error('The voice could not be downloaded. Check your internet and try again.'); await new Promise(r => setTimeout(r, 1200 * (turn + 1))); }
  };
  // Old versions are not needed any more.
  if (db) try { const keep = new Set(list.map(f => f.id)), s = db.transaction('files', 'readwrite').objectStore('files'); for (const k of await wait(s.getAllKeys())) if (!keep.has(k)) s.delete(k); } catch { /* harmless */ }
  return async name => {
    const parts = list.filter(f => f.name === name); if (parts.length === 1) return one(parts[0]);
    const all = new Uint8Array(parts.reduce((s, f) => s + f.size, 0)); let at = 0; for (const f of parts) { all.set(new Uint8Array(await one(f)), at); at += f.size; } return all.buffer;
  };
}

/* ---------- Speaking ---------- */
const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' '), TENS = 'x x twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const count = n => n < 20 ? ONES[n] : n < 100 ? TENS[n / 10 | 0] + (n % 10 ? '-' + ONES[n % 10] : '') : n < 1000 ? ONES[n / 100 | 0] + ' hundred' + (n % 100 ? ' ' + count(n % 100) : '') : n < 1e6 ? count(n / 1000 | 0) + ' thousand' + (n % 1000 ? ' ' + count(n % 1000) : '') : n < 1e9 ? count(n / 1e6 | 0) + ' million' + (n % 1e6 ? ' ' + count(n % 1e6) : '') : [...String(n)].map(d => ONES[d]).join(' ');
const year = n => n % 100 === 0 ? (n % 1000 === 0 ? count(n) : count(n / 100) + ' hundred') : count(n / 100 | 0) + ' ' + (n % 100 < 10 ? 'oh ' : '') + count(n % 100);
const RANK = { first:1, one:'first', two:'second', three:'third', five:'fifth', eight:'eighth', nine:'ninth', twelve:'twelfth' };
const nth = n => count(n).replace(/[a-z]+$/, w => RANK[w] || (w.endsWith('y') ? w.slice(0, -1) + 'ieth' : w + 'th'));
export function readable(text) {
  return text.normalize('NFC').replace(/\[[^\]]*\]/g, ' ').replace(/[“”„«»"*_~#|<>{}]/g, '').replace(/[‘’`]/g, "'").replace(/\p{Extended_Pictographic}|\u200d|\ufe0f/gu, '')
    .replace(/\$(\d{1,3}(?:,\d{3})+)/g, (_, n) => count(+n.replaceAll(',', '')) + ' dollars').replace(/\b\d{1,3}(?:,\d{3})+\b/g, n => count(+n.replaceAll(',', ''))).replace(/\$(\d+)(?:\.(\d\d))?/g, (_, a, b) => count(+a) + (a === '1' ? ' dollar' : ' dollars') + (+b ? ' ' + count(+b) : '')).replace(/€(\d+)/g, (_, a) => count(+a) + ' euros')
    .replace(/\b(\d{1,2}):(\d\d)\b/g, (_, h, m) => count(+h) + (m === '00' ? " o'clock" : (+m < 10 ? ' oh ' : ' ') + count(+m))).replace(/(\d+)%/g, '$1 percent').replace(/\b(\d+)(st|nd|rd|th)\b/gi, (_, n) => nth(+n)).replace(/(\d+)\.(\d+)/g, (_, a, b) => count(+a) + ' point ' + [...b].map(d => ONES[d]).join(' '))
    .replace(/\b(1[1-9]\d\d|20[1-9]\d)\b/g, n => year(+n)).replace(/\d+/g, n => n.length > 9 ? [...n].map(d => ONES[d]).join(' ') : count(+n)).replace(/&/g, ' and ').replace(/[–—]/g, ', ').replace(/…/g, '...').replace(/\s+([,.!?])/g, '$1').replace(/,\s*,/g, ',').replace(/\s+/g, ' ').trim();
}
/* Whole sentences together, as long as they fit in one breath of the model. */
export function portions(text, most = 48) {
  const size = t => split(t).length, out = [];
  const add = (list, glue) => { for (const s of list) { const last = out.at(-1); if (last && glue && size(last + ' ' + s) <= most) out[out.length - 1] = last + ' ' + s; else out.push(s); } };
  for (const s of text.match(/[^.!?]+(?:[.!?]+['"]?|$)/g)?.map(s => s.trim()).filter(s => /[\p{L}\p{N}]/u.test(s)) || []) {
    if (size(s) <= most) { add([s], true); continue; }
    let now = ''; for (const w of s.split(' ')) { if (now && (size(now + ' ' + w) > most || (/[,;:]$/.test(now) && size(now) > most * .6))) { add([now], false); now = w; } else now += (now ? ' ' : '') + w; } if (now) add([now], false);
  }
  return out;
}
const mixing = (list, n) => { const x = new Float32Array(list.reduce((s, p) => s + p.length, 0) + n * (list.length - 1)); let at = 0; for (const p of list) { x.set(p, at); at += p.length + n; } return x; };
async function line({ text, mood, voice, take }, told) {
  const parts = portions(readable(text)), out = []; let base = 7 + take * 131; for (const c of text) base = Math.imul(base, 31) + c.codePointAt(0) >>> 0;
  for (const [i, part] of parts.entries()) {
    const letters = part.replace(/[^\p{L}]/gu, '').length; let best = null;
    for (let turn = 0; turn < 3; turn++) { // a take that rushed, dragged or never ended is done again
      const r = await say(part, `${voice}/${mood}`, { seed:base + i * 17 + turn * 1009, told:p => { told((i + p) / parts.length); return stopped; } }); if (!r) return null;
      const x = finish(r.sound, RATE, mood), pace = letters / Math.max(.2, x.length / RATE - .2), off = (r.finished ? 0 : 9) + Math.max(0, 7 - pace, pace - 21); if (!best || off < best.off) best = { x, off }; if (!off) break;
    }
    out.push(best.x);
  }
  return mixing(out, Math.round(RATE * .16));
}
const wave = x => { const n = Math.max(1, Math.round(RATE * .03)), w = []; for (let i = 0; i < x.length; i += n) { let m = 0; for (let k = i; k < Math.min(x.length, i + n); k++) m = Math.max(m, Math.abs(x[k])); w.push(Math.round(m * 100)); } return w; };

/* ---------- Files to play and to keep ---------- */
async function mp3(x) {
  const { Mp3Encoder } = await import('./lame.mjs'), e = new Mp3Encoder(1, RATE, 128), y = Int16Array.from(x, v => Math.max(-1, Math.min(1, v)) * 32767), out = [];
  for (let i = 0; i < y.length; i += 1152) out.push(new Uint8Array(e.encodeBuffer(y.subarray(i, i + 1152)))); out.push(new Uint8Array(e.flush()));
  const all = new Uint8Array(out.reduce((s, p) => s + p.length, 0)); let at = 0; for (const p of out) { all.set(p, at); at += p.length; } return all.buffer;
}

export async function handle(m, post) {
  if (m.do === 'stop') { stopped = true; return; }
  try {
    if (m.do === 'load') { ready ||= files(m.files, (got, total, fresh) => post({ got, total, fresh })).then(load); try { await ready; } catch (e) { ready = null; throw e; } post({ id:m.id, ok:true }); }
    else if (m.do === 'line') { stopped = false; let last = 0; const t = performance.now(), x = await line(m, p => { if (performance.now() - last > 120) { last = performance.now(); post({ line:m.key, share:p }); } }); post({ id:m.id, ok:true, sound:x, wave:x && wave(x), took:(performance.now() - t) / 1000 }); }
    else if (m.do === 'mix') {
      const list = m.lines.map((l, i) => { const next = m.lines[i + 1]; return { sound:changeSpeed(l.sound, RATE, m.speed), gap:next ? Math.max(.05, (alike(l.mood, next.mood) ? gapAfter(l.text) : gapAfter(l.text) * 1.2 + .15) - .12) / m.speed : .25 }; });
      const { mix, places } = join(list, RATE); post({ id:m.id, ok:true, places, seconds:mix.length / RATE, wav:wav(mix, RATE), mix });
    } else if (m.do === 'mp3') post({ id:m.id, ok:true, mp3:await mp3(m.mix) });
  } catch (e) { post({ id:m.id, ok:false, error:e?.message || String(e) }); }
}
