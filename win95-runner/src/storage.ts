/**
 * Image library backed by the Origin Private File System, so multi-hundred-MB
 * ISOs and disk images survive reloads without re-picking them. Falls back to
 * an in-memory library where OPFS writes are unsupported.
 */

export interface StoredImage {
  name: string;
  size: number;
  file: File;
}

const MEDIA_DIR = 'media';
const STATE_DIR = 'states';

let cachedSupport: boolean | undefined;

export async function opfsSupported(): Promise<boolean> {
  if (cachedSupport !== undefined) return cachedSupport;
  try {
    cachedSupport =
      typeof navigator.storage?.getDirectory === 'function' &&
      typeof FileSystemFileHandle !== 'undefined' &&
      'createWritable' in FileSystemFileHandle.prototype;
    if (cachedSupport) await navigator.storage.getDirectory();
  } catch {
    cachedSupport = false;
  }
  return cachedSupport;
}

/** Ask the browser not to evict our (large) images under storage pressure. */
export async function requestPersistence(): Promise<void> {
  try {
    await navigator.storage?.persist?.();
  } catch {
    // best effort
  }
}

async function dir(name: string): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(name, { create: true });
}

const memory = new Map<string, File>();

async function write(dirName: string, name: string, data: Blob | ArrayBuffer): Promise<File> {
  if (!(await opfsSupported())) {
    const file = new File([data], name);
    memory.set(`${dirName}/${name}`, file);
    return file;
  }
  const handle = await (await dir(dirName)).getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  try {
    await writable.write(data);
    await writable.close();
  } catch (err) {
    await writable.abort().catch(() => {});
    throw err;
  }
  return handle.getFile();
}

/**
 * Write a file piece by piece so a multi-hundred-MB conversion never sits in
 * memory whole (except in the no-OPFS fallback, which is memory by definition).
 */
async function writeChunks(
  dirName: string,
  name: string,
  produce: (write: (chunk: Uint8Array<ArrayBuffer>) => Promise<void>) => Promise<void>
): Promise<File> {
  if (!(await opfsSupported())) {
    const parts: Uint8Array<ArrayBuffer>[] = [];
    await produce(async (chunk) => void parts.push(chunk.slice()));
    const file = new File(parts, name);
    memory.set(`${dirName}/${name}`, file);
    return file;
  }
  const handle = await (await dir(dirName)).getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  try {
    await produce((chunk) => writable.write(chunk));
    await writable.close();
  } catch (err) {
    await writable.abort().catch(() => {});
    throw err;
  }
  return handle.getFile();
}

async function read(dirName: string, name: string): Promise<File | null> {
  if (!(await opfsSupported())) return memory.get(`${dirName}/${name}`) ?? null;
  try {
    const handle = await (await dir(dirName)).getFileHandle(name);
    return await handle.getFile();
  } catch {
    return null;
  }
}

export async function listImages(): Promise<StoredImage[]> {
  const out: StoredImage[] = [];
  if (!(await opfsSupported())) {
    for (const [key, file] of memory) {
      if (key.startsWith(`${MEDIA_DIR}/`)) out.push({ name: file.name, size: file.size, file });
    }
  } else {
    const d = await dir(MEDIA_DIR);
    // entries() is widely supported but not yet in every TS DOM lib
    const iter = (d as unknown as { values(): AsyncIterable<FileSystemHandle> }).values();
    for await (const entry of iter) {
      if (entry.kind !== 'file') continue;
      const file = await (entry as FileSystemFileHandle).getFile();
      out.push({ name: entry.name, size: file.size, file });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export const saveImage = (name: string, data: Blob | ArrayBuffer) => write(MEDIA_DIR, name, data);
export const getImage = (name: string) => read(MEDIA_DIR, name);
export const saveImageChunks = (
  name: string,
  produce: (write: (chunk: Uint8Array<ArrayBuffer>) => Promise<void>) => Promise<void>
) => writeChunks(MEDIA_DIR, name, produce);

export async function deleteImage(name: string): Promise<void> {
  if (!(await opfsSupported())) {
    memory.delete(`${MEDIA_DIR}/${name}`);
    return;
  }
  await (await dir(MEDIA_DIR)).removeEntry(name);
}

export const saveState = (slot: string, data: ArrayBuffer) => write(STATE_DIR, slot, data);
export const getState = (slot: string) => read(STATE_DIR, slot);
