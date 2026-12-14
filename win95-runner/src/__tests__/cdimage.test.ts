// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  HEADER_BYTES,
  ISO_SECTOR,
  RAW_SECTOR,
  classifyImage,
  convertRawCd,
  cookSectors,
  isoName,
  type RawDataOffset,
} from '../cdimage';

const SYNC = [0x00, ...Array(10).fill(0xff), 0x00];

/** Build a raw disc: `data` sectors (each filled with its index) then `audio` sectors. */
function rawDisc(data: number, audio = 0, mode: 1 | 2 = 1): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array((data + audio) * RAW_SECTOR);
  const offset = mode === 1 ? 16 : 24;
  for (let s = 0; s < data; s++) {
    const base = s * RAW_SECTOR;
    out.set(SYNC, base);
    out[base + 15] = mode;
    out.fill(s & 0xff, base + offset, base + offset + ISO_SECTOR);
  }
  // Audio: arbitrary PCM that doesn't start with the sync pattern
  out.fill(0x7f, data * RAW_SECTOR);
  return out;
}

function withIsoSignature(bytes: Uint8Array, at: number): Uint8Array {
  bytes[at] = 1;
  bytes.set(
    [...'CD001'].map((c) => c.charCodeAt(0)),
    at + 1
  );
  return bytes;
}

describe('classifyImage', () => {
  it('recognises a raw Mode 1 BIN as a CD needing conversion', () => {
    const disc = rawDisc(20);
    expect(
      classifyImage('Crazy About Corn.bin', disc.length, disc.subarray(0, HEADER_BYTES))
    ).toEqual({ kind: 'cdrom', rawDataOffset: 16 });
  });

  it('recognises a raw Mode 2 (XA) BIN', () => {
    const disc = rawDisc(20, 0, 2);
    expect(classifyImage('game.bin', disc.length, disc)).toEqual({
      kind: 'cdrom',
      rawDataOffset: 24,
    });
  });

  it('recognises a raw rip even when mislabelled .iso or .img', () => {
    const disc = rawDisc(20);
    expect(classifyImage('game.iso', disc.length, disc).rawDataOffset).toBe(16);
    expect(classifyImage('game.img', disc.length, disc).rawDataOffset).toBe(16);
  });

  it('recognises a cooked 2048-byte BIN by its ISO 9660 signature', () => {
    const bytes = withIsoSignature(new Uint8Array(HEADER_BYTES), 16 * ISO_SECTOR);
    expect(classifyImage('game.bin', 600 * 1024 * 1024, bytes)).toEqual({ kind: 'cdrom' });
  });

  it('falls back to name/size detection for disks and floppies', () => {
    const blank = new Uint8Array(HEADER_BYTES);
    expect(classifyImage('win95.img', 512 * 1024 * 1024, blank)).toEqual({ kind: 'hda' });
    expect(classifyImage('boot.img', 1474560, blank)).toEqual({ kind: 'fda' });
    expect(classifyImage('WIN95.ISO', 650 * 1024 * 1024, blank)).toEqual({ kind: 'cdrom' });
  });

  it('copes with a header shorter than HEADER_BYTES', () => {
    expect(classifyImage('tiny.img', 100, new Uint8Array(100))).toEqual({ kind: 'hda' });
  });
});

describe('isoName', () => {
  it('swaps the extension for .iso', () => {
    expect(isoName('Crazy About Corn.bin')).toBe('Crazy About Corn.iso');
    expect(isoName('a.b.img')).toBe('a.b.iso');
    expect(isoName('noext')).toBe('noext.iso');
  });
});

describe('cookSectors', () => {
  it.each<[RawDataOffset, 1 | 2]>([
    [16, 1],
    [24, 2],
  ])('extracts 2048 data bytes per sector at offset %i', (offset, mode) => {
    const { data, ended } = cookSectors(rawDisc(3, 0, mode), offset);
    expect(ended).toBe(false);
    expect(data.length).toBe(3 * ISO_SECTOR);
    expect(data[0]).toBe(0);
    expect(data[ISO_SECTOR]).toBe(1);
    expect(data[3 * ISO_SECTOR - 1]).toBe(2);
  });

  it('stops at the first audio sector', () => {
    const { data, ended } = cookSectors(rawDisc(2, 3), 16);
    expect(ended).toBe(true);
    expect(data.length).toBe(2 * ISO_SECTOR);
  });

  it('ignores a trailing partial sector', () => {
    const disc = rawDisc(2);
    const { data } = cookSectors(disc.subarray(0, disc.length - 100), 16);
    expect(data.length).toBe(ISO_SECTOR);
  });
});

describe('convertRawCd', () => {
  it('converts a multi-chunk disc and drops trailing audio tracks', async () => {
    // 2048 sectors per chunk: make the data track span three chunks
    const disc = rawDisc(4500, 50);
    const chunks: Uint8Array[] = [];
    const progress: number[] = [];
    const sectors = await convertRawCd(
      new Blob([disc]),
      16,
      async (c) => void chunks.push(c.slice()),
      (p) => progress.push(p)
    );
    expect(sectors).toBe(4500);
    const iso = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of chunks) {
      iso.set(c, at);
      at += c.length;
    }
    expect(iso.length).toBe(4500 * ISO_SECTOR);
    for (const s of [0, 2047, 2048, 4499]) {
      expect(iso[s * ISO_SECTOR]).toBe(s & 0xff);
      expect(iso[(s + 1) * ISO_SECTOR - 1]).toBe(s & 0xff);
    }
    expect(progress[progress.length - 1]).toBe(1);
  });
});
