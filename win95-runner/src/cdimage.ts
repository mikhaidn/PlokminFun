/**
 * CD image handling: recognise ISO and raw BIN (2352-byte sector) rips and
 * convert raw rips to the plain 2048-byte ISO that v86's CD-ROM drive reads.
 * Pure logic, no DOM, so it is fully unit-testable.
 */

import { detectDriveKind, type DriveKind } from './config';

/** A byte array backed by a plain ArrayBuffer, as Blob and OPFS writes require. */
export type Bytes = Uint8Array<ArrayBuffer>;

export const ISO_SECTOR = 2048;
export const RAW_SECTOR = 2352;
/** Enough of the file to see sector 16 (the ISO 9660 volume descriptor) in either layout. */
export const HEADER_BYTES = 17 * RAW_SECTOR;

/** Byte offset of the 2048 user-data bytes inside a raw sector: Mode 1 or Mode 2 (XA Form 1). */
export type RawDataOffset = 16 | 24;

/** Every raw data sector starts with this 12-byte sync pattern; audio sectors don't. */
const SYNC = [0x00, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x00];

function hasSync(bytes: Uint8Array, offset: number): boolean {
  if (offset + SYNC.length > bytes.length) return false;
  return SYNC.every((b, i) => bytes[offset + i] === b);
}

/** Mode byte (offset 15 of a raw sector) → where its user data starts. */
function dataOffsetForMode(mode: number): RawDataOffset | null {
  if (mode === 1) return 16;
  if (mode === 2) return 24;
  return null;
}

function hasIsoSignature(bytes: Uint8Array, offset: number): boolean {
  const sig = 'CD001';
  if (offset + 1 + sig.length > bytes.length) return false;
  for (let i = 0; i < sig.length; i++) {
    if (bytes[offset + 1 + i] !== sig.charCodeAt(i)) return false;
  }
  return true;
}

export interface ImageClass {
  kind: DriveKind;
  /** Set when the image is a raw CD rip that must be converted before use. */
  rawDataOffset?: RawDataOffset;
}

/**
 * Decide what an image is from its name, size and first HEADER_BYTES. Content
 * wins over extension, so a raw `.bin` (or a mislabelled `.iso`/`.img`) is
 * recognised as a CD.
 */
export function classifyImage(name: string, size: number, header: Uint8Array): ImageClass {
  if (hasSync(header, 0)) {
    const offset = dataOffsetForMode(header[15]);
    if (offset) return { kind: 'cdrom', rawDataOffset: offset };
  }
  if (hasIsoSignature(header, 16 * ISO_SECTOR)) return { kind: 'cdrom' };
  return { kind: detectDriveKind(name, size) };
}

/** "Crazy About Corn (Track 1).bin" → "Crazy About Corn (Track 1).iso" */
export function isoName(name: string): string {
  const dot = name.lastIndexOf('.');
  return `${dot > 0 ? name.slice(0, dot) : name}.iso`;
}

/**
 * Strip whole raw sectors down to their 2048 data bytes. Stops at the first
 * sector without a sync header: that's where CD-audio tracks begin on a
 * mixed-mode disc, and v86 can't play those anyway.
 */
export function cookSectors(
  raw: Uint8Array,
  dataOffset: RawDataOffset
): { data: Bytes; ended: boolean } {
  const count = Math.floor(raw.length / RAW_SECTOR);
  const out = new Uint8Array(count * ISO_SECTOR);
  let n = 0;
  for (; n < count; n++) {
    const src = n * RAW_SECTOR;
    if (!hasSync(raw, src)) break;
    out.set(raw.subarray(src + dataOffset, src + dataOffset + ISO_SECTOR), n * ISO_SECTOR);
  }
  return { data: out.subarray(0, n * ISO_SECTOR), ended: n < count };
}

const CHUNK_SECTORS = 2048; // ~4.6 MB of raw input per read

/**
 * Stream a raw BIN into ISO chunks without holding the whole disc in memory.
 * Returns the number of 2048-byte sectors written.
 */
export async function convertRawCd(
  source: Blob,
  dataOffset: RawDataOffset,
  write: (chunk: Bytes) => Promise<void>,
  onProgress?: (fraction: number) => void
): Promise<number> {
  const chunkBytes = CHUNK_SECTORS * RAW_SECTOR;
  let sectors = 0;
  for (let pos = 0; pos + RAW_SECTOR <= source.size; pos += chunkBytes) {
    const raw = new Uint8Array(await source.slice(pos, pos + chunkBytes).arrayBuffer());
    const { data, ended } = cookSectors(raw, dataOffset);
    if (data.length) await write(data);
    sectors += data.length / ISO_SECTOR;
    onProgress?.(Math.min(1, (pos + chunkBytes) / source.size));
    if (ended) break;
  }
  return sectors;
}
