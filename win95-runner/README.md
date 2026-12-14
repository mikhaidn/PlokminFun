# Retro PC — x86 Image Runner

Boot your own Windows 95, DOS or other x86 disk images in the browser. A thin
PWA shell around the [v86](https://github.com/copy/v86) emulator (x86 → WASM JIT).

Live: `/PlokminFun/win95/` · Dev: `npm run dev:win95`

## What it does

- **Drives:** floppy (A:), hard disk (C:), CD-ROM (D:). Add `.iso`, `.bin`, `.img`, `.ima`,
  `.vfd`…; the drive is guessed from content, then extension/size (`src/cdimage.ts →
  classifyImage`).
- **BIN/CUE rips:** raw 2352-byte-sector `.bin` files (Mode 1 or Mode 2/XA) are converted to
  a plain `.iso` on import, streamed in chunks. Conversion stops at the first CD-audio
  sector, so mixed-mode discs keep their data track. No `.cue` needed.
- **Change CD while running:** the toolbar's 💿 D: picker swaps or ejects the disc live, and
  *Add CD…* imports a new one straight into the drive.
- **Library:** images are copied into the Origin Private File System, so a 600 MB ISO
  is picked once and survives reloads. Falls back to session-only memory where OPFS
  writes aren't supported.
- **Hard disk persistence:** C: is loaded into an `ArrayBuffer` that v86 writes into
  in place. *Save disk* writes it back to OPFS; *Download disk* exports it. The app
  warns on power-off/unload if the guest wrote to C: since the last save.
- **Save/Load state:** full machine snapshot to OPFS, keyed by drives + RAM.
- **Win95-ready disk** (504 MB, default): already partitioned (ending on the last cylinder the
  BIOS reports, as fdisk would) and FAT16-formatted
  (`src/fatdisk.ts`, MBR source in `src/mbr.asm`), so Win95 Setup installs without fdisk/format.
  Its boot sector hands back to the BIOS until Windows is installed, so *Auto* boot order
  falls through to the setup CD.
- **Blank disks** (256 MB – 1 GB, unformatted) for other OSes.
- **Offline:** the ~2 MB wasm core and BIOS ROMs are precached by the service worker.

No images are bundled or uploaded — users supply their own.

## Windows 95 notes

- Easiest path: a pre-installed Win95 hard disk image, boot from hard disk.
- From CD: Win95 ISO in D:, *504 MB, formatted for Windows 95* in C:, boot order Auto.
  Bootable (OSR2) CDs start setup; retail CDs need a Win95/98 boot floppy in A:, then
  `d:\setup`. *Save disk* when it finishes.
- Then add a game's `.bin`/`.iso` and insert it with the D: picker. CD-audio tracks are
  dropped (v86 has no CD audio).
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
