import html2canvas from 'html2canvas-pro';
import { jsPDF } from 'jspdf';

export interface SinglePagePdfOptions {
  element: HTMLElement;
  fileName: string;
  orientation?: 'portrait' | 'landscape';
  marginMm?: number;
}

export interface MultiPagePdfOptions {
  pageElements: HTMLElement[];
  fileName: string;
  orientation?: 'portrait' | 'landscape';
  marginMm?: number;
}

interface TransformSnapshot {
  element: HTMLElement;
  originalTransform: string;
  originalTransition: string;
  originalScrollLeft: number;
  originalScrollTop: number;
}

let activePdfExport = false;

/**
 * Waits for webfonts (especially bold Devanagari weights) with a safe timeout
 * so slow/offline font requests never hang or fall back to wrong metrics.
 */
async function ensureFontsReady(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return;

  const fontTasks = [
    document.fonts.ready,
    document.fonts.load('700 14px "Noto Sans Devanagari"'),
    document.fonts.load('800 16px "Noto Sans Devanagari"'),
    document.fonts.load('700 14px "Inter"'),
  ];

  await Promise.race([
    Promise.allSettled(fontTasks),
    new Promise((resolve) => setTimeout(resolve, 2500)),
  ]);
}

/**
 * Waits two animation frames so the browser commits unscaled layout and styles
 * before html2canvas reads dimensions and clones the DOM.
 */
async function waitForLayoutSettle(): Promise<void> {
  if (typeof window === 'undefined' || !window.requestAnimationFrame) return;
  await new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => resolve());
    });
  });
}

/**
 * Temporarily disables CSS transitions and transform scales (plus scroll offsets)
 * on the element and its ancestors so html2canvas always captures the crisp,
 * unscaled, non-mid-animation layout.
 */
function resetTransformsAndTransitions(el: HTMLElement): () => void {
  const snapshots: TransformSnapshot[] = [];
  let current: HTMLElement | null = el;

  while (current && current !== document.body && current !== document.documentElement) {
    snapshots.push({
      element: current,
      originalTransform: current.style.transform,
      originalTransition: current.style.transition,
      originalScrollLeft: current.scrollLeft,
      originalScrollTop: current.scrollTop,
    });
    current.style.setProperty('transition', 'none', 'important');
    if (current.style.transform && current.style.transform !== 'none') {
      current.style.setProperty('transform', 'none', 'important');
    } else {
      const computed = window.getComputedStyle(current);
      if (computed.transform && computed.transform !== 'none') {
        current.style.setProperty('transform', 'none', 'important');
      }
    }
    if (current.scrollLeft !== 0) current.scrollLeft = 0;
    if (current.scrollTop !== 0) current.scrollTop = 0;
    current = current.parentElement;
  }

  // Force synchronous reflow so transforms settle immediately without animating
  void el.offsetWidth;

  return () => {
    for (const snap of snapshots) {
      snap.element.style.transition = snap.originalTransition;
      snap.element.style.transform = snap.originalTransform;
      snap.element.scrollLeft = snap.originalScrollLeft;
      snap.element.scrollTop = snap.originalScrollTop;
    }
  };
}

function parseRgb(color: string): { r: number; g: number; b: number; a: number } | null {
  const match = color.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
  if (!match) return null;
  return {
    r: Number(match[1]),
    g: Number(match[2]),
    b: Number(match[3]),
    a: match[4] !== undefined ? Number(match[4]) : 1,
  };
}

function isNeutralDarkOrGray(color: string): boolean {
  const rgb = parseRgb(color);
  if (!rgb || rgb.a <= 0.05) return false;
  // Preserve white / near-white text (e.g., on dark backgrounds)
  if (rgb.r > 235 && rgb.g > 235 && rgb.b > 235) return false;
  const max = Math.max(rgb.r, rgb.g, rgb.b);
  const min = Math.min(rgb.r, rgb.g, rgb.b);
  const avg = (rgb.r + rgb.g + rgb.b) / 3;
  // Low chroma catches pure black, gray, zinc, neutral, and Tailwind slate shades
  return max - min <= 45 && avg < 225;
}

/**
 * Ensures all exported PDF scripts render bold (font-weight >= 700, preserving
 * heavier headings) and converts all black/gray/slate text to deep #000000
 * while keeping intentional vivid accent colors and white-on-dark text intact.
 */
function applyBoldDarkPdfStyles(clonedDoc: Document, clonedEl: HTMLElement) {
  const boldStyle = clonedDoc.createElement('style');
  boldStyle.textContent = `
    .pdf-bold-dark,
    .pdf-bold-dark *:not(svg):not(path):not(circle):not(rect):not(line):not(polyline):not(polygon) {
      font-weight: 700 !important;
      letter-spacing: normal !important;
      word-spacing: normal !important;
      -webkit-font-smoothing: antialiased;
    }
    .pdf-bold-dark h1,
    .pdf-bold-dark h2,
    .pdf-bold-dark h3,
    .pdf-bold-dark strong,
    .pdf-bold-dark b,
    .pdf-bold-dark .font-extrabold,
    .pdf-bold-dark .font-black,
    .pdf-bold-dark th {
      font-weight: 800 !important;
    }
    .pdf-bold-dark table,
    .pdf-bold-dark th,
    .pdf-bold-dark td {
      border-color: #000000 !important;
    }
    .pdf-bold-dark .text-black,
    .pdf-bold-dark .text-slate-950,
    .pdf-bold-dark .text-slate-900,
    .pdf-bold-dark .text-slate-800,
    .pdf-bold-dark .text-slate-700,
    .pdf-bold-dark .text-slate-600,
    .pdf-bold-dark .text-slate-500,
    .pdf-bold-dark .text-slate-400,
    .pdf-bold-dark .text-slate-300,
    .pdf-bold-dark .text-gray-950,
    .pdf-bold-dark .text-gray-900,
    .pdf-bold-dark .text-gray-800,
    .pdf-bold-dark .text-gray-700,
    .pdf-bold-dark .text-gray-600,
    .pdf-bold-dark .text-gray-500,
    .pdf-bold-dark .text-gray-400,
    .pdf-bold-dark .text-zinc-900,
    .pdf-bold-dark .text-zinc-800,
    .pdf-bold-dark .text-zinc-700,
    .pdf-bold-dark .text-neutral-900,
    .pdf-bold-dark .text-neutral-800,
    .pdf-bold-dark .text-neutral-700 {
      color: #000000 !important;
      opacity: 1 !important;
    }
  `;
  clonedDoc.head?.appendChild(boldStyle);
  clonedEl.classList.add('pdf-bold-dark');

  const view = clonedDoc.defaultView;
  const nodes: HTMLElement[] = [clonedEl, ...Array.from(clonedEl.querySelectorAll<HTMLElement>('*'))];
  for (const node of nodes) {
    if (node.namespaceURI === 'http://www.w3.org/2000/svg') continue;
    node.style.letterSpacing = 'normal';
    node.style.wordSpacing = 'normal';

    if (view) {
      const computed = view.getComputedStyle(node);
      const parsedWeight = parseInt(computed.fontWeight, 10);
      const isStrongHeading =
        node.tagName === 'H1' ||
        node.tagName === 'H2' ||
        node.tagName === 'H3' ||
        node.tagName === 'STRONG' ||
        node.tagName === 'B' ||
        node.tagName === 'TH' ||
        node.classList.contains('font-extrabold') ||
        node.classList.contains('font-black');

      if (!Number.isNaN(parsedWeight) && parsedWeight >= 800) {
        node.style.setProperty('font-weight', String(parsedWeight), 'important');
      } else if (isStrongHeading) {
        node.style.setProperty('font-weight', '800', 'important');
      } else {
        node.style.setProperty('font-weight', '700', 'important');
      }

      if (isNeutralDarkOrGray(computed.color)) {
        node.style.setProperty('color', '#000000', 'important');
        if (parseFloat(computed.opacity) > 0 && parseFloat(computed.opacity) < 1) {
          node.style.setProperty('opacity', '1', 'important');
        }
      }
    } else {
      node.style.setProperty('font-weight', '700', 'important');
    }
  }
}

interface LiveInputSnapshot {
  value: string;
  placeholder: string;
  width: number;
  height: number;
  isTextarea: boolean;
}

function snapshotLiveInputs(root: HTMLElement): LiveInputSnapshot[] {
  const inputs = root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
  return Array.from(inputs).map((input) => {
    const rect = input.getBoundingClientRect();
    return {
      value: input.value,
      placeholder: input.placeholder,
      width: Math.max(input.offsetWidth, Math.round(rect.width)),
      height: Math.max(input.offsetHeight, Math.round(rect.height)),
      isTextarea: input.tagName === 'TEXTAREA',
    };
  });
}

/**
 * Shared deterministic DOM sanitizer & isolator for both single-page and
 * multi-page PDF captures. Isolates clonedEl directly under clonedDoc.body
 * at (0, 0) so scroll offsets, max-widths, zoom wrappers, and shadows never
 * clip or shift the exported PDF.
 */
function prepareClonedElementForPdf(
  clonedDoc: Document,
  clonedEl: HTMLElement,
  targetW: number,
  liveInputs: LiveInputSnapshot[]
) {
  // 1. Inject print-hiding styles into clonedDoc.head
  const hideStyle = clonedDoc.createElement('style');
  hideStyle.textContent = `
    .no-print, button, .translate-helper-btn, [data-no-print], [data-translate-btn] {
      display: none !important;
      visibility: hidden !important;
      opacity: 0 !important;
      width: 0 !important;
      height: 0 !important;
      margin: 0 !important;
      padding: 0 !important;
      border: none !important;
    }
    * {
      transition: none !important;
      animation: none !important;
    }
  `;
  clonedDoc.head?.appendChild(hideStyle);

  // 2. Replace all input and textarea elements BEFORE removing other nodes so indices match liveInputs
  const clonedInputs = Array.from(
    clonedEl.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')
  );
  clonedInputs.forEach((input, idx) => {
    const snap = liveInputs[idx];
    const rawValue = snap ? snap.value : input.value;
    const rawPlaceholder = snap ? snap.placeholder : input.placeholder;
    const isTextarea = snap ? snap.isTextarea : input.tagName === 'TEXTAREA';
    const measuredW = snap ? snap.width : input.offsetWidth;

    const span = clonedDoc.createElement('span');
    span.textContent = rawValue || rawPlaceholder || '';
    span.className = input.className;
    span.style.cssText = input.style.cssText;

    const isFullWidth = input.classList.contains('w-full');
    span.style.display = isFullWidth ? 'block' : 'inline-block';
    span.style.width = isFullWidth ? '100%' : 'auto';
    if (!isFullWidth && measuredW > 0) {
      span.style.minWidth = `${measuredW}px`;
    }
    span.style.maxWidth = '100%';
    span.style.whiteSpace = isTextarea ? 'pre-wrap' : 'nowrap';
    span.style.letterSpacing = 'normal';
    span.style.overflow = 'visible';
    span.style.background = 'transparent';
    span.style.boxShadow = 'none';
    span.style.border = 'none';
    if (input.classList.contains('border-b') || input.style.borderBottom) {
      span.style.borderBottom = '1px dotted #000000';
    }
    input.parentNode?.replaceChild(span, input);
  });

  // 3. Remove all no-print elements, buttons, and translation badges from clonedEl
  const selectors = '.no-print, button, .translate-helper-btn, [data-no-print], [data-translate-btn]';
  clonedEl.querySelectorAll(selectors).forEach((el) => el.remove());

  // 4. Remove any leaf element whose text is strictly a translation badge label
  clonedEl.querySelectorAll<HTMLElement>('*').forEach((node) => {
    if (node.children.length > 0) return;
    const txt = (node.textContent || '').trim();
    if (txt === 'हिन्दी' || txt === '🌐 हिन्दी' || txt === '🌐 हिन्दी अनुवाद') {
      node.remove();
    }
  });

  // 5. Enforce bold dark black scripts and normal Devanagari spacing
  applyBoldDarkPdfStyles(clonedDoc, clonedEl);

  // 6. Isolate clonedEl directly inside clonedDoc.body at (0, 0)
  if (clonedDoc.body && clonedEl !== clonedDoc.body && clonedEl !== clonedDoc.documentElement) {
    const bodyStyles = Array.from(clonedDoc.body.querySelectorAll('style'));
    clonedDoc.body.innerHTML = '';
    bodyStyles.forEach((s) => clonedDoc.body.appendChild(s));
    clonedDoc.body.appendChild(clonedEl);
  }

  clonedEl.style.margin = '0';
  clonedEl.style.position = 'relative';
  clonedEl.style.left = '0';
  clonedEl.style.top = '0';
  clonedEl.style.transform = 'none';
  clonedEl.style.transition = 'none';
  clonedEl.style.boxShadow = 'none';
  clonedEl.style.border = 'none';
  clonedEl.style.borderRadius = '0';
  clonedEl.style.backgroundColor = '#ffffff';
  clonedEl.style.width = `${targetW}px`;
  clonedEl.style.minWidth = `${targetW}px`;
  clonedEl.style.maxWidth = 'none';
  clonedEl.style.height = 'auto';
  clonedEl.style.overflow = 'visible';

  const finalW = Math.max(targetW, clonedEl.scrollWidth, clonedEl.offsetWidth);
  clonedEl.style.width = `${finalW}px`;
  clonedEl.style.minWidth = `${finalW}px`;

  if (clonedDoc.documentElement) {
    clonedDoc.documentElement.style.margin = '0';
    clonedDoc.documentElement.style.padding = '0';
    clonedDoc.documentElement.style.width = `${finalW}px`;
    clonedDoc.documentElement.style.minWidth = `${finalW}px`;
    clonedDoc.documentElement.style.maxWidth = 'none';
    clonedDoc.documentElement.style.overflow = 'visible';
    clonedDoc.documentElement.style.background = '#ffffff';
  }
  if (clonedDoc.body) {
    clonedDoc.body.style.margin = '0';
    clonedDoc.body.style.padding = '0';
    clonedDoc.body.style.width = `${finalW}px`;
    clonedDoc.body.style.minWidth = `${finalW}px`;
    clonedDoc.body.style.maxWidth = 'none';
    clonedDoc.body.style.overflow = 'visible';
    clonedDoc.body.style.background = '#ffffff';
  }

  clonedDoc.defaultView?.scrollTo(0, 0);
}

/**
 * Renders a single DOM element cleanly onto a high-DPI canvas with safe memory caps.
 */
async function renderElementToCanvas(
  el: HTMLElement,
  orientation: 'portrait' | 'landscape'
): Promise<HTMLCanvasElement> {
  const defaultMinW = orientation === 'landscape' ? 1123 : 794;
  const defaultMinH = orientation === 'landscape' ? 794 : 1123;

  const targetW = Math.max(el.scrollWidth, el.offsetWidth, defaultMinW);
  const targetH = Math.max(el.scrollHeight, el.offsetHeight, defaultMinH);
  const liveInputs = snapshotLiveInputs(el);

  // Keep canvas safely below mobile/WebView 16MP limit while staying sharp & readable
  const maxPixels = 8_000_000;
  const renderScale = Math.min(2.0, Math.max(1.5, Math.sqrt(maxPixels / Math.max(1, targetW * targetH))));

  const canvas = await html2canvas(el, {
    scale: renderScale,
    useCORS: true,
    allowTaint: false,
    logging: false,
    backgroundColor: '#ffffff',
    windowWidth: Math.max(targetW + 100, 1400),
    windowHeight: Math.max(targetH + 100, 1200),
    scrollX: 0,
    scrollY: 0,
    x: 0,
    y: 0,
    onclone: (clonedDoc, clonedEl) => {
      prepareClonedElementForPdf(clonedDoc, clonedEl, targetW, liveInputs);
    },
  });

  if (!canvas || canvas.width === 0 || canvas.height === 0) {
    throw new Error('Rendered PDF canvas is empty.');
  }

  return canvas;
}

/**
 * Places a rendered canvas centered on an A4 PDF page preserving its EXACT
 * aspect ratio (never stretches or distorts tables/fonts).
 */
function addCanvasToPdfPage(
  pdf: jsPDF,
  canvas: HTMLCanvasElement,
  orientation: 'portrait' | 'landscape',
  marginMm: number
) {
  const pdfWidth = orientation === 'landscape' ? 297 : 210;
  const pdfHeight = orientation === 'landscape' ? 210 : 297;

  const maxW = pdfWidth - marginMm * 2;
  const maxH = pdfHeight - marginMm * 2;

  const canvasAspect = canvas.width / canvas.height;
  const maxAspect = maxW / maxH;

  let renderW: number;
  let renderH: number;

  if (canvasAspect > maxAspect) {
    renderW = maxW;
    renderH = maxW / canvasAspect;
  } else {
    renderH = maxH;
    renderW = maxH * canvasAspect;
  }

  const posX = marginMm + (maxW - renderW) / 2;
  const posY = marginMm + (maxH - renderH) / 2;

  let imgFormat: 'PNG' | 'JPEG' = 'PNG';
  let imgData = '';
  try {
    imgData = canvas.toDataURL('image/png');
  } catch {
    imgData = '';
  }

  if (!imgData || !imgData.startsWith('data:image/png;base64,') || imgData.length < 200) {
    imgFormat = 'JPEG';
    imgData = canvas.toDataURL('image/jpeg', 0.95);
  }

  if (!imgData || imgData.length < 200) {
    throw new Error('Failed to encode PDF page image.');
  }

  pdf.addImage(imgData, imgFormat, posX, posY, renderW, renderH, undefined, 'FAST');
}

/**
 * Downloads a single A4 full-page PDF with deterministic high-DPI formatting.
 * Fits cleanly onto exactly 1 page with preserved aspect ratio.
 */
export async function downloadSinglePagePdf({
  element,
  fileName,
  orientation = 'portrait',
  marginMm = 3,
}: SinglePagePdfOptions): Promise<void> {
  if (activePdfExport) return;
  activePdfExport = true;

  const restoreTransforms = resetTransformsAndTransitions(element);

  try {
    await ensureFontsReady();
    await waitForLayoutSettle();

    const canvas = await renderElementToCanvas(element, orientation);

    const pdf = new jsPDF({
      orientation,
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    addCanvasToPdfPage(pdf, canvas, orientation, marginMm);
    triggerDownload(pdf, fileName);
  } catch (err) {
    console.error('PDF export failed:', err);
    throw err;
  } finally {
    restoreTransforms();
    activePdfExport = false;
  }
}

/**
 * Downloads a multi-page PDF where each passed element occupies exactly one A4 page.
 */
export async function downloadMultiPagePdf({
  pageElements,
  fileName,
  orientation = 'portrait',
  marginMm = 3,
}: MultiPagePdfOptions): Promise<void> {
  if (!pageElements.length || activePdfExport) return;
  activePdfExport = true;

  const restoreList = pageElements.map((el) => resetTransformsAndTransitions(el));

  try {
    await ensureFontsReady();
    await waitForLayoutSettle();

    const pdf = new jsPDF({
      orientation,
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    for (let i = 0; i < pageElements.length; i++) {
      const canvas = await renderElementToCanvas(pageElements[i], orientation);
      if (i > 0) {
        pdf.addPage('a4', orientation);
      }
      addCanvasToPdfPage(pdf, canvas, orientation, marginMm);
    }

    triggerDownload(pdf, fileName);
  } catch (err) {
    console.error('Multi-page PDF export failed:', err);
    throw err;
  } finally {
    for (let i = restoreList.length - 1; i >= 0; i--) {
      restoreList[i]();
    }
    activePdfExport = false;
  }
}

/**
 * Sanitizes a PDF filename and keeps its UTF-8 byte length well under the
 * 255-byte filesystem/mobile-downloader limit so the `.pdf` extension is never
 * truncated or corrupted.
 */
function sanitizePdfFileName(fileName: string): string {
  const withoutExt = fileName.replace(/\.pdf$/i, '');
  const cleaned =
    withoutExt
      .replace(/[\\/:*?"<>|\u0000-\u001F]/g, '_')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '') || 'MDM_Report';

  // Cap base name at 140 UTF-8 bytes so `.pdf` always fits safely
  const encoder = new TextEncoder();
  let safeBase = '';
  let byteCount = 0;
  for (const ch of cleaned) {
    const chBytes = encoder.encode(ch).length;
    if (byteCount + chBytes > 140) break;
    safeBase += ch;
    byteCount += chBytes;
  }
  safeBase = safeBase.replace(/_+$/g, '') || 'MDM_Report';
  return `${safeBase}.pdf`;
}

/**
 * Universal safe download handler that handles iframe restrictions,
 * mobile browsers, and desktop environments smoothly.
 */
function triggerDownload(pdf: jsPDF, fileName: string) {
  const safeFileName = sanitizePdfFileName(fileName);

  try {
    const rawBlob = pdf.output('blob');
    if (!rawBlob || rawBlob.size < 500) {
      throw new Error('Generated PDF blob is empty.');
    }
    const pdfBlob = new Blob([rawBlob], { type: 'application/pdf' });
    const url = URL.createObjectURL(pdfBlob);
    const link = document.createElement('a');
    link.href = url;
    link.download = safeFileName;
    link.type = 'application/pdf';
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    setTimeout(() => {
      if (link.parentNode) {
        link.parentNode.removeChild(link);
      }
      URL.revokeObjectURL(url);
    }, 60000);
  } catch {
    pdf.save(safeFileName);
  }
}
