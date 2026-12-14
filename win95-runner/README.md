# Retro PC — x86 Image Runner

Boot your own Windows 95, DOS or other x86 disk images in the browser. A thin
PWA shell around the [v86](https://github.com/copy/v86) emulator (x86 → WASM JIT).

Live: `/PlokminFun/win95/` · Dev: `npm run dev:win95`

## What it does

- **Drives:** floppy (A:), hard disk (C:), CD-ROM (D:). Add `.iso`, `.img`, `.ima`, `.vfd`…;
  the drive is guessed from extension/size (`src/config.ts → detectDriveKind`).
- **Library:** images are copied into the Origin Private File System, so a 600 MB ISO
  is picked once and survives reloads. Falls back to session-only memory where OPFS
  writes aren't supported.
- **Hard disk persistence:** C: is loaded into an `ArrayBuffer` that v86 writes into
  in place. *Save disk* writes it back to OPFS; *Download disk* exports it. The app
  warns on power-off/unload if the guest wrote to C: since the last save.
- **Save/Load state:** full machine snapshot to OPFS, keyed by drives + RAM.
- **Blank disks** (256 MB – 1 GB) for installing an OS from CD + boot floppy.
- **Offline:** the ~2 MB wasm core and BIOS ROMs are precached by the service worker.

No images are bundled or uploaded — users supply their own.

## Windows 95 notes

- Easiest path: a pre-installed Win95 hard disk image, boot from hard disk.
- Most retail Win95 CDs aren't bootable: boot a Win95/98 boot floppy with the ISO in
  D: and a blank disk in C:, `fdisk`, `format c:`, then `d:\setup`.
- Defaults: 64 MB RAM, ACPI off.

## Layout

| File | Role |
| --- | --- |
| `src/config.ts` | Pure logic: drive detection, boot order, v86 options (unit-tested) |
| `src/storage.ts` | OPFS image + state library with in-memory fallback |
| `src/main.ts` | UI wiring and emulator lifecycle |
| `public/bios/` | SeaBIOS + VGA BIOS from the v86 repo (LGPL) |

## Limitations

- Large hard disks are held fully in memory (1 GB disk ≈ 1 GB RAM).
- No networking, no on-screen keyboard for mobile yet.
- Saved states are tied to the v86 version; upgrading v86 may invalidate them.
