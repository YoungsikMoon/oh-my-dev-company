// Each exported function runs verbatim in a CDP isolated world. No ambient
// app helpers, project callbacks, evaluated selectors or user-provided code.
export function loaded(dark: boolean) {
  return (
    document.readyState === 'complete' &&
    !!document.body &&
    window.matchMedia('(prefers-color-scheme: dark)').matches === dark
  );
}

type Probe = {
  op: 'point' | 'focused' | 'focus' | 'select' | 'text' | 'filled';
  id: string;
  value?: string;
  index?: number;
};
export function locate({ op, id, value, index }: Probe) {
  const node = document.getElementById(id);
  if (
    !(node instanceof HTMLElement) ||
    (op !== 'text' && node.matches(':disabled')) ||
    !node.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  )
    return false;
  if (op === 'focused') return node === document.activeElement;
  if (op === 'focus') {
    node.focus();
    return node === document.activeElement;
  }
  if (op === 'text') return node.innerText.replace(/\s+/g, ' ').trim() === value;
  if (op === 'filled')
    return (
      (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) &&
      node.value === value
    );
  if (op === 'select') {
    if (
      !(node instanceof HTMLSelectElement) ||
      index === undefined ||
      !node.options[index] ||
      node.options[index].disabled
    )
      return false;
    node.selectedIndex = index;
    node.dispatchEvent(new Event('input', { bubbles: true }));
    node.dispatchEvent(new Event('change', { bubbles: true }));
    return node.selectedIndex === index;
  }
  node.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  const rect = node.getBoundingClientRect();
  const x = rect.x + rect.width / 2,
    y = rect.y + rect.height / 2;
  if (rect.width < 1 || rect.height < 1 || !node.contains(document.elementFromPoint(x, y)))
    return false;
  return { x, y };
}

export function audit(viewportWidth: number) {
  const doc = document.documentElement;
  // Mobile browsers can enlarge innerWidth to shrink overflowing content.
  // Compare with the actual requested CSS viewport instead.
  if (doc.scrollWidth > viewportWidth + 2 || document.body.scrollWidth > viewportWidth + 2)
    return '가로 넘침';
  if (document.getElementsByTagName('*').length > 1500) return '검사 대상 수 초과';
  const visible = (el: Element) =>
    el.getClientRects().length &&
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const controls = [
    ...document.querySelectorAll<HTMLElement>(
      'a[href],button,input,select,textarea,[role=button],[role=link]',
    ),
  ].filter((el) => visible(el) && !el.matches(':disabled,[type=hidden]'));
  if (
    !document.body.innerText.trim() &&
    !controls.length &&
    !document.querySelector('img,svg,canvas')
  )
    return '화면 내용 없음';
  for (const el of controls) {
    const label =
      el.getAttribute('aria-label')?.trim() ||
      el
        .getAttribute('aria-labelledby')
        ?.split(/\s+/)
        .some((id) => document.getElementById(id)?.textContent?.trim()) ||
      el.title.trim() ||
      ('labels' in el &&
        [...((el as HTMLInputElement).labels ?? [])].some((label) => label.innerText.trim())) ||
      (el instanceof HTMLInputElement &&
        ['button', 'submit', 'reset'].includes(el.type) &&
        el.value.trim()) ||
      (!(el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) &&
        el.innerText.trim()) ||
      el.querySelector('img[alt]')?.getAttribute('alt')?.trim();
    if (!label || el.getAttribute('aria-hidden') === 'true') return '접근성 이름 누락';
    if (el.tabIndex < 0) return '키보드 접근 불가';
  }
  for (const img of document.images)
    if (visible(img) && !img.hasAttribute('alt') && img.getAttribute('aria-hidden') !== 'true')
      return '접근성 이름 누락';
  return controls.length > 0 ? 'tab' : 'ok';
}

export function keyboard() {
  const el = document.activeElement;
  return (
    !!el &&
    el !== document.body &&
    el.getClientRects().length > 0 &&
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  );
}

// The capture input is only clipped geometry, a bounded set of control types,
// and numeric colours. Text length is coarsened. No DOM, input value, URL,
// style string, image resource, canvas pixel or exception leaves the page.
export function geometry() {
  const shapes: number[][] = [];
  const visible = [document.body, ...document.body.querySelectorAll<HTMLElement>('*')];
  const width = window.innerWidth,
    height = window.innerHeight;
  for (const el of visible.slice(0, 1500)) {
    if (shapes.length >= 500) break;
    const box = el.getBoundingClientRect();
    if (
      box.bottom <= 0 ||
      box.top >= height ||
      box.right <= 0 ||
      box.left >= width ||
      box.width < 1 ||
      box.height < 1 ||
      !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    )
      continue;
    const style = getComputedStyle(el);
    const control = el.matches('button,[role=button],input[type=submit]')
      ? 1
      : el.matches('input,textarea,select')
        ? 2
        : el.matches('img,video,canvas,svg,iframe,object')
          ? 3
          : 0;
    const color = style.backgroundColor.match(/[\d.]+/g)?.map(Number) ?? [];
    const opaque = color.length === 3 || color[3] > 0.25;
    const x = Math.max(0, box.left),
      y = Math.max(0, box.top);
    const w = Math.min(width, box.right) - x,
      h = Math.min(height, box.bottom) - y;
    if (control || opaque || parseFloat(style.borderTopWidth) > 0)
      shapes.push(
        [
          control,
          x,
          y,
          w,
          h,
          opaque ? 1 : 0,
          ...color.slice(0, 3).map((n) => Math.min(255, Math.max(0, n))),
        ].map(Math.round),
      );
    if (control) continue;
    for (const child of Array.from(el.childNodes).slice(0, 40)) {
      if (child.nodeType !== 3 || !child.textContent?.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(child);
      for (const r of Array.from(range.getClientRects()).slice(0, 16)) {
        if (r.bottom < 0 || r.top > height || r.width < 1) continue;
        shapes.push([
          4,
          Math.round(r.x),
          Math.round(r.y + r.height * 0.28),
          Math.max(12, Math.round(r.width / 12) * 12),
          Math.max(4, Math.round(r.height * 0.44)),
          0,
        ]);
        if (shapes.length >= 500) return shapes;
      }
    }
  }
  return shapes;
}

export function draw(input: { shapes: number[][]; width: number; height: number; dark: boolean }) {
  const canvas = document.querySelector('canvas');
  if (!canvas) return false;
  canvas.width = input.width;
  canvas.height = input.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  ctx.fillStyle = input.dark ? '#16191f' : '#f9fafc';
  ctx.fillRect(0, 0, input.width, input.height);
  for (const [kind, x, y, w, h, opaque, r, g, b] of input.shapes) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, kind === 4 ? 2 : kind === 0 ? 0 : 5);
    if (opaque) ctx.fillStyle = 'rgb(' + r + ',' + g + ',' + b + ')';
    else
      ctx.fillStyle =
        kind === 4
          ? 'rgba(123,133,149,.72)'
          : kind === 1
            ? 'rgba(80,109,216,.36)'
            : kind === 2
              ? 'rgba(15,165,155,.15)'
              : kind === 3
                ? 'rgba(120,135,151,.22)'
                : 'transparent';
    ctx.fill();
    if (kind !== 4) {
      ctx.lineWidth = kind ? 2 : 1;
      ctx.strokeStyle = kind === 1 ? '#6486ed' : kind === 2 ? '#15a592' : 'rgba(127,136,149,.35)';
      ctx.stroke();
    }
    if (kind === 1 || kind === 2) {
      ctx.fillStyle = kind === 1 ? '#6486ed' : '#15a592';
      ctx.fillRect(
        x + Math.min(6, w * 0.15),
        y + h * 0.46,
        w * (kind === 1 ? 0.65 : 0.35),
        Math.min(5, h * 0.18),
      );
    }
  }
  return true;
}
