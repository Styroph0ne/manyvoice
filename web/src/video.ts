// Phones write the place and time of filming into videos. This erases those details without re-encoding the picture or sound.

const TEXT = new TextDecoder('latin1');
type Box = { type: string; start: number; body: number; end: number };

function boxes(b: Uint8Array, from: number, to: number): Box[] {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength), found: Box[] = [];
  for (let i = from; i + 8 <= to;) {
    let size = view.getUint32(i), head = 8;
    if (size === 1) { if (i + 16 > to) break; size = Number(view.getBigUint64(i + 8)); head = 16; } else if (size === 0) size = to - i;
    if (size < head || i + size > to) break;
    found.push({ type: TEXT.decode(b.subarray(i + 4, i + 8)), start: i, body: i + head, end: i + size });
    i += size;
  }
  return found;
}

/** Erases in place. Everything keeps its size and position, so the video still plays exactly the same. Returns false if it isn't an MP4 or MOV. */
export function eraseDetails(b: Uint8Array): boolean {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const blank = (x: Box) => { b.set([0x66, 0x72, 0x65, 0x65], x.start + 4); b.fill(0, x.body, x.end); }; // 'free' means unused space
  const inside = (x: Box | undefined, ...path: string[]): Box | undefined => path.reduce<Box | undefined>((at, type) => at && boxes(b, at.body, at.end).find((c) => c.type === type), x);
  const undate = (x: Box | undefined) => { if (x) b.fill(0, x.body + 4, Math.min(x.end, x.body + 4 + (b[x.body] === 1 ? 16 : 8))); };
  const top = boxes(b, 0, b.length);
  const movie = top.find((x) => x.type === 'moov');
  if (!movie) return false;
  const PRIVATE = ['udta', 'meta', 'uuid'];
  top.filter((x) => PRIVATE.includes(x.type)).forEach(blank);
  for (const x of boxes(b, movie.body, movie.end)) {
    if (PRIVATE.includes(x.type)) blank(x);
    else if (x.type === 'mvhd') undate(x);
    else if (x.type === 'trak') {
      const handler = inside(x, 'mdia', 'hdlr');
      const kind = handler ? TEXT.decode(b.subarray(handler.body + 8, handler.body + 12)) : '';
      if (['meta', 'camm', 'gpmd', 'data'].includes(kind)) { eraseSamples(x); blank(x); continue; } // some cameras record a running log of positions
      undate(inside(x, 'tkhd')); undate(inside(x, 'mdia', 'mdhd'));
      boxes(b, x.body, x.end).filter((c) => PRIVATE.includes(c.type)).forEach(blank);
    }
  }
  return true;

  function eraseSamples(track: Box) {
    const table = inside(track, 'mdia', 'minf', 'stbl');
    const [sizes, chunks, places, far] = ['stsz', 'stsc', 'stco', 'co64'].map((t) => inside(table, t));
    const where = places ?? far;
    if (!sizes || !chunks || !where) return;
    const same = view.getUint32(sizes.body + 4), total = view.getUint32(sizes.body + 8);
    const runs = Math.min(view.getUint32(chunks.body + 4), (chunks.end - chunks.body - 8) / 12);
    const count = Math.min(view.getUint32(where.body + 4), (where.end - where.body - 8) / (places ? 4 : 8));
    let sample = 0, run = 0;
    for (let c = 0; c < count && sample < total; c++) {
      while (run + 1 < runs && view.getUint32(chunks.body + 8 + (run + 1) * 12) <= c + 1) run++;
      let at = places ? view.getUint32(where.body + 8 + c * 4) : Number(view.getBigUint64(where.body + 8 + c * 8));
      for (let n = view.getUint32(chunks.body + 8 + run * 12 + 4); n > 0 && sample < total; n--, sample++) {
        const size = same || (sizes.body + 16 + sample * 4 <= sizes.end ? view.getUint32(sizes.body + 12 + sample * 4) : 0);
        b.fill(0, at, at + size);
        at += size;
      }
    }
  }
}

/** `sure` is false when the format isn't one we can clean, so the person can be warned. */
export async function cleanVideo(file: File): Promise<{ file: Blob; sure: boolean }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  try { if (eraseDetails(bytes)) return { file: new Blob([bytes], { type: file.type }), sure: true }; } catch { /* unusual file, so say we're not sure */ }
  return { file, sure: false };
}
