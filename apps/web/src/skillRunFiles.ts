import { t } from './i18n.ts';
export const runLimits = {
  instruction: 4000,
  material: 30000,
  output: 48000,
  title: 100,
  frames: 6,
  dataUrls: 2 * 1024 * 1024,
} as const;

export type Frame = { url: string; time?: number };

export const textFiles =
  '.txt,.md,.csv,.tsv,.json,.yaml,.yml,.xml,.html,.css,.scss,.sql,.js,.jsx,.ts,.tsx,.vue,.svelte,.py,.java,.kt,.go,.rs,.cs,.cpp,.c,.h,.swift,.dart,.rb,.php,.sh,.ps1,.toml';
export const mediaFiles = 'image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime';

export async function appendText(current: string, file: File) {
  const ext = file.name.match(/\.[^.]+$/)?.[0].toLowerCase();
  if (
    !ext ||
    !textFiles.split(',').includes(ext) ||
    /^(?:\.|credentials?\.|secrets?\.|tokens?\.|passwords?\.)/i.test(file.name)
  )
    throw new Error(t('tools.chooseARegularTextCodeOrCsv'));
  if (!file.size || file.size > 120 * 1024) throw new Error(t('tools.chooseANonEmptyTextFileUp'));
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    throw new Error(t('tools.saveTheFileAsUtf8And'));
  }
  if (!text.trim() || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text))
    throw new Error(t('tools.thisFileIsEmptyOrUnreadablePaste'));
  const combined = (current ? current + '\n\n' : '') + text.replace(/\r\n?/g, '\n');
  if (combined.length > runLimits.material)
    throw new Error(t('tools.theCombinedTextExceeds30000Characters'));
  return combined;
}

export function sampleTimes(duration: number, remaining: number) {
  if (!Number.isFinite(duration) || duration <= 0)
    throw new Error(t('tools.couldnTDetermineVideoDurationChooseAnother'));
  const count = Math.min(runLimits.frames, remaining, Math.ceil(duration));
  return Array.from({ length: count }, (_, i) => (duration * (i + 0.5)) / count);
}

export function frameLabel(frame: Frame, index: number) {
  const timestamp = frame.time;
  if (timestamp === undefined) return t('tools.image', { count: index + 1 });
  return t('tools.video', {
    minutes: Math.floor(timestamp / 60),
    seconds: String(Math.floor(timestamp % 60)).padStart(2, '0'),
  });
}

// Re-encode only the displayed pixels. Original files, metadata, audio and
// object URLs never become part of the request. Bound the encoded URL itself.
function capture(source: CanvasImageSource, width: number, height: number) {
  if (!width || !height || width * height > 40_000_000)
    throw new Error(t('tools.invalidImageSizeUseAnImageUp'));
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error(t('tools.couldnTProcessThisImageDescribeIt'));
  let ratio = Math.min(1, 1440 / Math.max(width, height));
  for (let i = 0; i < 6; i++) {
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL('image/jpeg', i ? 0.76 : 0.86);
    if (
      url.startsWith('data:image/jpeg;base64,') &&
      url.length <= runLimits.dataUrls / runLimits.frames
    )
      return url;
    ratio *= 0.8;
  }
  throw new Error(t('tools.theImageIsTooLargeToSend'));
}

function waitForVideo(
  video: HTMLVideoElement,
  event: 'loadeddata' | 'seeked',
  signal: AbortSignal,
  start: () => void,
) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(failed, 15_000);
    function clear() {
      window.clearTimeout(timer);
      video.removeEventListener('error', failed);
      video.removeEventListener(event, ready);
      signal.removeEventListener('abort', failed);
    }
    function ready() {
      clear();
      resolve();
    }
    function failed() {
      clear();
      reject(new Error(t('tools.couldnTReadTheVideoUseA')));
    }
    video.addEventListener(event, ready);
    video.addEventListener('error', failed);
    signal.addEventListener('abort', failed, { once: true });
    try {
      start();
    } catch {
      failed();
    }
  });
}

async function extractFrames(file: File, remaining: number, signal: AbortSignal) {
  // Do not hand a renamed playlist containing external URLs to the media player.
  const header = new DataView(await file.slice(0, 12).arrayBuffer());
  const valid =
    header.byteLength >= 12 &&
    (file.type === 'video/webm'
      ? header.getUint32(0) === 0x1a45dfa3
      : ['ftyp', 'moov', 'mdat', 'wide'].includes(
          String.fromCharCode(...new Uint8Array(header.buffer, 4, 4)),
        ));
  if (!valid) throw new Error(t('tools.checkTheVideoFormatChooseMp4Webm'));
  signal.throwIfAborted();
  const video = document.createElement('video');
  const url = URL.createObjectURL(file);
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  try {
    await waitForVideo(video, 'loadeddata', signal, () => {
      video.src = url;
    });
    const frames: Frame[] = [];
    for (const time of sampleTimes(video.duration, remaining)) {
      await waitForVideo(video, 'seeked', signal, () => {
        video.currentTime = time;
      });
      signal.throwIfAborted();
      frames.push({ url: capture(video, video.videoWidth, video.videoHeight), time });
    }
    return frames;
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

export async function prepareMedia(files: File[], existing: Frame[], signal: AbortSignal) {
  const remaining = runLimits.frames - existing.length;
  if (!remaining || files.length > remaining)
    throw new Error(t('tools.attachUpToSixImagesAndExtracted'));
  const frames = [...existing];
  for (const file of files) {
    signal.throwIfAborted();
    if (!file.size || !mediaFiles.split(',').includes(file.type))
      throw new Error(t('tools.chooseAJpgPngOrWebpImage'));
    if (file.type.startsWith('video/')) {
      if (files.length > 1 || file.size > 200 * 1024 * 1024)
        throw new Error(t('tools.chooseOneVideoAtATimeUp'));
      frames.push(...(await extractFrames(file, remaining, signal)));
    } else {
      if (file.size > 15 * 1024 * 1024) throw new Error(t('tools.chooseImagesUpTo15MbEach'));
      const bitmap = await createImageBitmap(file).catch(() => {
        throw new Error(t('tools.couldnTReadTheImageCheckThe'));
      });
      try {
        signal.throwIfAborted();
        frames.push({ url: capture(bitmap, bitmap.width, bitmap.height) });
      } finally {
        bitmap.close();
      }
    }
  }
  return frames;
}
