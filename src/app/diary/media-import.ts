import type { Part } from './diary-store';
import type { Media } from './media';

const LONGEST = 2048;
const PREVIEW = 900;
export const LARGEST_VIDEO = 150 * 1024 * 1024;

/** Says why a file can't be added, in words for the owner. */
export class ImportError extends Error {}

export interface Import {
  media: Pick<Media, 'id' | 'kind' | 'type' | 'previewType' | 'aspect' | 'seconds'>;
  files: Record<Part, Uint8Array<ArrayBuffer>>;
}

const newId = () => crypto.randomUUID().replaceAll('-', '');
const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

interface Source {
  picture: CanvasImageSource;
  width: number;
  height: number;
}

/** A copy that is at most so large, without anything else the file held, such as the place. */
async function copy({ picture, width, height }: Source, longest: number, clear: boolean) {
  const scale = Math.min(1, longest / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);
  const type = clear ? 'image/webp' : 'image/jpeg';
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.88));
  if (!blob) throw new ImportError('This photo is too large for the browser to handle.');
  return blob;
}

/** Whether any part of a picture can be seen through. */
function seeThrough({ picture, width, height }: Source): boolean {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 48;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(picture, 0, 0, width, height, 0, 0, 48, 48);
  return ctx.getImageData(0, 0, 48, 48).data.some((value, i) => i % 4 === 3 && value < 250);
}

async function importPhoto(file: File): Promise<Import> {
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => {
    throw new ImportError(
      /hei[cf]/i.test(file.type + file.name)
        ? 'This browser can’t open HEIC photos. Save it as JPEG first.'
        : `“${file.name}” isn’t a photo this browser can open.`,
    );
  });
  try {
    const source = { picture: image, width: image.width, height: image.height };
    const clear = file.type !== 'image/jpeg' && seeThrough(source);
    const full = await copy(source, LONGEST, clear);
    const preview = await copy(source, PREVIEW, clear);
    return {
      media: {
        id: newId(),
        kind: 'photo',
        type: full.type,
        previewType: preview.type,
        aspect: image.width / image.height,
      },
      files: { f: await bytesOf(full), p: await bytesOf(preview) },
    };
  } finally {
    image.close();
  }
}

const happens = (target: HTMLVideoElement, event: string) =>
  new Promise<void>((resolve, reject) => {
    const late = setTimeout(() => reject(new Error('Too slow')), 15_000);
    target.addEventListener(event, () => (clearTimeout(late), resolve()), { once: true });
    target.addEventListener('error', () => (clearTimeout(late), reject(new Error('Unreadable'))), {
      once: true,
    });
  });

async function importVideo(file: File): Promise<Import> {
  if (file.size > LARGEST_VIDEO) {
    throw new ImportError(`“${file.name}” is too large. Videos can be up to 150 MB.`);
  }
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  try {
    const ready = happens(video, 'loadeddata');
    video.src = url;
    await ready;
    if (!video.videoWidth) throw new Error('No picture');
    const seconds = Number.isFinite(video.duration) ? video.duration : undefined;
    // The very first moment is often black.
    const sought = happens(video, 'seeked');
    video.currentTime = Math.min(1, (seconds ?? 0) / 3);
    await sought;
    const { videoWidth: width, videoHeight: height } = video;
    const preview = await copy({ picture: video, width, height }, PREVIEW, false);
    return {
      media: {
        id: newId(),
        kind: 'video',
        type: file.type || 'video/mp4',
        previewType: preview.type,
        aspect: width / height,
        ...(seconds ? { seconds } : {}),
      },
      files: { f: await bytesOf(file), p: await bytesOf(preview) },
    };
  } catch (error) {
    if (error instanceof ImportError) throw error;
    throw new ImportError(`“${file.name}” isn’t a video this browser can play.`);
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

/** Gets a file ready for the diary. Throws an ImportError when it can't be used. */
export function importFile(file: File): Promise<Import> {
  const video = file.type.startsWith('video/') || /\.(mp4|m4v|mov|webm)$/i.test(file.name);
  return video ? importVideo(file) : importPhoto(file);
}
