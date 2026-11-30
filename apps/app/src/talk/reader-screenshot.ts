import html2canvas from "html2canvas-pro";

const EXCLUDED = 'dialog, [role="dialog"], [role="alertdialog"], form, input, textarea, [contenteditable], iframe, video, [data-talk-private]';

export async function captureVisibleReader(
  surface: HTMLElement,
  main: HTMLElement,
  maxLength: number,
  signal: AbortSignal,
) {
  const page = surface.getBoundingClientRect();
  const reader = main.getBoundingClientRect();
  const viewport = window.visualViewport;
  const viewportLeft = viewport?.offsetLeft ?? 0;
  const viewportTop = viewport?.offsetTop ?? 0;
  const left = Math.max(page.left, reader.left + main.clientLeft, viewportLeft);
  const top = Math.max(page.top, reader.top + main.clientTop, viewportTop);
  const right = Math.min(page.right, reader.left + main.clientLeft + main.clientWidth, viewportLeft + (viewport?.width ?? window.innerWidth));
  const bottom = Math.min(page.bottom, reader.top + main.clientTop + main.clientHeight, viewportTop + (viewport?.height ?? window.innerHeight));
  const width = Math.floor(right - left);
  const height = Math.floor(bottom - top);
  if (width < 1 || height < 1) return null;

  const themeBackground = getComputedStyle(surface).getPropertyValue("--background").trim();
  const canvas = await html2canvas(surface, {
    x: left - page.left,
    y: top - page.top,
    width,
    height,
    scale: Math.min(1, 1_024 / Math.max(width, height)),
    backgroundColor: themeBackground || "#fff",
    imageTimeout: 1_000,
    logging: false,
    useCORS: true,
    ignoreElements: element => element.matches(EXCLUDED),
    signal,
  });
  if (signal.aborted) return null;

  // A Realtime image event must fit in one negotiated WebRTC data message.
  const original = canvas.toDataURL("image/jpeg", 0.76);
  if (original.length <= maxLength) return original;
  const smaller = document.createElement("canvas");
  for (const size of [0.78, 0.56, 0.4]) {
    smaller.width = Math.max(1, Math.round(canvas.width * size));
    smaller.height = Math.max(1, Math.round(canvas.height * size));
    const context = smaller.getContext("2d");
    if (!context) break;
    context.drawImage(canvas, 0, 0, smaller.width, smaller.height);
    const jpeg = smaller.toDataURL("image/jpeg", 0.65);
    if (jpeg.length <= maxLength) return jpeg;
  }
  return null;
}
