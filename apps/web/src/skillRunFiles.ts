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
    throw new Error('민감한 설정 파일은 제외하고 일반 텍스트·코드·CSV 파일을 선택하세요.');
  if (!file.size || file.size > 120 * 1024)
    throw new Error('내용이 있는 120KB 이하의 텍스트 파일을 선택하세요.');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    throw new Error('UTF-8 형식으로 저장한 뒤 다시 선택하세요.');
  }
  if (!text.trim() || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text))
    throw new Error('비어 있거나 읽을 수 없는 파일입니다. 필요한 글만 붙여 넣으세요.');
  const combined = (current ? current + '\n\n' : '') + text.replace(/\r\n?/g, '\n');
  if (combined.length > runLimits.material)
    throw new Error(
      '기존 자료와 파일 내용의 합계가 30,000자를 넘습니다. 필요한 부분만 붙여 넣으세요.',
    );
  return combined;
}

export function sampleTimes(duration: number, remaining: number) {
  if (!Number.isFinite(duration) || duration <= 0)
    throw new Error('영상 길이를 확인할 수 없습니다. 다른 영상 또는 캡처 이미지를 선택하세요.');
  const count = Math.min(runLimits.frames, remaining, Math.ceil(duration));
  return Array.from({ length: count }, (_, i) => (duration * (i + 0.5)) / count);
}

export function frameLabel(frame: Frame, index: number) {
  const t = frame.time;
  if (t === undefined) return '이미지 ' + (index + 1);
  return '영상 ' + Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
}

// Re-encode only the displayed pixels. Original files, metadata, audio and
// object URLs never become part of the request. Bound the encoded URL itself.
function capture(source: CanvasImageSource, width: number, height: number) {
  if (!width || !height || width * height > 40_000_000)
    throw new Error('이미지 해상도가 너무 크거나 잘못됐습니다. 4천만 화소 이하로 줄여 주세요.');
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('이미지를 처리할 수 없습니다. 글로 설명해 주세요.');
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
  throw new Error('전송할 이미지가 너무 큽니다. 작은 이미지로 다시 시도하세요.');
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
      reject(new Error('영상을 읽지 못했습니다. 재생 가능한 MP4 또는 캡처 이미지를 사용하세요.'));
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
  if (!valid) throw new Error('영상 파일의 형식을 확인하세요. MP4·WebM·MOV 파일을 선택하세요.');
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
    throw new Error('이미지는 영상에서 뽑은 장면과 합쳐 최대 6장까지 첨부할 수 있습니다.');
  const frames = [...existing];
  for (const file of files) {
    signal.throwIfAborted();
    if (!file.size || !mediaFiles.split(',').includes(file.type))
      throw new Error('JPG·PNG·WebP 이미지 또는 MP4·WebM·MOV 영상을 선택하세요.');
    if (file.type.startsWith('video/')) {
      if (files.length > 1 || file.size > 200 * 1024 * 1024)
        throw new Error('영상은 한 번에 하나씩, 200MB 이하 파일로 선택하세요.');
      frames.push(...(await extractFrames(file, remaining, signal)));
    } else {
      if (file.size > 15 * 1024 * 1024) throw new Error('이미지는 한 장당 15MB 이하로 선택하세요.');
      const bitmap = await createImageBitmap(file).catch(() => {
        throw new Error('이미지를 읽지 못했습니다. JPG·PNG·WebP 파일을 확인하세요.');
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
