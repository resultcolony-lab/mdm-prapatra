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

/**
 * Temporarily resets transform scales on the element and its ancestors
 * so html2canvas renders the crisp, full-resolution unscaled DOM.
 */
function resetTransforms(el: HTMLElement) {
  const elementsWithTransform: { element: HTMLElement; originalTransform: string }[] = [];
  let current: HTMLElement | null = el;

  while (current && current !== document.body) {
    if (current.style.transform && current.style.transform !== 'none') {
      elementsWithTransform.push({
        element: current,
        originalTransform: current.style.transform,
      });
      current.style.transform = 'none';
    }
    current = current.parentElement;
  }

  return () => {
    for (const item of elementsWithTransform) {
      item.element.style.transform = item.originalTransform;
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

/**
 * Downloads a single A4 full-page PDF with high DPI resolution.
 * Fits cleanly onto exactly 1 page (no spillover or blank 2nd page).
 */
export async function downloadSinglePagePdf({
  element,
  fileName,
  orientation = 'portrait',
  marginMm = 3,
}: SinglePagePdfOptions): Promise<void> {
  const restoreTransforms = resetTransforms(element);

  try {
    if (typeof document !== 'undefined' && document.fonts) {
      await document.fonts.ready;
    }

    // Measure element's true intrinsic dimensions for scale & window sizing
    const targetW = Math.max(element.scrollWidth, element.offsetWidth, orientation === 'landscape' ? 1140 : 820);
    const targetH = Math.max(element.scrollHeight, element.offsetHeight, orientation === 'landscape' ? 796 : 1150);

    // Cap canvas total pixels safely below mobile WebView/Safari 16MP limit while keeping crisp high-DPI output
    const maxPixels = 10_000_000;
    const renderScale = Math.min(2.5, Math.max(1.5, Math.sqrt(maxPixels / Math.max(1, targetW * targetH))));

    const canvas = await html2canvas(element, {
      scale: renderScale,
      useCORS: true,
      logging: false,
      backgroundColor: '#ffffff',
      windowWidth: Math.max(targetW + 400, 1800),
      windowHeight: Math.max(targetH + 400, 1600),
      scrollX: 0,
      scrollY: 0,
      onclone: (clonedDoc, clonedEl) => {
        // 1. Inject print-hiding styles into the cloned document head
        const style = clonedDoc.createElement('style');
        style.textContent = `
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
        `;
        clonedDoc.head?.appendChild(style);

        // 2. Remove all no-print elements, buttons, and translation badges from clonedEl
        const selectors = '.no-print, button, .translate-helper-btn, [data-no-print], [data-translate-btn]';
        clonedEl.querySelectorAll(selectors).forEach((el) => el.remove());

        // 3. Remove any element whose text is strictly "हिन्दी" or contains translation badge text
        const allNodes = clonedEl.querySelectorAll<HTMLElement>('*');
        allNodes.forEach((node) => {
          const txt = (node.textContent || '').trim();
          if (txt === 'हिन्दी' || txt === '🌐 हिन्दी' || txt === '🌐 हिन्दी अनुवाद') {
            node.remove();
          }
        });

        // 4. Convert all input and textarea elements to clean text spans
        const inputs = clonedEl.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
        inputs.forEach((input) => {
          const val = input.value || input.placeholder || '';
          const span = clonedDoc.createElement('span');
          span.textContent = val;
          span.className = input.className;
          span.style.cssText = input.style.cssText;
          const isFullWidth = input.classList.contains('w-full');
          span.style.display = isFullWidth ? 'block' : 'inline-block';
          span.style.width = isFullWidth ? '100%' : 'auto';
          if (!isFullWidth) {
            span.style.minWidth = input.offsetWidth > 0 ? `${input.offsetWidth}px` : 'auto';
          }
          span.style.maxWidth = '100%';
          span.style.whiteSpace = 'nowrap';
          span.style.letterSpacing = 'normal';
          span.style.overflow = 'visible';
          span.style.border = 'none';
          if (input.classList.contains('border-b') || input.style.borderBottom) {
            span.style.borderBottom = '1px dotted #000000';
          }
          input.parentNode?.replaceChild(span, input);
        });

        // 5. Enforce bold dark black scripts and normal Devanagari spacing across the PDF
        applyBoldDarkPdfStyles(clonedDoc, clonedEl);

        // 6. Isolate clonedEl directly inside clonedDoc.body at (0, 0) so ancestor
        // max-width, overflow-x-auto scrollLeft, padding, or transforms never clip it
        if (clonedDoc.body && clonedEl !== clonedDoc.body && clonedEl !== clonedDoc.documentElement) {
          const bodyStyles = Array.from(clonedDoc.body.querySelectorAll('style'));
          clonedDoc.body.innerHTML = '';
          bodyStyles.forEach((s) => clonedDoc.body.appendChild(s));
          clonedDoc.body.appendChild(clonedEl);
        }

        if (clonedDoc.documentElement) {
          clonedDoc.documentElement.style.margin = '0';
          clonedDoc.documentElement.style.padding = '0';
          clonedDoc.documentElement.style.width = 'auto';
          clonedDoc.documentElement.style.minWidth = '0';
          clonedDoc.documentElement.style.maxWidth = 'none';
          clonedDoc.documentElement.style.overflow = 'visible';
          clonedDoc.documentElement.style.background = '#ffffff';
        }
        if (clonedDoc.body) {
          clonedDoc.body.style.margin = '0';
          clonedDoc.body.style.padding = '0';
          clonedDoc.body.style.width = 'auto';
          clonedDoc.body.style.minWidth = '0';
          clonedDoc.body.style.maxWidth = 'none';
          clonedDoc.body.style.overflow = 'visible';
          clonedDoc.body.style.background = '#ffffff';
        }

        clonedEl.style.margin = '0';
        clonedEl.style.position = 'relative';
        clonedEl.style.left = '0';
        clonedEl.style.top = '0';
        clonedEl.style.transform = 'none';
        clonedEl.style.width = `${targetW}px`;
        clonedEl.style.minWidth = `${targetW}px`;
        clonedEl.style.maxWidth = 'none';
        clonedEl.style.height = 'auto';
        clonedEl.style.overflow = 'visible';

        // Expand slightly if any inner element needs more width than targetW
        const finalW = Math.max(targetW, clonedEl.scrollWidth, clonedEl.offsetWidth);
        clonedEl.style.width = `${finalW}px`;
        clonedEl.style.minWidth = `${finalW}px`;
        if (clonedDoc.body) {
          clonedDoc.body.style.width = `${finalW}px`;
        }
        if (clonedDoc.documentElement) {
          clonedDoc.documentElement.style.width = `${finalW}px`;
        }
        clonedDoc.defaultView?.scrollTo(0, 0);
      },
    });

    restoreTransforms();

    const pdfWidth = orientation === 'landscape' ? 297 : 210;
    const pdfHeight = orientation === 'landscape' ? 210 : 297;

    const pdf = new jsPDF({
      orientation,
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    const maxW = pdfWidth - marginMm * 2;
    const maxH = pdfHeight - marginMm * 2;

    const canvasAspect = canvas.width / canvas.height;
    const maxAspect = maxW / maxH;

    let renderW = maxW;
    let renderH = maxH;

    // When aspect ratio is within 20% of standard A4 ratio, fill the complete printable page
    const aspectDiff = Math.abs(canvasAspect - maxAspect) / maxAspect;
    if (aspectDiff <= 0.20) {
      renderW = maxW;
      renderH = maxH;
    } else if (canvasAspect > maxAspect) {
      // Wider than page aspect
      renderW = maxW;
      renderH = maxW / canvasAspect;
    } else {
      // Taller than page aspect
      renderH = maxH;
      renderW = maxH * canvasAspect;
    }

    // Ensure it strictly never exceeds maxH
    if (renderH > maxH) {
      renderH = maxH;
      renderW = maxH * canvasAspect;
    }

    const posX = marginMm + (maxW - renderW) / 2;
    const posY = marginMm + (maxH - renderH) / 2;

    let imgFormat: 'PNG' | 'JPEG' = 'PNG';
    let imgData = canvas.toDataURL('image/png');
    if (!imgData || !imgData.startsWith('data:image/png;base64,') || imgData.length < 100) {
      imgFormat = 'JPEG';
      imgData = canvas.toDataURL('image/jpeg', 0.94);
    }
    pdf.addImage(imgData, imgFormat, posX, posY, renderW, renderH, undefined, 'FAST');

    // Safe download triggering
    triggerDownload(pdf, fileName);
  } catch (err) {
    restoreTransforms();
    console.error('PDF export failed:', err);
    throw err;
  }
}

/**
 * Downloads a multi-page PDF where each passed element occupies exactly one A4 page.
 * Specifically crafted for the 2-page Consolidated Report.
 */
export async function downloadMultiPagePdf({
  pageElements,
  fileName,
  orientation = 'portrait',
  marginMm = 3,
}: MultiPagePdfOptions): Promise<void> {
  if (!pageElements.length) return;

  const restoreList: (() => void)[] = [];
  for (const el of pageElements) {
    restoreList.push(resetTransforms(el));
  }

  try {
    if (typeof document !== 'undefined' && document.fonts) {
      await document.fonts.ready;
    }

    const pdfWidth = orientation === 'landscape' ? 297 : 210;
    const pdfHeight = orientation === 'landscape' ? 210 : 297;

    const pdf = new jsPDF({
      orientation,
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    for (let i = 0; i < pageElements.length; i++) {
      const el = pageElements[i];

      const targetW = Math.max(el.scrollWidth, el.offsetWidth, orientation === 'landscape' ? 1140 : 820);
      const targetH = Math.max(el.scrollHeight, el.offsetHeight, orientation === 'landscape' ? 760 : 1150);
      const maxPixels = 10_000_000;
      const renderScale = Math.min(2.5, Math.max(1.5, Math.sqrt(maxPixels / Math.max(1, targetW * targetH))));

      const canvas = await html2canvas(el, {
        scale: renderScale,
        useCORS: true,
        logging: false,
        backgroundColor: '#ffffff',
        width: targetW,
        height: targetH,
        windowWidth: targetW + 200,
        windowHeight: targetH + 200,
        scrollX: 0,
        scrollY: 0,
        x: 0,
        y: 0,
        onclone: (clonedDoc, clonedEl) => {
          // 1. Force the cloned element and all its ancestor containers up to body to have visible overflow and no clipping
          let curr: HTMLElement | null = clonedEl;
          while (curr && curr !== clonedDoc.body) {
            curr.style.overflow = 'visible';
            curr.style.overflowX = 'visible';
            curr.style.overflowY = 'visible';
            curr.style.maxWidth = 'none';
            curr.style.maxHeight = 'none';
            curr.style.transform = 'none';
            curr = curr.parentElement;
          }

          if (clonedDoc.body) {
            clonedDoc.body.style.width = `${targetW + 200}px`;
            clonedDoc.body.style.minWidth = `${targetW + 200}px`;
            clonedDoc.body.style.overflow = 'visible';
            clonedDoc.body.style.overflowX = 'visible';
          }
          if (clonedDoc.documentElement) {
            clonedDoc.documentElement.style.width = `${targetW + 200}px`;
            clonedDoc.documentElement.style.minWidth = `${targetW + 200}px`;
            clonedDoc.documentElement.style.overflow = 'visible';
            clonedDoc.documentElement.style.overflowX = 'visible';
          }

          clonedEl.style.width = `${targetW}px`;
          clonedEl.style.minWidth = `${targetW}px`;
          clonedEl.style.maxWidth = 'none';
          clonedEl.style.height = 'auto';
          clonedEl.style.overflow = 'visible';
          clonedEl.style.transform = 'none';

          // 2. Inject print-hiding styles into the cloned document head
          const style = clonedDoc.createElement('style');
          style.textContent = `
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
          `;
          clonedDoc.head?.appendChild(style);

          // 2. Remove all no-print elements, buttons, and translation badges from both clonedDoc and clonedEl
          const selectors = '.no-print, button, .translate-helper-btn, [data-no-print], [data-translate-btn]';
          clonedDoc.querySelectorAll(selectors).forEach((item) => item.remove());
          clonedEl.querySelectorAll(selectors).forEach((item) => item.remove());

          // 3. Remove any element whose text is strictly "हिन्दी" or contains translation badge text
          const allNodes = clonedEl.querySelectorAll<HTMLElement>('*');
          allNodes.forEach((node) => {
            const txt = (node.textContent || '').trim();
            if (txt === 'हिन्दी' || txt === '🌐 हिन्दी' || txt === '🌐 हिन्दी अनुवाद') {
              node.remove();
            }
          });

          // 4. Convert all input and textarea elements to spans to prevent text clipping
          const inputs = clonedEl.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
          inputs.forEach((input) => {
            const val = input.value || input.placeholder || '';
            const span = clonedDoc.createElement('span');
            span.textContent = val;
            span.className = input.className;
            span.style.cssText = input.style.cssText;
            span.style.display = 'inline-block';
            span.style.width = 'auto';
            span.style.minWidth = input.offsetWidth > 0 ? `${input.offsetWidth}px` : 'auto';
            span.style.whiteSpace = 'nowrap';
            span.style.letterSpacing = 'normal';
            span.style.overflow = 'visible';
            span.style.border = 'none';
            if (input.classList.contains('border-b') || input.style.borderBottom) {
              span.style.borderBottom = '1px dotted #000000';
            }
            input.parentNode?.replaceChild(span, input);
          });

          // 5. Enforce bold dark black scripts and normal Devanagari spacing across the PDF
          applyBoldDarkPdfStyles(clonedDoc, clonedEl);
        },
      });

      if (i > 0) {
        pdf.addPage('a4', orientation);
      }

      const maxW = pdfWidth - marginMm * 2;
      const maxH = pdfHeight - marginMm * 2;
      const canvasAspect = canvas.width / canvas.height;
      const maxAspect = maxW / maxH;

      let renderW = maxW;
      let renderH = maxH;

      if (canvasAspect > maxAspect) {
        renderW = maxW;
        renderH = maxW / canvasAspect;
      } else {
        renderH = maxH;
        renderW = maxH * canvasAspect;
      }

      if (renderH > maxH) {
        renderH = maxH;
        renderW = maxH * canvasAspect;
      }

      const posX = marginMm + (maxW - renderW) / 2;
      const posY = marginMm + (maxH - renderH) / 2;

      let imgFormat: 'PNG' | 'JPEG' = 'PNG';
      let imgData = canvas.toDataURL('image/png');
      if (!imgData || !imgData.startsWith('data:image/png;base64,') || imgData.length < 100) {
        imgFormat = 'JPEG';
        imgData = canvas.toDataURL('image/jpeg', 0.94);
      }
      pdf.addImage(imgData, imgFormat, posX, posY, renderW, renderH, undefined, 'FAST');
    }

    for (const restore of restoreList) {
      restore();
    }

    triggerDownload(pdf, fileName);
  } catch (err) {
    for (const restore of restoreList) {
      restore();
    }
    console.error('Multi-page PDF export failed:', err);
    throw err;
  }
}

/**
 * Sanitizes a PDF filename and keeps its UTF-8 byte length well under the
 * 255-byte filesystem/mobile-downloader limit so the `.pdf` extension is never
 * truncated or corrupted.
 */
function sanitizePdfFileName(fileName: string): string {
  const withoutExt = fileName.replace(/\.pdf$/i, '');
  const cleaned = withoutExt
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
    const pdfBlob = new Blob([rawBlob], { type: 'application/pdf' });
    const url = URL.createObjectURL(pdfBlob);
    const link = document.createElement('a');
    link.href = url;
    link.download = safeFileName;
    link.type = 'application/pdf';
    link.rel = 'noopener';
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
