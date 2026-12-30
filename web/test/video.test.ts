import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanVideo, eraseDetails } from '../src/video.ts';

// Builds a tiny MP4 with the places cameras hide personal details.
const bytes = (...parts: (string | number[] | Uint8Array)[]) => Uint8Array.from(parts.flatMap((p) => (typeof p === 'string' ? [...new TextEncoder().encode(p)] : [...p])));
const n32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const box = (type: string, ...inside: (string | number[] | Uint8Array)[]) => { const body = bytes(...inside); return bytes(n32(body.length + 8), type, body); };
const DATE = [0xe5, 0xd4, 0xc3, 0xb2];
const track = (kind: string, table: Uint8Array, ...more: Uint8Array[]) => box('trak', box('tkhd', n32(0), DATE, DATE, n32(1)), ...more, box('mdia', box('mdhd', n32(0), DATE, DATE, n32(600)), box('hdlr', n32(0), n32(0), kind, n32(0)), box('minf', box('stbl', table))));
function movie() {
  const start = box('ftyp', 'isom', n32(0));
  const data = bytes('PICTURE-DATA', '+48.8584', '+002.2945', 'SOUND-DATA');
  const at = start.length + 8;
  const log = bytes(box('stsz', n32(0), n32(0), n32(2), n32(8), n32(9)), box('stsc', n32(0), n32(1), n32(1), n32(2), n32(1)), box('stco', n32(0), n32(1), n32(at + 12)));
  const pictures = bytes(box('stsz', n32(0), n32(12), n32(1)), box('stsc', n32(0), n32(1), n32(1), n32(1), n32(1)), box('stco', n32(0), n32(1), n32(at)));
  return bytes(start, box('mdat', data), box('moov', box('mvhd', n32(0), DATE, DATE, n32(600)), track('vide', pictures, box('udta', 'CAMERA-SERIAL')), track('meta', log), box('udta', box('\xa9xyz'.slice(1).padStart(4, '_'), '+48.8584+002.2945/')), box('meta', 'com.apple.quicktime.location.ISO6709')), box('uuid', 'XMP-GPS-HOME'));
}
const has = (b: Uint8Array, text: string) => Buffer.from(b).includes(text);

test('place, camera and date are erased from a video, and the picture and sound are untouched', () => {
  const before = movie(), after = movie();
  for (const secret of ['+48.8584', '+002.2945', 'CAMERA-SERIAL', 'ISO6709', 'XMP-GPS-HOME']) assert.ok(has(before, secret), `${secret} was there to begin with`);
  assert.equal(eraseDetails(after), true);
  for (const secret of ['+48.8584', '+002.2945', 'CAMERA-SERIAL', 'ISO6709', 'XMP-GPS-HOME', String.fromCharCode(...DATE)]) assert.ok(!has(after, secret), `${secret} is gone`);
  assert.equal(Buffer.from(after).indexOf(Buffer.from(DATE)), -1, 'dates are gone');
  assert.ok(has(after, 'PICTURE-DATA') && has(after, 'SOUND-DATA'));
  assert.equal(after.length, before.length, 'nothing moved');
});

test('broken or unfamiliar files are left alone and reported', async () => {
  for (const junk of [new Uint8Array(0), bytes('hello there'), bytes(n32(4), 'moov'), bytes(n32(1), 'moov', n32(0xffffffff), n32(0xffffffff)), movie().slice(0, 60)]) assert.equal(eraseDetails(junk.slice()), false);
  for (let i = 0; i < movie().length; i += 3) { const b = movie(); b[i] = 255; assert.doesNotThrow(() => { try { eraseDetails(b); } catch (e) { if (!(e instanceof RangeError)) throw e; } }); }
  assert.equal((await cleanVideo(new File([bytes('webm data')], 'a.webm', { type: 'video/webm' }))).sure, false);
  assert.equal((await cleanVideo(new File([movie()], 'a.mp4', { type: 'video/mp4' }))).sure, true);
});
