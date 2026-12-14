import { describe, it, expect } from 'vitest';
import {
  BOOT_ORDER,
  DEFAULT_SETTINGS,
  buildV86Options,
  createBlankDisk,
  detectDriveKind,
  formatBytes,
  resolveBootOrder,
  validateMedia,
} from '../config';

describe('detectDriveKind', () => {
  it('treats .iso as CD-ROM regardless of size', () => {
    expect(detectDriveKind('WIN95.ISO', 650 * 1024 * 1024)).toBe('cdrom');
    expect(detectDriveKind('tiny.iso', 1474560)).toBe('cdrom');
  });

  it('treats floppy extensions and standard floppy sizes as floppy', () => {
    expect(detectDriveKind('boot.ima', 12345)).toBe('fda');
    expect(detectDriveKind('disk.vfd', 1474560)).toBe('fda');
    expect(detectDriveKind('bootdisk.img', 1474560)).toBe('fda');
    expect(detectDriveKind('dmf.img', 1720320)).toBe('fda');
  });

  it('treats other images as hard disks', () => {
    expect(detectDriveKind('win95.img', 300 * 1024 * 1024)).toBe('hda');
    expect(detectDriveKind('noext', 10 * 1024 * 1024)).toBe('hda');
  });
});

describe('resolveBootOrder', () => {
  const blob = new Blob(['x']);
  const disk = new ArrayBuffer(512);

  it('honours an explicit choice', () => {
    expect(resolveBootOrder('cdrom', { fda: blob })).toBe(BOOT_ORDER.cdrom);
    expect(resolveBootOrder('hda', {})).toBe(BOOT_ORDER.hda);
  });

  it('auto prefers floppy, then hard disk, then CD', () => {
    expect(resolveBootOrder('auto', { fda: blob, hda: disk, cdrom: blob })).toBe(BOOT_ORDER.fda);
    expect(resolveBootOrder('auto', { hda: disk, cdrom: blob })).toBe(BOOT_ORDER.hda);
    expect(resolveBootOrder('auto', { cdrom: blob })).toBe(BOOT_ORDER.cdrom);
  });
});

describe('validateMedia', () => {
  it('requires at least one image', () => {
    expect(validateMedia({})).toMatch(/at least one/);
  });

  it('rejects hard disks that are not sector-aligned', () => {
    expect(validateMedia({ hda: new ArrayBuffer(1000) })).toMatch(/512/);
  });

  it('accepts valid media', () => {
    expect(validateMedia({ hda: createBlankDisk(1) })).toBeNull();
    expect(validateMedia({ cdrom: new Blob(['x']) })).toBeNull();
  });
});

describe('buildV86Options', () => {
  const env = {
    wasmUrl: '/v86.wasm',
    biosUrl: '/bios/seabios.bin',
    vgaBiosUrl: '/bios/vgabios.bin',
    screen: {} as HTMLElement,
  };

  it('maps settings to v86 option units', () => {
    const opts = buildV86Options(DEFAULT_SETTINGS, { cdrom: new Blob(['x']) }, env);
    expect(opts.memory_size).toBe(64 * 1024 * 1024);
    expect(opts.vga_memory_size).toBe(8 * 1024 * 1024);
    expect(opts.acpi).toBe(false);
    expect(opts.bios).toEqual({ url: '/bios/seabios.bin' });
    expect(opts.wasm_path).toBe('/v86.wasm');
    expect(opts.boot_order).toBe(BOOT_ORDER.cdrom);
  });

  it('only includes drives that have media, passing the same buffer through', () => {
    const hda = createBlankDisk(1);
    const opts = buildV86Options(DEFAULT_SETTINGS, { hda }, env);
    expect((opts.hda as { buffer: ArrayBuffer }).buffer).toBe(hda);
    expect(opts.cdrom).toBeUndefined();
    expect(opts.fda).toBeUndefined();
  });
});

describe('formatBytes', () => {
  it('formats human-readable sizes', () => {
    expect(formatBytes(500)).toBe('500 B');
    expect(formatBytes(1474560)).toBe('1.4 MB');
    expect(formatBytes(650 * 1024 * 1024)).toBe('650 MB');
    expect(formatBytes(2 * 1024 ** 3)).toBe('2.0 GB');
  });
});
