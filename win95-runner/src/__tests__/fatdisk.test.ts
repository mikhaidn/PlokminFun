// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  HEADS,
  PARTITION_START,
  SECTORS_PER_TRACK,
  createWin95Disk,
  fat16Layout,
} from '../fatdisk';

describe('fat16Layout', () => {
  it('matches what DOS format picks for the 504 MB Win95 disk', () => {
    expect(fat16Layout(1024)).toEqual({
      totalSectors: 1024 * 16 * 63,
      biosCylinders: 1023,
      // Ends on the last cylinder the BIOS reports, as DOS fdisk would
      partitionSectors: 1023 * 16 * 63 - 63,
      sectorsPerCluster: 16, // 8 KB clusters for 256–512 MB
      reservedSectors: 1,
      rootEntries: 512,
      fatSectors: 252,
      clusters: 64411,
    });
  });

  it('keeps the cluster count in FAT16 range', () => {
    for (const cyl of [70, 130, 260, 520, 1024]) {
      const { clusters, fatSectors } = fat16Layout(cyl);
      expect(clusters).toBeGreaterThan(4084);
      expect(clusters).toBeLessThan(65525);
      // FAT must have an entry for every cluster plus the two reserved ones
      expect(fatSectors * 256).toBeGreaterThanOrEqual(clusters + 2);
    }
  });
});

describe('createWin95Disk', () => {
  const CYL = 130; // ~64 MB keeps the test light
  const disk = new Uint8Array(createWin95Disk(CYL, 0xdeadbeef));
  const view = new DataView(disk.buffer);
  const layout = fat16Layout(CYL);
  const vbr = PARTITION_START * 512;

  it('is exactly cylinders × heads × sectors long', () => {
    expect(disk.length).toBe(CYL * HEADS * SECTORS_PER_TRACK * 512);
  });

  it('has a bootable MBR with one active FAT16 partition', () => {
    expect(view.getUint16(510, true)).toBe(0xaa55);
    expect(disk[0]).toBe(0xfa); // MBR code present (cli)
    const e = 446;
    expect(disk[e]).toBe(0x80);
    expect(disk[e + 4]).toBe(0x06);
    expect(view.getUint32(e + 8, true)).toBe(PARTITION_START);
    expect(view.getUint32(e + 12, true)).toBe(layout.partitionSectors);
    // start CHS 0/1/1
    expect([disk[e + 1], disk[e + 2], disk[e + 3]]).toEqual([1, 1, 0]);
    // end CHS: head 15, sector 63 (v86 derives 16×63 geometry from this) on the last
    // cylinder the BIOS reports, which is one short of the disk's real last cylinder
    const endCyl = disk[e + 7] | ((disk[e + 6] & 0xc0) << 2);
    expect([disk[e + 5], disk[e + 6] & 0x3f, endCyl]).toEqual([15, 63, CYL - 2]);
    expect(PARTITION_START + layout.partitionSectors).toBe((CYL - 1) * HEADS * SECTORS_PER_TRACK);
    // other entries empty
    expect(disk.subarray(e + 16, 510).every((b) => b === 0)).toBe(true);
  });

  it('has a FAT16 boot sector whose BPB matches the layout', () => {
    expect(view.getUint16(vbr + 510, true)).toBe(0xaa55);
    expect(view.getUint16(vbr + 11, true)).toBe(512);
    expect(disk[vbr + 13]).toBe(layout.sectorsPerCluster);
    expect(view.getUint16(vbr + 14, true)).toBe(1);
    expect(disk[vbr + 16]).toBe(2);
    expect(view.getUint16(vbr + 17, true)).toBe(512);
    expect(disk[vbr + 21]).toBe(0xf8);
    expect(view.getUint16(vbr + 22, true)).toBe(layout.fatSectors);
    expect(view.getUint16(vbr + 24, true)).toBe(63);
    expect(view.getUint16(vbr + 26, true)).toBe(16);
    expect(view.getUint32(vbr + 28, true)).toBe(PARTITION_START);
    expect(view.getUint32(vbr + 32, true)).toBe(layout.partitionSectors);
    expect(view.getUint32(vbr + 39, true)).toBe(0xdeadbeef);
    expect(String.fromCharCode(...disk.subarray(vbr + 54, vbr + 62))).toBe('FAT16   ');
    // jump lands on int 18h (fall through to the next boot device)
    expect([disk[vbr], disk[vbr + 1]]).toEqual([0xeb, 0x3c]);
    expect([disk[vbr + 62], disk[vbr + 63]]).toEqual([0xcd, 0x18]);
  });

  it('initialises both FATs and leaves the root directory empty', () => {
    for (const copy of [0, 1]) {
      const fat = vbr + (1 + copy * layout.fatSectors) * 512;
      expect(view.getUint16(fat, true)).toBe(0xfff8);
      expect(view.getUint16(fat + 2, true)).toBe(0xffff);
      expect(view.getUint16(fat + 4, true)).toBe(0);
    }
    const root = vbr + (1 + 2 * layout.fatSectors) * 512;
    expect(disk.subarray(root, root + 512 * 32).every((b) => b === 0)).toBe(true);
  });
});
