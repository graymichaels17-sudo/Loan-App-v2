export interface PdfColumn {
  key: string;
  label: string;
  align?: 'left' | 'right' | 'center';
  weight?: number;
}

export interface PdfSection {
  heading?: string;
  columns: PdfColumn[];
  rows: Array<Record<string, unknown>>;
  totalsRow?: Record<string, unknown>;
}

export interface PdfKpi {
  label: string;
  value: string;
  subtext?: string;
}

export interface PdfExportOptions {
  title: string;
  subtitle?: string;
  filename: string;
  orientation?: 'portrait' | 'landscape' | 'auto';
  kpis?: PdfKpi[];
  sections: PdfSection[];
}

export function nowFileStamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

export function nowDisplayStamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function sanitizePdfText(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/\u2013|\u2014/g, '-')
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201C|\u201D/g, '"')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escPdf(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function approxTextWidth(text: string, fontSize: number, bold = false): number {
  const factor = bold ? 0.56 : 0.50;
  return text.length * fontSize * factor;
}

function fitText(text: string, maxWidth: number, fontSize: number, bold = false): string {
  const clean = sanitizePdfText(text);
  if (!clean) return '';
  if (approxTextWidth(clean, fontSize, bold) <= maxWidth) return clean;
  const avgChar = fontSize * (bold ? 0.56 : 0.50);
  const maxChars = Math.max(1, Math.floor(maxWidth / avgChar) - 2);
  if (maxChars <= 1) return clean.slice(0, 1);
  return `${clean.slice(0, maxChars)}..`;
}

export function exportToPdf(opts: PdfExportOptions) {
  const maxCols = opts.sections.reduce((m, s) => Math.max(m, s.columns.length), 0);
  const isLandscape =
    opts.orientation === 'landscape' ||
    (opts.orientation !== 'portrait' && maxCols >= 8);

  const pageW = isLandscape ? 841.89 : 595.28;
  const pageH = isLandscape ? 595.28 : 841.89;
  const margin = 26;
  const contentW = pageW - margin * 2;
  const footerY = 18;
  const minY = 34;

  const pages: string[] = [];
  let cmds: string[] = [];
  let y = pageH - margin;

  const pushPage = () => {
    if (cmds.length > 0) pages.push(cmds.join('\n'));
    cmds = [];
    y = pageH - margin;
  };

  const drawText = (
    text: string,
    x: number,
    yPos: number,
    size: number,
    bold = false,
    rgb = '0.09 0.13 0.20'
  ) => {
    const clean = escPdf(sanitizePdfText(text));
    if (!clean) return;
    cmds.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${rgb} rg ${x.toFixed(2)} ${yPos.toFixed(2)} Td (${clean}) Tj ET`);
  };

  const drawAlignedText = (
    text: string,
    x: number,
    w: number,
    yPos: number,
    size: number,
    align: 'left' | 'right' | 'center' = 'left',
    bold = false,
    rgb = '0.09 0.13 0.20'
  ) => {
    const fitted = fitText(text, Math.max(10, w - 8), size, bold);
    if (!fitted) return;
    const tw = approxTextWidth(fitted, size, bold);
    let tx = x + 4;
    if (align === 'right') tx = Math.max(x + 2, x + w - 4 - tw);
    else if (align === 'center') tx = Math.max(x + 2, x + (w - tw) / 2);
    drawText(fitted, tx, yPos, size, bold, rgb);
  };

  const drawRect = (x: number, yBottom: number, w: number, h: number, fillRgb?: string, strokeRgb?: string) => {
    if (fillRgb && strokeRgb) {
      cmds.push(`${fillRgb} rg ${strokeRgb} RG 0.5 w ${x.toFixed(2)} ${yBottom.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re B`);
    } else if (fillRgb) {
      cmds.push(`${fillRgb} rg ${x.toFixed(2)} ${yBottom.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
    } else if (strokeRgb) {
      cmds.push(`${strokeRgb} RG 0.5 w ${x.toFixed(2)} ${yBottom.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S`);
    }
  };

  const drawHLine = (x: number, yPos: number, w: number, rgb = '0.88 0.90 0.94', width = 0.5) => {
    cmds.push(`${rgb} RG ${width} w ${x.toFixed(2)} ${yPos.toFixed(2)} m ${(x + w).toFixed(2)} ${yPos.toFixed(2)} l S`);
  };

  // Top Header (Clean Print Statement Style)
  drawText(opts.title, margin, y - 10, 12, true, '0.08 0.11 0.17');
  const genLabel = `${nowDisplayStamp()}`;
  const genW = approxTextWidth(genLabel, 8, false);
  drawText(genLabel, pageW - margin - genW, y - 10, 8, false, '0.42 0.47 0.55');
  y -= 16;
  if (opts.subtitle) {
    drawText(opts.subtitle, margin, y - 7, 8, false, '0.38 0.44 0.53');
    y -= 12;
  }
  drawHLine(margin, y, contentW, '0.84 0.87 0.91', 0.75);
  y -= 10;

  // Clean KPI Summary Card Strip (matching Print Statement)
  if (opts.kpis && opts.kpis.length > 0) {
    const colsPerRow = Math.min(opts.kpis.length, isLandscape ? 5 : 4);
    const cardW = contentW / colsPerRow;
    const hasSub = opts.kpis.some((k) => Boolean(k.subtext));
    const cardH = hasSub ? 40 : 30;
    for (let i = 0; i < opts.kpis.length; i += colsPerRow) {
      if (y - cardH < minY) pushPage();
      const slice = opts.kpis.slice(i, i + colsPerRow);
      drawRect(margin, y - cardH, contentW, cardH, '1 1 1', '0.84 0.87 0.91');
      slice.forEach((k, idx) => {
        const cx = margin + idx * cardW;
        drawAlignedText(k.label, cx + 2, cardW - 4, y - 10, 7, 'left', false, '0.42 0.48 0.56');
        drawAlignedText(k.value, cx + 2, cardW - 4, y - 22, 9.5, 'left', true, '0.07 0.10 0.16');
        if (k.subtext) {
          drawAlignedText(k.subtext, cx + 2, cardW - 4, y - 33, 6.8, 'left', false, '0.35 0.43 0.55');
        }
      });
      y -= cardH + 10;
    }
  }

  // Sections (Clean White Cards with Light Slate Headers & Horizontal Dividers)
  for (const sec of opts.sections) {
    if (sec.columns.length === 0) continue;
    const rowH = 16;
    const hdrH = 18;
    const titleH = sec.heading ? 18 : 0;

    // Proportional column widths
    const weights = sec.columns.map((c) => {
      if (c.weight) return c.weight;
      let maxLen = sanitizePdfText(c.label).length;
      const sample = sec.rows.slice(0, 30);
      for (const r of sample) {
        const len = sanitizePdfText(r[c.key]).length;
        if (len > maxLen) maxLen = len;
      }
      if (sec.totalsRow && sec.totalsRow[c.key] !== undefined) {
        const tLen = sanitizePdfText(sec.totalsRow[c.key]).length;
        if (tLen > maxLen) maxLen = tLen;
      }
      return Math.min(34, Math.max(6, maxLen));
    });
    const totalW = weights.reduce((s, w) => s + w, 0) || 1;
    const colWidths = weights.map((w) => (w / totalW) * contentW);

    const drawTableHeader = (withHeading = false) => {
      if (y - (withHeading ? titleH : 0) - hdrH - rowH < minY) pushPage();
      if (withHeading && sec.heading) {
        drawRect(margin, y - titleH, contentW, titleH, '1 1 1', '0.84 0.87 0.91');
        drawText(sec.heading.toUpperCase(), margin + 6, y - 12, 7.5, true, '0.30 0.36 0.45');
        y -= titleH;
      }
      drawRect(margin, y - hdrH, contentW, hdrH, '0.97 0.98 0.99', '0.84 0.87 0.91');
      let cx = margin;
      sec.columns.forEach((c, idx) => {
        const cw = colWidths[idx];
        drawAlignedText(c.label.toUpperCase(), cx, cw, y - 12, 6.8, c.align || 'left', true, '0.34 0.40 0.50');
        cx += cw;
      });
      y -= hdrH;
    };

    drawTableHeader(true);

    if (sec.rows.length === 0) {
      drawRect(margin, y - rowH, contentW, rowH, '1 1 1', '0.88 0.90 0.93');
      drawAlignedText('No records found.', margin, contentW, y - 11, 7.5, 'center', false, '0.45 0.50 0.58');
      y -= rowH + 10;
      continue;
    }

    sec.rows.forEach((r) => {
      if (y - rowH < minY) {
        pushPage();
        drawTableHeader(false);
      }
      const isSecHdr = Boolean((r as any)._sectionHeader);
      const bg = isSecHdr ? '0.95 0.97 0.99' : '1 1 1';
      drawRect(margin, y - rowH, contentW, rowH, bg);
      // Side borders & bottom divider
      cmds.push(`0.84 0.87 0.91 RG 0.5 w ${margin.toFixed(2)} ${(y - rowH).toFixed(2)} m ${margin.toFixed(2)} ${y.toFixed(2)} l S`);
      cmds.push(`0.84 0.87 0.91 RG 0.5 w ${(margin + contentW).toFixed(2)} ${(y - rowH).toFixed(2)} m ${(margin + contentW).toFixed(2)} ${y.toFixed(2)} l S`);
      drawHLine(margin, y - rowH, contentW, '0.90 0.92 0.95', 0.45);

      let cx = margin;
      const textRgb = isSecHdr ? '0.13 0.34 0.72' : '0.10 0.14 0.20';
      sec.columns.forEach((c, idx) => {
        const cw = colWidths[idx];
        drawAlignedText(sanitizePdfText(r[c.key]), cx, cw, y - 11, 7.5, c.align || 'left', isSecHdr, textRgb);
        cx += cw;
      });
      y -= rowH;
    });

    if (sec.totalsRow) {
      if (y - rowH < minY) {
        pushPage();
        drawTableHeader(false);
      }
      drawRect(margin, y - rowH, contentW, rowH, '0.97 0.98 0.99', '0.84 0.87 0.91');
      let cx = margin;
      sec.columns.forEach((c, idx) => {
        const cw = colWidths[idx];
        const val = sec.totalsRow?.[c.key];
        if (val !== undefined && val !== null) {
          drawAlignedText(sanitizePdfText(val), cx, cw, y - 11, 7.5, c.align || 'left', true, '0.07 0.10 0.18');
        }
        cx += cw;
      });
      y -= rowH;
    }

    y -= 12;
  }

  if (cmds.length > 0 || pages.length === 0) {
    pages.push(cmds.join('\n'));
  }

  const totalPages = pages.length;
  const finalStreams = pages.map((stream, i) => {
    const f1 = `BT /F1 7.5 Tf 0.45 0.50 0.58 rg ${margin} ${footerY} Td (${escPdf(sanitizePdfText(opts.title))}) Tj ET`;
    const pageLabel = `${i + 1}/${totalPages}`;
    const px = pageW - margin - approxTextWidth(pageLabel, 7.5, false);
    const f2 = `BT /F1 7.5 Tf 0.45 0.50 0.58 rg ${px.toFixed(2)} ${footerY} Td (${escPdf(pageLabel)}) Tj ET`;
    return `${stream}\n${f1}\n${f2}`;
  });

  const encoder = new TextEncoder();
  const objects: string[] = [];
  const pageObjIds: number[] = [];
  let nextObjId = 5;
  for (let i = 0; i < finalStreams.length; i++) {
    pageObjIds.push(nextObjId);
    nextObjId += 2;
  }

  objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjIds.length} >>\nendobj\n`);
  objects.push(`3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`);
  objects.push(`4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n`);

  finalStreams.forEach((stream, idx) => {
    const pageId = pageObjIds[idx];
    const contentId = pageId + 1;
    const streamBytes = encoder.encode(stream);
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
    );
    objects.push(
      `${contentId} 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n${stream}\nendstream\nendobj\n`
    );
  });

  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let bytePos = 0;

  const pushStr = (s: string) => {
    const b = encoder.encode(s);
    chunks.push(b);
    bytePos += b.length;
  };

  pushStr('%PDF-1.4\n');
  for (const obj of objects) {
    offsets.push(bytePos);
    pushStr(obj);
  }
  const xrefPos = bytePos;
  pushStr(`xref\n0 ${objects.length + 1}\n`);
  pushStr('0000000000 65535 f \n');
  for (let i = 1; i < offsets.length; i++) {
    pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);

  const totalLen = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }

  const cleanBase = (opts.filename || opts.title || 'report')
    .replace(/\.pdf$/i, '')
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  const finalName = `${cleanBase}_${nowFileStamp()}.pdf`;

  const blob = new Blob([out], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = finalName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
