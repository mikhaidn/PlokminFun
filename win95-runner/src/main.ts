import './styles.css';
import { V86 } from 'v86';
import wasmUrl from 'v86/build/v86.wasm?url';
import {
  DEFAULT_SETTINGS,
  MEMORY_CHOICES,
  buildV86Options,
  createBlankDisk,
  formatBytes,
  validateMedia,
  type BootOrderKey,
  type DriveKind,
  type MachineSettings,
  type Media,
} from './config';
import { createWin95Disk } from './fatdisk';
import { HEADER_BYTES, classifyImage, convertRawCd, isoName } from './cdimage';
import {
  deleteImage,
  getImage,
  getState,
  listImages,
  opfsSupported,
  requestPersistence,
  saveImage,
  saveImageChunks,
  saveState,
  type StoredImage,
} from './storage';

const BASE = import.meta.env.BASE_URL;
const PREFS_KEY = 'plokmin-win95-prefs';
const DRIVES: DriveKind[] = ['fda', 'hda', 'cdrom'];
// Ctrl down, Alt down, Del down, then releases
const CTRL_ALT_DEL = [0x1d, 0x38, 0x53, 0xd3, 0xb8, 0x9d];

interface Prefs {
  slots: Record<DriveKind, string>;
  settings: MachineSettings;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function loadPrefs(): Prefs {
  const fallback: Prefs = { slots: { fda: '', hda: '', cdrom: '' }, settings: DEFAULT_SETTINGS };
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null');
    if (!raw) return fallback;
    return {
      slots: { ...fallback.slots, ...raw.slots },
      settings: { ...DEFAULT_SETTINGS, ...raw.settings },
    };
  } catch {
    return fallback;
  }
}

const prefs = loadPrefs();
const savePrefs = () => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));

let library: StoredImage[] = [];
let emulator: V86 | null = null;
let hdaBuffer: ArrayBuffer | null = null;
let hdaDirty = false;
let statsTimer = 0;

// ---------- Setup screen ----------

function setSetupStatus(msg: string) {
  $('setup-status').textContent = msg;
}

function renderLibrary() {
  for (const kind of DRIVES) {
    const select = $<HTMLSelectElement>(`slot-${kind}`);
    select.replaceChildren(new Option('(empty)', ''));
    for (const img of library) {
      select.add(new Option(`${img.name} — ${formatBytes(img.size)}`, img.name));
    }
    if (!library.some((i) => i.name === prefs.slots[kind])) prefs.slots[kind] = '';
    select.value = prefs.slots[kind];
  }

  renderRunCdrom();

  const list = $('library');
  list.replaceChildren(
    ...library.map((img) => {
      const li = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = `${img.name} (${formatBytes(img.size)})`;
      const del = document.createElement('button');
      del.className = 'btn small';
      del.textContent = 'Delete';
      del.addEventListener('click', async () => {
        if (!confirm(`Delete "${img.name}" from browser storage?`)) return;
        await deleteImage(img.name);
        await refreshLibrary();
      });
      li.append(label, del);
      return li;
    })
  );
  savePrefs();
}

async function refreshLibrary() {
  library = await listImages();
  renderLibrary();
}

/**
 * Copy a picked file into the library, converting raw CD rips (.bin with
 * 2352-byte sectors) to ISO on the way. Returns the stored name and drive.
 */
async function importFile(
  file: File,
  status: (msg: string) => void
): Promise<{ name: string; kind: DriveKind }> {
  const header = new Uint8Array(await file.slice(0, HEADER_BYTES).arrayBuffer());
  const { kind, rawDataOffset } = classifyImage(file.name, file.size, header);
  if (!rawDataOffset) {
    status(`Copying ${file.name} (${formatBytes(file.size)})…`);
    await saveImage(file.name, file);
    return { name: file.name, kind };
  }
  const name = isoName(file.name);
  status(`Converting ${file.name} to ${name}…`);
  await saveImageChunks(name, (write) =>
    convertRawCd(file, rawDataOffset, write, (p) =>
      status(`Converting ${file.name} to ${name}… ${Math.round(p * 100)}%`)
    ).then(() => undefined)
  );
  return { name, kind };
}

async function addFiles(files: FileList) {
  const notes: string[] = [];
  for (const file of Array.from(files)) {
    if (/\.cue$/i.test(file.name)) {
      notes.push(`${file.name} skipped: add the .bin instead (no .cue needed).`);
      continue;
    }
    try {
      const { name, kind } = await importFile(file, setSetupStatus);
      prefs.slots[kind] = name;
      if (name !== file.name) notes.push(`${file.name} converted to ${name} for the CD-ROM.`);
    } catch (err) {
      setSetupStatus(`Couldn't store ${file.name}: ${(err as Error).message}`);
      return;
    }
  }
  setSetupStatus(notes.join(' '));
  await refreshLibrary();
}

/** `size` is a megabyte count for a raw blank disk, or 'win95' for the pre-formatted one. */
async function addBlankDisk(size: string) {
  const base = size === 'win95' ? 'win95-c-504MB' : `blank-${size}MB`;
  let name = `${base}.img`;
  for (let n = 2; library.some((i) => i.name === name); n++) name = `${base}-${n}.img`;
  setSetupStatus(`Creating ${name}…`);
  try {
    await saveImage(name, size === 'win95' ? createWin95Disk() : createBlankDisk(Number(size)));
    prefs.slots.hda = name;
    setSetupStatus('');
  } catch (err) {
    setSetupStatus(`Couldn't create disk: ${(err as Error).message}`);
  }
  await refreshLibrary();
}

function initSettings() {
  const mem = $<HTMLSelectElement>('memory');
  for (const mb of MEMORY_CHOICES) mem.add(new Option(`${mb} MB`, String(mb)));
  mem.value = String(prefs.settings.memoryMB);
  mem.addEventListener('change', () => {
    prefs.settings.memoryMB = Number(mem.value);
    savePrefs();
  });

  const boot = $<HTMLSelectElement>('boot-order');
  boot.value = prefs.settings.bootOrder;
  boot.addEventListener('change', () => {
    prefs.settings.bootOrder = boot.value as BootOrderKey;
    savePrefs();
  });

  const acpi = $<HTMLInputElement>('acpi');
  acpi.checked = prefs.settings.acpi;
  acpi.addEventListener('change', () => {
    prefs.settings.acpi = acpi.checked;
    savePrefs();
  });

  for (const kind of DRIVES) {
    $<HTMLSelectElement>(`slot-${kind}`).addEventListener('change', (e) => {
      prefs.slots[kind] = (e.target as HTMLSelectElement).value;
      savePrefs();
    });
  }
}

// ---------- Machine ----------

/** The disc currently in the running machine's D: drive ('' = empty). */
let runCdrom = '';

function renderRunCdrom() {
  const select = $<HTMLSelectElement>('run-cdrom');
  select.replaceChildren(new Option('(empty)', ''));
  for (const img of library) select.add(new Option(img.name, img.name));
  select.value = library.some((i) => i.name === runCdrom) ? runCdrom : '';
}

/** Swap the disc in D: while the machine runs, like opening the tray. */
async function changeCdrom(name: string) {
  if (!emulator) return;
  try {
    if (!name) {
      emulator.eject_cdrom();
    } else {
      const file = await getImage(name);
      if (!file) throw new Error('image not found');
      await emulator.set_cdrom({ buffer: file } as unknown as Parameters<V86['set_cdrom']>[0]);
    }
    runCdrom = name;
    // Remember it for next power-on too, e.g. the game disc after installing Windows.
    prefs.slots.cdrom = name;
    savePrefs();
    setRunStatus(name ? `Inserted ${name} in D:` : 'Ejected D:');
  } catch (err) {
    setRunStatus(`Couldn't change CD: ${(err as Error).message}`);
  }
  renderRunCdrom();
}

async function addRunCdrom(file: File) {
  try {
    const { name, kind } = await importFile(file, setRunStatus);
    library = await listImages();
    if (
      kind !== 'cdrom' &&
      !confirm(`${name} doesn't look like a CD image. Insert it in D: anyway?`)
    ) {
      renderRunCdrom();
      setRunStatus(`${name} added to the library`);
      return;
    }
    await changeCdrom(name);
  } catch (err) {
    setRunStatus(`Couldn't add ${file.name}: ${(err as Error).message}`);
  }
}

function setRunStatus(msg: string) {
  $('run-status').textContent = msg;
}

/** Stable key so a saved state is only offered back with the same drives + RAM. */
function stateSlot(): string {
  const raw = `${prefs.slots.fda}|${prefs.slots.hda}|${prefs.slots.cdrom}|${prefs.settings.memoryMB}`;
  return raw.replace(/[^a-z0-9._|-]/gi, '_').replace(/\|/g, '__') + '.state';
}

async function powerOn() {
  setSetupStatus('Loading images…');
  const media: Media = {};
  try {
    if (prefs.slots.cdrom) media.cdrom = (await getImage(prefs.slots.cdrom)) ?? undefined;
    if (prefs.slots.fda) media.fda = (await getImage(prefs.slots.fda)) ?? undefined;
    if (prefs.slots.hda) {
      const file = await getImage(prefs.slots.hda);
      // Own the buffer: v86 writes guest disk changes straight into it.
      if (file) media.hda = await file.arrayBuffer();
    }
  } catch (err) {
    setSetupStatus(`Couldn't load images: ${(err as Error).message}`);
    return;
  }

  const problem = validateMedia(media);
  if (problem) {
    setSetupStatus(problem);
    return;
  }
  setSetupStatus('');
  hdaBuffer = media.hda ?? null;
  hdaDirty = false;

  $('setup').hidden = true;
  $('machine').hidden = false;
  for (const id of ['save-disk', 'download-disk']) $<HTMLButtonElement>(id).disabled = !hdaBuffer;
  $<HTMLButtonElement>('eject-fda').disabled = !media.fda;
  runCdrom = media.cdrom ? prefs.slots.cdrom : '';
  renderRunCdrom();
  $<HTMLButtonElement>('load-state').disabled = !(await getState(stateSlot()));

  const options = buildV86Options(prefs.settings, media, {
    wasmUrl,
    biosUrl: `${BASE}bios/seabios.bin`,
    vgaBiosUrl: `${BASE}bios/vgabios.bin`,
    screen: $('screen'),
  });
  setRunStatus('Starting…');
  const emu = new V86(options as ConstructorParameters<typeof V86>[0]);
  emulator = emu;

  emu.add_listener('emulator-started', () => {
    setRunStatus('Running');
    $('pause').textContent = '⏸ Pause';
  });
  emu.add_listener('emulator-stopped', () => {
    setRunStatus('Paused');
    $('pause').textContent = '▶ Resume';
  });
  emu.add_listener('screen-set-size', ([w, h, bpp]) => {
    $('resolution').textContent = bpp ? `${w}×${h} ${bpp}-bit` : `Text ${w}×${h}`;
  });
  emu.add_listener('ide-write-end', ([channel]) => {
    if (channel === 0) hdaDirty = true;
  });

  let lastCount = 0;
  let lastTime = performance.now();
  statsTimer = window.setInterval(() => {
    if (!emulator) return;
    const count = emulator.get_instruction_counter();
    const now = performance.now();
    const mips = (count - lastCount) / ((now - lastTime) * 1000);
    lastCount = count;
    lastTime = now;
    $('speed').textContent = emulator.is_running() ? `${mips.toFixed(1)} MIPS` : '';
  }, 1000);

  $('screen').focus();
}

async function withPaused<T>(fn: () => Promise<T>): Promise<T> {
  const emu = emulator!;
  const wasRunning = emu.is_running();
  if (wasRunning) await emu.stop();
  try {
    return await fn();
  } finally {
    if (wasRunning) await emu.run();
  }
}

async function saveDisk(): Promise<boolean> {
  if (!emulator || !hdaBuffer) return false;
  const buffer = hdaBuffer;
  setRunStatus('Saving disk…');
  try {
    await withPaused(() => saveImage(prefs.slots.hda, buffer));
    hdaDirty = false;
    setRunStatus(`Disk saved to ${prefs.slots.hda}`);
    return true;
  } catch (err) {
    setRunStatus(`Save failed: ${(err as Error).message}`);
    return false;
  }
}

function downloadDisk() {
  if (!hdaBuffer) return;
  const url = URL.createObjectURL(new Blob([hdaBuffer], { type: 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = prefs.slots.hda || 'disk.img';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function saveMachineState() {
  if (!emulator) return;
  setRunStatus('Saving state…');
  try {
    const state = await withPaused(() => emulator!.save_state());
    await saveState(stateSlot(), state);
    $<HTMLButtonElement>('load-state').disabled = false;
    setRunStatus(`State saved (${formatBytes(state.byteLength)})`);
  } catch (err) {
    setRunStatus(`Save state failed: ${(err as Error).message}`);
  }
}

async function loadMachineState() {
  if (!emulator) return;
  const file = await getState(stateSlot());
  if (!file) return;
  setRunStatus('Restoring state…');
  try {
    await emulator.restore_state(await file.arrayBuffer());
    // A restored state carries its own disk contents, which differ from what's stored.
    hdaDirty = !!hdaBuffer;
    setRunStatus('State restored');
  } catch (err) {
    setRunStatus(`Restore failed: ${(err as Error).message}`);
  }
}

async function powerOff() {
  if (!emulator) return;
  if (hdaDirty && confirm('Save hard disk changes to browser storage before powering off?')) {
    if (!(await saveDisk())) return;
  }
  clearInterval(statsTimer);
  await emulator.destroy();
  emulator = null;
  hdaBuffer = null;
  hdaDirty = false;
  $('machine').hidden = true;
  $('setup').hidden = false;
  $('speed').textContent = '';
  $('resolution').textContent = '';
  await refreshLibrary();
}

function initMachineControls() {
  $('pause').addEventListener('click', () => {
    if (!emulator) return;
    if (emulator.is_running()) void emulator.stop();
    else void emulator.run();
  });
  $('reset').addEventListener('click', () => emulator?.restart());
  $('cad').addEventListener('click', () => emulator?.keyboard_send_scancodes(CTRL_ALT_DEL));
  $('fullscreen').addEventListener('click', () => emulator?.screen_go_fullscreen());
  $('eject-fda').addEventListener('click', (e) => {
    emulator?.eject_fda();
    (e.target as HTMLButtonElement).disabled = true;
  });
  $<HTMLSelectElement>('run-cdrom').addEventListener('change', (e) => {
    void changeCdrom((e.target as HTMLSelectElement).value);
  });
  $<HTMLInputElement>('run-add-cdrom').addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) void addRunCdrom(file).finally(() => (input.value = ''));
  });
  $('save-disk').addEventListener('click', () => void saveDisk());
  $('download-disk').addEventListener('click', downloadDisk);
  $('save-state').addEventListener('click', () => void saveMachineState());
  $('load-state').addEventListener('click', () => void loadMachineState());
  $('power-off').addEventListener('click', () => void powerOff());
  $('screen').addEventListener('click', () => emulator?.lock_mouse());

  window.addEventListener('beforeunload', (e) => {
    if (emulator && hdaDirty) e.preventDefault();
  });
}

// ---------- Boot ----------

async function init() {
  initSettings();
  initMachineControls();

  const persistent = await opfsSupported();
  const badge = $('storage-badge');
  badge.textContent = persistent ? 'Images saved on device' : 'Session only (no OPFS)';
  badge.title = persistent
    ? 'Images are kept in this browser’s private storage between visits.'
    : 'This browser can’t store large files; re-add images each visit and use Download disk.';
  if (persistent) void requestPersistence();

  $<HTMLInputElement>('add-image').addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement;
    if (input.files?.length) void addFiles(input.files).finally(() => (input.value = ''));
  });
  $('new-disk').addEventListener('click', () =>
    addBlankDisk($<HTMLSelectElement>('blank-size').value)
  );
  $('boot').addEventListener('click', () => void powerOn());

  await refreshLibrary();
}

void init();
