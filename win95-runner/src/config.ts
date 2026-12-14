/**
 * Pure machine-configuration logic: media detection, boot order and the
 * translation from UI settings to v86 constructor options. No DOM, no v86
 * import, so it is fully unit-testable.
 */

export type DriveKind = 'cdrom' | 'hda' | 'fda';

/** Standard raw floppy image sizes (160K – 2.88M, incl. DMF 1.68M). */
export const FLOPPY_SIZES = [
  163840, 184320, 327680, 368640, 737280, 1228800, 1474560, 1720320, 2949120,
];

const SECTOR = 512;

/** Guess which drive an image belongs in from its name and size. */
export function detectDriveKind(name: string, size: number): DriveKind {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (ext === 'iso' || ext === 'cdr') return 'cdrom';
  if (['ima', 'vfd', 'flp', 'dsk'].includes(ext)) return 'fda';
  if (FLOPPY_SIZES.includes(size)) return 'fda';
  return 'hda';
}

export type BootOrderKey = 'auto' | 'cdrom' | 'hda' | 'fda';

/** v86 BootOrder values (see v86.d.ts): one hex digit per device, first boots first. */
export const BOOT_ORDER = {
  cdrom: 0x123, // CD, hard disk, floppy
  hda: 0x132, // hard disk, CD, floppy
  fda: 0x321, // floppy, hard disk, CD
} as const;

export interface MachineSettings {
  memoryMB: number;
  vgaMemoryMB: number;
  bootOrder: BootOrderKey;
  acpi: boolean;
}

/** Defaults tuned for Windows 95: 64 MB RAM, no ACPI (95 predates it). */
export const DEFAULT_SETTINGS: MachineSettings = {
  memoryMB: 64,
  vgaMemoryMB: 8,
  bootOrder: 'auto',
  acpi: false,
};

export const MEMORY_CHOICES = [16, 32, 64, 128, 256];

export interface Media {
  cdrom?: Blob;
  /** Hard disk is held as an ArrayBuffer: v86 writes guest changes into it in place. */
  hda?: ArrayBuffer;
  fda?: Blob;
}

/**
 * 'auto' picks the device most likely intended to boot: a floppy (boot
 * disk for an installer), else the hard disk, else the CD.
 */
export function resolveBootOrder(key: BootOrderKey, media: Media): number {
  if (key !== 'auto') return BOOT_ORDER[key];
  if (media.fda) return BOOT_ORDER.fda;
  if (media.hda) return BOOT_ORDER.hda;
  return BOOT_ORDER.cdrom;
}

/** Returns a user-facing problem with the media, or null if bootable. */
export function validateMedia(media: Media): string | null {
  if (!media.cdrom && !media.hda && !media.fda) {
    return 'Insert at least one image (CD-ROM, hard disk or floppy) to boot.';
  }
  if (media.hda && media.hda.byteLength % SECTOR !== 0) {
    return 'Hard disk image size must be a multiple of 512 bytes (raw .img only).';
  }
  return null;
}

export function createBlankDisk(sizeMB: number): ArrayBuffer {
  return new ArrayBuffer(sizeMB * 1024 * 1024);
}

export interface Environment {
  wasmUrl: string;
  biosUrl: string;
  vgaBiosUrl: string;
  screen: HTMLElement;
}

/** Shape matches v86's V86Options; images typed loosely since v86 accepts File at runtime. */
export function buildV86Options(settings: MachineSettings, media: Media, env: Environment) {
  const opts: Record<string, unknown> = {
    wasm_path: env.wasmUrl,
    bios: { url: env.biosUrl },
    vga_bios: { url: env.vgaBiosUrl },
    memory_size: settings.memoryMB * 1024 * 1024,
    vga_memory_size: settings.vgaMemoryMB * 1024 * 1024,
    screen: { container: env.screen },
    acpi: settings.acpi,
    boot_order: resolveBootOrder(settings.bootOrder, media),
    autostart: true,
  };
  if (media.cdrom) opts.cdrom = { buffer: media.cdrom };
  if (media.hda) opts.hda = { buffer: media.hda };
  if (media.fda) opts.fda = { buffer: media.fda };
  return opts;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}
