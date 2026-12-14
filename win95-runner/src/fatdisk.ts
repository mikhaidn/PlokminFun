/**
 * A blank hard disk that is already partitioned and FAT16-formatted, so
 * Windows 95 Setup can install straight onto it without a DOS boot floppy
 * for fdisk/format.
 *
 * Geometry is 1024 cylinders × 16 heads × 63 sectors (504 MB): the largest
 * disk plain BIOS CHS addressing reaches, which Win95's real-mode setup
 * phase and boot loader depend on. v86 derives its geometry from the
 * partition table we write, so the BIOS reports this layout.
 *
 * The BIOS (SeaBIOS) reports one cylinder fewer than the disk has through
 * INT 13h AH=08h, and DOS sizes the drive from that. Like DOS fdisk, the
 * partition therefore stops before the last cylinder; otherwise ScanDisk
 * flags the volume as running past the end of the drive.
 */

const SECTOR = 512;
export const WIN95_CYLINDERS = 1024;
export const HEADS = 16;
export const SECTORS_PER_TRACK = 63;
/** First partition starts on the second track, as DOS fdisk does. */
export const PARTITION_START = SECTORS_PER_TRACK;

/** Assembled from mbr.asm: load the active partition's boot sector and jump to it. */
const MBR_CODE =
  'fa31c08ed0bc007c8ed88ec0fbbe007cbf0006b90001fcf3a5ea1e060000bebe07b90400f60480750783c610e2f6eb29bd05008a74018b4c02bb007cb80102cd13730931c0cd134d75e9eb0d813efe7d55aa7505ea007c0000cd18f4ebfb';

export interface Fat16Layout {
  totalSectors: number;
  /** Cylinders the BIOS reports to DOS: one fewer than the disk has. */
  biosCylinders: number;
  partitionSectors: number;
  sectorsPerCluster: number;
  reservedSectors: number;
  rootEntries: number;
  fatSectors: number;
  clusters: number;
}

/** FAT16 parameters for a partition, using Microsoft's cluster-size table and FAT-size formula. */
export function fat16Layout(cylinders: number): Fat16Layout {
  const totalSectors = cylinders * HEADS * SECTORS_PER_TRACK;
  const biosCylinders = cylinders - 1;
  const partitionSectors = biosCylinders * HEADS * SECTORS_PER_TRACK - PARTITION_START;
  const mb = (partitionSectors * SECTOR) / (1024 * 1024);
  const sectorsPerCluster = mb <= 128 ? 4 : mb <= 256 ? 8 : mb <= 512 ? 16 : 32;
  const reservedSectors = 1;
  const rootEntries = 512;
  const rootSectors = (rootEntries * 32) / SECTOR;
  const fatSectors = Math.ceil(
    (partitionSectors - reservedSectors - rootSectors) / (256 * sectorsPerCluster + 2)
  );
  const dataSectors = partitionSectors - reservedSectors - 2 * fatSectors - rootSectors;
  return {
    totalSectors,
    biosCylinders,
    partitionSectors,
    sectorsPerCluster,
    reservedSectors,
    rootEntries,
    fatSectors,
    clusters: Math.floor(dataSectors / sectorsPerCluster),
  };
}

function writeAscii(bytes: Uint8Array, at: number, text: string) {
  for (let i = 0; i < text.length; i++) bytes[at + i] = text.charCodeAt(i);
}

/** CHS triple as stored in a partition entry: head, sector|cyl-high, cyl-low. */
function chs(lba: number): [number, number, number] {
  const cyl = Math.floor(lba / (HEADS * SECTORS_PER_TRACK));
  const head = Math.floor(lba / SECTORS_PER_TRACK) % HEADS;
  const sector = (lba % SECTORS_PER_TRACK) + 1;
  return [head, sector | ((cyl >> 2) & 0xc0), cyl & 0xff];
}

export function createWin95Disk(
  cylinders = WIN95_CYLINDERS,
  serial = Date.now() >>> 0
): ArrayBuffer {
  const layout = fat16Layout(cylinders);
  const buffer = new ArrayBuffer(layout.totalSectors * SECTOR);
  const disk = new Uint8Array(buffer);
  const view = new DataView(buffer);

  // --- MBR ---
  for (let i = 0; i < MBR_CODE.length / 2; i++) {
    disk[i] = parseInt(MBR_CODE.slice(i * 2, i * 2 + 2), 16);
  }
  const entry = 446;
  disk[entry] = 0x80; // active
  disk.set(chs(PARTITION_START), entry + 1);
  disk[entry + 4] = 0x06; // FAT16 (>= 32 MB), CHS-addressed: readable by Win95 RTM too
  disk.set(chs(PARTITION_START + layout.partitionSectors - 1), entry + 5);
  view.setUint32(entry + 8, PARTITION_START, true);
  view.setUint32(entry + 12, layout.partitionSectors, true);
  view.setUint16(510, 0xaa55, true);

  // --- FAT16 boot sector (Win95's setup replaces the boot code with its own) ---
  const vbr = PARTITION_START * SECTOR;
  disk.set([0xeb, 0x3c, 0x90], vbr);
  writeAscii(disk, vbr + 3, 'MSWIN4.1');
  view.setUint16(vbr + 11, SECTOR, true);
  disk[vbr + 13] = layout.sectorsPerCluster;
  view.setUint16(vbr + 14, layout.reservedSectors, true);
  disk[vbr + 16] = 2; // FAT copies
  view.setUint16(vbr + 17, layout.rootEntries, true);
  view.setUint16(vbr + 19, 0, true); // total sectors: see 32-bit field
  disk[vbr + 21] = 0xf8; // fixed disk
  view.setUint16(vbr + 22, layout.fatSectors, true);
  view.setUint16(vbr + 24, SECTORS_PER_TRACK, true);
  view.setUint16(vbr + 26, HEADS, true);
  view.setUint32(vbr + 28, PARTITION_START, true); // hidden sectors
  view.setUint32(vbr + 32, layout.partitionSectors, true);
  disk[vbr + 36] = 0x80; // drive number
  disk[vbr + 38] = 0x29; // extended boot signature
  view.setUint32(vbr + 39, serial, true);
  writeAscii(disk, vbr + 43, 'NO NAME    ');
  writeAscii(disk, vbr + 54, 'FAT16   ');
  // Not bootable until Windows is installed: hand back to the BIOS (int 18h)
  // so it falls through to the next boot device, e.g. the setup CD.
  disk.set([0xcd, 0x18, 0xf4, 0xeb, 0xfd], vbr + 62);
  view.setUint16(vbr + 510, 0xaa55, true);

  // --- Both FATs: media descriptor + end-of-chain markers, everything else free ---
  for (let copy = 0; copy < 2; copy++) {
    const fat = vbr + (layout.reservedSectors + copy * layout.fatSectors) * SECTOR;
    view.setUint16(fat, 0xfff8, true);
    view.setUint16(fat + 2, 0xffff, true);
  }
  // Root directory is already empty (zeros).
  return buffer;
}
