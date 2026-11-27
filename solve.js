// solve.js — line diff compatible with makefun-diff 1.0.0, optimized for CPU time.
// Dependency-free ES module. run({old, new}) returns the makefun-diff patch
// of the two texts as one string.
//
// Algorithm (per the bounty spec):
//  * Lines are cut after every "\n"; a trailing line without "\n" is a line
//    too. Two lines are equal only when their code units match, newline
//    included.
//  * Keep the common line prefix, then the common line suffix; run Myers'
//    greedy search on the middle, keeping per diagonal the path furthest
//    into the old text, preferring a deletion when deletion and insertion
//    reach the same point. The first path to reach both ends is the script.
//  * Patch: header line, then hunks with up to 3 context lines around each
//    change run; runs at most 6 kept lines apart share a hunk; deletions
//    are listed before insertions inside a run; a line with no trailing
//    newline is written with one and followed by a "%" line.
//  * Identical texts are the header line alone.
//
// Speed: lines are interned to integer ids (one shared Map), the Myers V
// arrays are Int32Arrays, the trace is one packed flat Int32Array, and the
// patch is built in a single forward pass. No allocation inside the
// innermost loops. Fully deterministic: no randomness, no clock, no I/O.

const NL = 10;

function countLines(t) {
  if (t.length === 0) return 0;
  let c = 0;
  for (let i = 0; i < t.length; i++) if (t.charCodeAt(i) === NL) c++;
  return t.charCodeAt(t.length - 1) === NL ? c : c + 1;
}

function splitLines(t) {
  const lines = [];
  let start = 0;
  for (let i = 0; i < t.length; i++) {
    if (t.charCodeAt(i) === NL) { lines.push(t.slice(start, i + 1)); start = i + 1; }
  }
  if (start < t.length) lines.push(t.slice(start));
  return lines;
}

export function run(input) {
  const oldText = input.old;
  const newText = input.new;
  if (oldText === newText) {
    const n = countLines(oldText);
    return "makefun-diff/1 old=" + n + " new=" + n + " hunks=0 deleted=0 inserted=0\n";
  }
  const oldLines = splitLines(oldText);
  const newLines = splitLines(newText);
  const N = oldLines.length;
  const M = newLines.length;

  // Intern lines to integer ids (one shared map, so equal lines share an id).
  const ids = new Map();
  let nextId = 0;
  const oldIds = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    const s = oldLines[i];
    let id = ids.get(s);
    if (id === undefined) { id = nextId++; ids.set(s, id); }
    oldIds[i] = id;
  }
  const newIds = new Int32Array(M);
  for (let i = 0; i < M; i++) {
    const s = newLines[i];
    let id = ids.get(s);
    if (id === undefined) { id = nextId++; ids.set(s, id); }
    newIds[i] = id;
  }

  // Common prefix / suffix (compared on ids).
  let p = 0;
  const minLen = N < M ? N : M;
  while (p < minLen && oldIds[p] === newIds[p]) p++;
  let oldEnd = N, newEnd = M;
  while (oldEnd > p && newEnd > p && oldIds[oldEnd - 1] === newIds[newEnd - 1]) { oldEnd--; newEnd--; }
  const sfx = N - oldEnd; // == M - newEnd

  const n2 = oldEnd - p;
  const m2 = newEnd - p;
  const a = oldIds.subarray(p, oldEnd);
  const b = newIds.subarray(p, newEnd);

  // Middle ops, collected in reverse: 0 keep, 1 delete, 2 insert.
  const midOps = [];
  if (n2 === 0) {
    for (let i = 0; i < m2; i++) midOps.push(2);
  } else if (m2 === 0) {
    for (let i = 0; i < n2; i++) midOps.push(1);
  } else {
    // Greedy Myers with a packed trace: trace[base(d) + (k+d)/2] holds the
    // furthest x on diagonal k at depth d, base(d) = d*(d+1)/2.
    const maxD = n2 + m2;
    const off = maxD;
    const v = new Int32Array(2 * maxD + 1);
    let trace = new Int32Array(1 << 20);
    let D = -1;
    let done = false;
    for (let d = 0; d <= maxD && !done; d++) {
      const base = (d * (d + 1)) >> 1;
      const need = base + d + 1;
      if (need > trace.length) {
        let nl = trace.length;
        while (nl < need) nl <<= 1;
        const nt = new Int32Array(nl);
        nt.set(trace);
        trace = nt;
      }
      for (let k = -d; k <= d; k += 2) {
        let x;
        if (d === 0) x = 0;
        else if (k === -d) x = v[k + 1 + off]; // insertion (down)
        else if (k === d) x = v[k - 1 + off] + 1; // deletion (right)
        else {
          const down = v[k + 1 + off];
          const right = v[k - 1 + off];
          // Insertion only when strictly further; on a tie the deletion wins.
          x = down > right + 1 ? down : right + 1;
        }
        let y = x - k;
        while (x < n2 && y < m2 && a[x] === b[y]) { x++; y++; }
        v[k + off] = x;
        trace[base + ((k + d) >> 1)] = x;
        if (x >= n2 && y >= m2) { D = d; done = true; break; }
      }
    }
    // Backtrack from (n2, m2) through the trace.
    let x = n2, y = m2;
    for (let d = D; d >= 1; d--) {
      const k = x - y;
      const base = ((d - 1) * d) >> 1;
      let prevK;
      if (k === -d) prevK = k + 1;
      else if (k === d) prevK = k - 1;
      else {
        const down = trace[base + ((k + d) >> 1)];
        const right = trace[base + ((k + d - 2) >> 1)];
        prevK = down > right + 1 ? k + 1 : k - 1;
      }
      const prevX = trace[base + ((prevK + d - 1) >> 1)];
      const prevY = prevX - prevK;
      if (prevK === k + 1) { // insertion
        while (x > prevX && y > prevY + 1) { midOps.push(0); x--; y--; }
        midOps.push(2); y--;
      } else { // deletion
        while (x > prevX + 1 && y > prevY) { midOps.push(0); x--; y--; }
        midOps.push(1); x--;
      }
    }
    while (x > 0) { midOps.push(0); x--; y--; }
  }

  // Full op list, forward: 0 keep, 1 delete, 2 insert.
  const ops = new Array(p + midOps.length + sfx);
  let w = 0;
  for (let i = 0; i < p; i++) ops[w++] = 0;
  for (let i = midOps.length - 1; i >= 0; i--) ops[w++] = midOps[i];
  for (let i = 0; i < sfx; i++) ops[w++] = 0;

  // Change runs (maximal ranges of non-keep ops) and totals.
  let deleted = 0, inserted = 0;
  const runs = [];
  for (let i = 0; i < ops.length;) {
    if (ops[i] === 0) { i++; continue; }
    let j = i;
    while (j < ops.length && ops[j] !== 0) {
      if (ops[j] === 1) deleted++; else inserted++;
      j++;
    }
    runs.push([i, j]);
    i = j;
  }
  // Group runs into hunks: merge while at most 6 kept lines apart.
  const groups = [];
  for (const r of runs) {
    const g = groups[groups.length - 1];
    if (g && r[0] - g[g.length - 1][1] <= 6) g.push(r);
    else groups.push([r]);
  }
  // Hunk op ranges, with up to 3 context lines on each side.
  const hunkRanges = [];
  let prevEnd = 0;
  for (const g of groups) {
    const start = Math.max(prevEnd, g[0][0] - 3);
    const end = Math.min(ops.length, g[g.length - 1][1] + 3);
    hunkRanges.push([start, end]);
    prevEnd = end;
  }

  // Emit the patch in one forward pass.
  const parts = [];
  parts.push("makefun-diff/1 old=" + N + " new=" + M + " hunks=" + hunkRanges.length +
    " deleted=" + deleted + " inserted=" + inserted + "\n");
  let oi = 0, ni = 0, i = 0, hi = 0;
  while (i < ops.length) {
    if (hi < hunkRanges.length && i === hunkRanges[hi][0]) {
      const hs = hunkRanges[hi][0], he = hunkRanges[hi][1];
      let oEnd = oi, nEnd = ni;
      for (let j = hs; j < he; j++) {
        if (ops[j] === 1) oEnd++;
        else if (ops[j] === 2) nEnd++;
        else { oEnd++; nEnd++; }
      }
      parts.push("@ " + (oi + 1) + " " + (oEnd - oi) + " " + (ni + 1) + " " + (nEnd - ni) + "\n");
      let j = hs;
      while (j < he) {
        const t = ops[j];
        if (t === 0) {
          const line = oldLines[oi];
          parts.push("=", line);
          if (line.charCodeAt(line.length - 1) !== NL) parts.push("\n%\n");
          oi++; ni++; j++;
        } else {
          let k = j;
          while (k < he && ops[k] !== 0) k++;
          for (let q = j; q < k; q++) {
            if (ops[q] === 1) {
              const line = oldLines[oi];
              parts.push("-", line);
              if (line.charCodeAt(line.length - 1) !== NL) parts.push("\n%\n");
              oi++;
            }
          }
          for (let q = j; q < k; q++) {
            if (ops[q] === 2) {
              const line = newLines[ni];
              parts.push("+", line);
              if (line.charCodeAt(line.length - 1) !== NL) parts.push("\n%\n");
              ni++;
            }
          }
          j = k;
        }
      }
      hi++;
      i = he;
    } else {
      const t = ops[i];
      if (t === 0) { oi++; ni++; }
      else if (t === 1) { oi++; }
      else { ni++; }
      i++;
    }
  }
  return parts.join("");
}
