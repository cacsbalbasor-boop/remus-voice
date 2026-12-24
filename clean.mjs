/* Finishing a take: takes out the thin whine the voice model leaves behind, silences pauses, fades the end of every
   sentence, evens the volume and joins the lines. The same steps as TheRemusSuperEngine on a computer. */

/* Fourier transform for any length made of small factors. re and im are changed in place. */
function fft(re, im, back) {
  const n = re.length; if (n === 1) return;
  let p = 2; while (n % p) p++;
  const m = n / p, R = [], I = [];
  for (let k = 0; k < p; k++) { const a = new Float64Array(m), b = new Float64Array(m); for (let i = 0; i < m; i++) { a[i] = re[i * p + k]; b[i] = im[i * p + k]; } fft(a, b, back); R.push(a); I.push(b); }
  const w = (back ? 2 : -2) * Math.PI / n, c = new Float64Array(p), s = new Float64Array(p);
  for (let i = 0; i < m; i++) {
    for (let k = 0; k < p; k++) { const cs = Math.cos(w * i * k), sn = Math.sin(w * i * k); c[k] = R[k][i] * cs - I[k][i] * sn; s[k] = R[k][i] * sn + I[k][i] * cs; }
    if (p === 2) { re[i] = c[0] + c[1]; im[i] = s[0] + s[1]; re[i + m] = c[0] - c[1]; im[i + m] = s[0] - s[1]; continue; }
    for (let j = 0; j < p; j++) { let a = 0, b = 0; for (let k = 0; k < p; k++) { const t = w * m * j * k, cs = Math.cos(t), sn = Math.sin(t); a += c[k] * cs - s[k] * sn; b += c[k] * sn + s[k] * cs; } re[i + j * m] = a; im[i + j * m] = b; }
  }
}
const share = (x, q) => { const s = Float64Array.from(x).sort(), i = q / 100 * (s.length - 1), a = Math.floor(i); return s[a] + (s[Math.min(a + 1, s.length - 1)] - s[a]) * (i - a); };
const dB = v => 10 * Math.log10(v + 1e-12);

export function steadyTones(x, rate) {
  const size = rate / 10, half = size / 2 + 1, rows = [], total = []; if (x.length < size * 8) return [];
  const bell = Float64Array.from({ length:size }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / (size - 1)));
  for (let at = 0; at + size <= x.length; at += size / 5) {
    const re = new Float64Array(size), im = new Float64Array(size); for (let i = 0; i < size; i++) re[i] = x[at + i] * bell[i];
    fft(re, im); const p = new Float64Array(half); let sum = 0; for (let i = 0; i < half; i++) sum += p[i] = re[i] * re[i] + im[i] * im[i];
    rows.push(p); total.push(dB(sum));
  }
  const top = share(total, 95), pauses = rows.filter((_, i) => total[i] < top - 32 && total[i] > top - 75), said = rows.filter((_, i) => total[i] > top - 25);
  if (pauses.length < 6 || said.length < 6) return [];
  const above = (set, q) => {
    const floor = Float64Array.from({ length:half }, (_, i) => share(set.map(p => dB(p[i])), q)), at = i => floor[Math.max(0, Math.min(half - 1, i))];
    return floor.map((v, i) => v - share(Array.from({ length:25 }, (_, k) => at(i + k - 12)), 50));
  };
  const still = above(pauses, 30), under = above(said, 12), found = new Set();
  for (let i = 51; i < 2000 && i < half; i++) {
    const hz = i * 10, grid = Math.abs(hz - 1200 * Math.round(hz / 1200)) < 12;
    let peak = true; for (let k = -4; k <= 4; k++) if (still[Math.max(0, Math.min(half - 1, i + k))] > still[i]) peak = false;
    if (peak && still[i] > (grid ? 4 : 6) && under[i] > (grid ? 0 : 1.5)) { const even = 200 * Math.round(hz / 200); found.add(Math.abs(hz - even) <= 12 ? even : hz); }
  }
  return [...found].sort((a, b) => a - b);
}
export function removeTones(x, rate, wide = [9, 14, 20]) { // the whine wobbles a little, so look again and cut a bit wider
  for (const w of wide) x = notch(x, rate, w);
  return x;
}
function notch(x, rate, w) {
  const tones = steadyTones(x, rate).slice(0, 40); if (!tones.length) return x;
  let n = 1; while (n < x.length + rate / 2) n *= 2;
  const re = new Float64Array(n), im = new Float64Array(n); re.set(x); fft(re, im);
  for (const tone of tones) for (let i = Math.max(1, Math.floor((tone - w * 4) * n / rate)); i <= (tone + w * 4) * n / rate && i < n / 2; i++) {
    const g = 1 - .995 * Math.exp(-.5 * ((i * rate / n - tone) / w) ** 2); re[i] *= g; im[i] *= g; re[n - i] *= g; im[n - i] *= g;
  }
  fft(re, im, true); return Float32Array.from({ length:x.length }, (_, i) => re[i] / n);
}

function levels(x, rate) {
  const n = Math.round(rate / 100), e = new Float64Array(Math.floor(x.length / n));
  for (let i = 0; i < e.length; i++) { let s = 0; for (let k = i * n; k < i * n + n; k++) s += x[k] * x[k]; e[i] = Math.sqrt(s / n + 1e-14); }
  return [e, n];
}
function silencePauses(x, rate) {
  const [e, n] = levels(x, rate); if (e.length < 10) return x;
  const top = share(e, 95), loud = e.map(v => 20 * Math.log10(v / top)), real = loud.filter(v => v > -90), line = Math.max(-52, Math.min(-36, (real.length ? share(real, 5) : -90) + 9));
  let keep = Array.from(loud, v => v > line); keep = keep.map((v, i) => { let c = 0; for (let k = -2; k <= 2; k++) c += !!keep[i + k]; return v && c >= 3; });
  const gain = new Float64Array(e.length).fill(-60); keep.forEach((v, i) => { if (v) for (let k = Math.max(0, i - 5); k <= Math.min(e.length - 1, i + 14); k++) gain[k] = 0; });
  const soft = gain.map((_, i) => { let s = 0, w = 0; for (let k = -6; k <= 6; k++) { const h = 1 + Math.cos(Math.PI * k / 7); s += h * gain[Math.max(0, Math.min(e.length - 1, i + k))]; w += h; } return s / w; });
  return x.map((v, i) => { const at = Math.max(0, Math.min(e.length - 1, i / n - .5)), a = Math.floor(at), b = Math.min(e.length - 1, a + 1); return v * 10 ** ((soft[a] + (soft[b] - soft[a]) * (at - a)) / 20); });
}
/* Cut the empty start and end, so the pauses between lines are the ones we choose. */
function trim(x, rate) {
  const [e, n] = levels(x, rate), top = share(e, 95); let a = 0, b = e.length; const on = i => e[i] > top * .016 && e[i + 1] > top * .016;
  while (a < b && !on(a)) a++; while (b > a && !(e[b - 1] > top * .016)) b--;
  return x.slice(Math.max(0, a * n - rate * .05), Math.min(x.length, b * n + rate * .06));
}
function fadeEnds(sound, rate) {
  const before = .24 * rate, after = .14 * rate, x = new Float32Array(sound.length + Math.round(after)); x.set(sound);
  const [e, n] = levels(x, rate); if (e.length < 10) return x;
  const top = share(e, 95), raw = Array.from(e, v => v > top * .02), on = raw.map((v, i) => +v + +!!raw[i - 1] + +!!raw[i + 1] >= 2), gain = new Float32Array(x.length).fill(1);
  for (let i = 0; i < on.length;) {
    if (on[i]) { i++; continue; }
    const start = i; while (i < on.length && !on[i]) i++;
    const last = i >= on.length; if (!start || !(last || (i - start) * n >= .18 * rate)) continue;
    const a = Math.max(0, Math.round(start * n - before)), b = Math.min(x.length, Math.round(start * n + after)), back = last ? x.length : Math.max(b, Math.round(i * n - .05 * rate));
    for (let k = a; k < b; k++) gain[k] = Math.min(gain[k], Math.cos(Math.PI / 2 * (k - a) / (b - a)) ** 1.5);
    gain.fill(0, b, back); const up = Math.min(Math.round(.02 * rate), x.length - back); for (let k = 0; k < up; k++) gain[back + k] = Math.sin(Math.PI / 2 * k / up) ** 2;
  }
  return x.map((v, i) => v * gain[i]);
}
const loudness = (x, rate) => { const [e] = levels(x, rate), top = share(e, 95), on = e.filter(v => v > top * .1); return top > 1e-5 ? 10 * Math.log10(on.reduce((s, v) => s + v * v, 0) / on.length) : null; };

const LIFT = { angry:2, excited:1.5, happy:1, whisper:-4, sad:-1.5, tender:-1.5 };
export function finish(sound, rate, mood) {
  let x = trim(silencePauses(removeTones(sound, rate), rate), rate); const now = loudness(x, rate); if (now === null) return x;
  const g = 10 ** ((-19 + (LIFT[mood] || 0) - now) / 20); return fadeEnds(limit(x.map(v => v * g), .9), rate);
}
function limit(x, start = .8) { return x.map(v => { const a = Math.abs(v); return a <= start ? v : Math.sign(v) * (start + (.99 - start) * Math.tanh((a - start) / (.99 - start))); }); }

/* Talking speed without changing the pitch: short overlapping pieces, each moved to where it fits best. */
export function changeSpeed(x, rate, speed) {
  if (Math.abs(speed - 1) < .01) return x;
  const size = Math.round(rate * .04) & ~1, hop = size / 2, reach = Math.round(rate * .012), out = new Float32Array(Math.ceil(x.length / speed) + size), count = Math.floor(x.length / speed / hop);
  let next = 0;
  for (let i = 0; i < count; i++) {
    const want = Math.round(i * hop * speed); let best = want, top = -Infinity;
    if (i) for (let d = -reach; d <= reach; d += 2) { const at = want + d; if (at < 0 || at + size > x.length) continue; let s = 0; for (let k = 0; k < hop; k += 3) s += x[at + k] * (x[next + k] || 0); if (s > top) { top = s; best = at; } }
    for (let k = 0; k < size; k++) { const w = i || k >= hop ? .5 - .5 * Math.cos(2 * Math.PI * k / size) : 1; out[i * hop + k] += (x[best + k] || 0) * w; }
    next = best + hop;
  }
  return out.subarray(0, Math.round(x.length / speed));
}

export function gapAfter(text) { // no two gaps are quite alike, but the same line always gets the same one
  let h = 0; for (const c of text) h = Math.imul(h, 31) + c.codePointAt(0) >>> 0; const t = text.replace(/["'”’) ]+$/, '');
  return (/(\.\.\.|…)$/.test(t) ? .6 : { ',':.2, ';':.3, ':':.3, '-':.24, '—':.24, '?':.46, '!':.38 }[t.at(-1)] || .42) * (.88 + .24 * (h % 1000) / 999);
}
/* lines: [{sound, gap}] with the seconds of silence after each. Neighbours far apart in volume are brought closer. */
export function join(lines, rate) {
  const level = lines.map(l => loudness(l.sound, rate) ?? -19), change = level.map(() => 0);
  for (let r = 0; r < 50; r++) for (let i = 1; i < lines.length; i++) { const apart = level[i] + change[i] - level[i - 1] - change[i - 1], more = Math.sign(apart) * Math.max(0, Math.abs(apart) - 5) / 2; change[i - 1] += more; change[i] -= more; }
  const mix = new Float32Array(lines.reduce((s, l) => s + l.sound.length + Math.round(l.gap * rate), 0)), places = []; let at = 0;
  lines.forEach((l, i) => { const g = 10 ** (change[i] / 20), n = l.sound.length, a = rate * .01, b = rate * .02; for (let k = 0; k < n; k++) mix[at + k] = l.sound[k] * g * Math.min(1, k / a) * Math.min(1, (n - k) / b); places.push([at / rate, (at + n) / rate]); at += n + Math.round(l.gap * rate); });
  let air = 0; for (let i = 0; i < mix.length; i++) { air += .08 * (Math.random() * 2 - 1 - air); mix[i] += air * .0011; } // very soft even air, so pauses don't sound switched off
  return { mix:limit(mix), places };
}
