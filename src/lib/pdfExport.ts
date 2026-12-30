// Turns a tall html2canvas capture into a multi-page A4 PDF.
// A single addImage() of the whole canvas overflows the first page and
// everything below it is cut off, so the capture is sliced into page-sized
// chunks. Cuts are moved up so that they never go through a line of text or a
// small box, in either of the report's two columns.

import type { jsPDF as JsPDF } from 'jspdf';

const MARGIN_MM = 8;

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

/** Vertical extent of something a page break must not cut, in canvas pixels.
 *  soft = a bigger box: kept whole when there is room, cut between lines when not. */
export interface Block { top: number; bottom: number; soft?: boolean }

/** Every line of text and every small box of the report, measured before the capture. */
export function keepTogether(root: HTMLElement, scale: number): Block[] {
  const y0 = root.getBoundingClientRect().top;
  const out: Block[] = [];
  const add = (r: DOMRect, soft = false) => { if (r.height > 0 && r.width > 0) out.push({ top: (r.top - y0) * scale, bottom: (r.bottom - y0) * scale, soft }); };
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent?.trim() || n.parentElement?.closest('[data-html2canvas-ignore]')) continue;
    range.selectNodeContents(n);
    for (const r of Array.from(range.getClientRects())) add(r);
  }
  // Labels, pills and tiles: cutting their border looks as bad as cutting the text
  root.querySelectorAll<HTMLElement>('div, dl').forEach((el) => {
    if (el.closest('[data-html2canvas-ignore]')) return;
    const r = el.getBoundingClientRect();
    if (r.height <= 340) add(r, r.height > 130);
  });
  return out;
}

/** Lowest row between minY and idealY that crosses no block; idealY if there is none. */
export function findCut(blocks: Block[], idealY: number, minY: number): number {
  return cut(blocks, idealY, minY) ?? cut(blocks.filter((b) => !b.soft), idealY, minY) ?? idealY;
}

function cut(blocks: Block[], idealY: number, minY: number): number | null {
  let y = idealY;
  while (y > minY) {
    const crossed = blocks.filter((b) => b.top < y && b.bottom > y);
    if (!crossed.length) return Math.floor(y);
    y = Math.min(...crossed.map((b) => b.top));
  }
  return null;
}

/** Prepares the page for html2canvas and undoes it afterwards.
 *  1. html2canvas copies the page and downloads its stylesheet again. In a tab opened
 *     before a new version was published that file no longer exists and the capture came
 *     out unstyled: the rules already loaded are written inline, so nothing is downloaded.
 *  2. It measures the text baseline with an <img>, and Tailwind makes images
 *     display:block: every text came out some pixels low, cut inside its label. */
export async function withPageStyles<T>(capture: () => Promise<T>): Promise<T> {
  const added: HTMLStyleElement[] = [];
  const add = (css: string, after?: Element) => {
    const style = document.createElement('style');
    style.textContent = css;
    if (after) after.after(style); else document.head.appendChild(style);
    added.push(style);
  };
  document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]').forEach((link) => {
    try {
      const rules = link.sheet?.cssRules;
      if (rules?.length) add(Array.from(rules, (r) => r.cssText).join('\n'), link);
    } catch { /* another domain (icons): its address does not change, the copy can load it */ }
  });
  add('body > div > img { display: inline !important; }');
  try { return await capture(); } finally { added.forEach((s) => s.remove()); }
}

export function canvasToPagedPdf(canvas: HTMLCanvasElement, JsPDFCtor: typeof JsPDF, background: string, blocks: Block[] = []): JsPDF {
  const pdf = new JsPDFCtor({ orientation: 'p', unit: 'mm', format: 'a4', compress: true });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const contentW = pageW - MARGIN_MM * 2;
  const contentH = pageH - MARGIN_MM * 2;

  const pxPerMm = canvas.width / contentW;
  const pagePx = Math.floor(contentH * pxPerMm);
  const bg = hexToRgb(background);

  let y = 0;
  let first = true;
  while (y < canvas.height) {
    let end = Math.min(y + pagePx, canvas.height);
    // Don't search further back than a quarter page, or pages get too short
    if (end < canvas.height) end = findCut(blocks, end, y + Math.floor(pagePx * 0.75));
    const sliceH = end - y;

    const slice = document.createElement('canvas');
    slice.width = canvas.width;
    slice.height = sliceH;
    const sctx = slice.getContext('2d')!;
    sctx.fillStyle = background;
    sctx.fillRect(0, 0, slice.width, slice.height);
    sctx.drawImage(canvas, 0, y, canvas.width, sliceH, 0, 0, canvas.width, sliceH);

    if (!first) pdf.addPage();
    first = false;
    pdf.setFillColor(bg[0], bg[1], bg[2]);
    pdf.rect(0, 0, pageW, pageH, 'F');
    pdf.addImage(slice.toDataURL('image/jpeg', 0.85), 'JPEG', MARGIN_MM, MARGIN_MM, contentW, sliceH / pxPerMm, undefined, 'FAST');

    y = end;
  }
  return pdf;
}
