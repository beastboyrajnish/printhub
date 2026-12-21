import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PDFDocument, degrees, rgb } from 'pdf-lib';
import sharp from 'sharp';
import { PaperSize, ColorMode, CardLayoutFormat } from '@printhub/shared';
import { getEnvConfig } from '../common/config/env';
import { MalwareScannerService } from '../security/malware-scanner.service';
import { StorageService } from '../security/storage.service';
import { CryptoService } from '../security/crypto.service';
import { DatabaseService } from '../database/database.service';
import { AuditService } from '../security/audit.service';

export interface CropRectNormalized {
  x: number; // 0..1
  y: number; // 0..1
  width: number; // 0..1
  height: number; // 0..1
}

export interface AadhaarSideTransform {
  rotate?: number;
  crop?: CropRectNormalized;
  offsetX?: number; // -0.2 .. +0.2 of A4 width
  offsetY?: number; // -0.15 .. +0.15 of A4 height
  maskRect?: CropRectNormalized; // optional custom mask region on that side
}

export interface AadhaarLayoutOptions {
  layoutFormat?: CardLayoutFormat;
  front?: AadhaarSideTransform;
  back?: AadhaarSideTransform;
  aadhaarMasked?: boolean;
  colorMode?: ColorMode;
}

const PAPER_DIMENSIONS_PT: Record<PaperSize, { width: number; height: number }> = {
  A4: { width: 595.28, height: 841.89 },
  A3: { width: 841.89, height: 1190.55 },
  Legal: { width: 612, height: 1008 },
  Letter: { width: 612, height: 792 },
  Photo4x6: { width: 288, height: 432 },
};

@Injectable()
export class DocumentsService {
  private readonly env = getEnvConfig();

  constructor(
    private readonly scanner: MalwareScannerService,
    private readonly storage: StorageService,
    private readonly crypto: CryptoService,
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async inspectUploadedFile(
    buffer: Buffer,
    mimeType: string,
    originalName: string,
  ): Promise<{
    mimeType: string;
    byteSize: number;
    pageCount: number;
    width?: number;
    height?: number;
    originalName: string;
  }> {
    if (!buffer || buffer.length === 0) {
      throw new BadRequestException('Uploaded file is empty.');
    }
    if (buffer.length > this.env.maxUploadSizeBytes) {
      throw new BadRequestException(
        `File exceeds maximum allowed size of ${Math.round(this.env.maxUploadSizeBytes / 1024 / 1024)} MB.`,
      );
    }

    const normalizedMime = mimeType === 'image/jpg' ? 'image/jpeg' : mimeType;
    const scan = await this.scanner.scanBuffer(buffer, normalizedMime);
    if (!scan.clean) {
      throw new BadRequestException(
        scan.reason || 'File failed security inspection.',
      );
    }

    if (normalizedMime === 'application/pdf') {
      try {
        const pdfDoc = await PDFDocument.load(buffer, {
          ignoreEncryption: false,
        });
        const pageCount = pdfDoc.getPageCount();
        if (pageCount < 1) {
          throw new BadRequestException('PDF has zero pages.');
        }
        if (pageCount > this.env.maxPdfPages) {
          throw new BadRequestException(
            `PDF exceeds maximum allowed ${this.env.maxPdfPages} pages.`,
          );
        }
        return {
          mimeType: normalizedMime,
          byteSize: buffer.length,
          pageCount,
          originalName,
        };
      } catch (err) {
        if (err instanceof BadRequestException) throw err;
        throw new BadRequestException(
          'Unable to read PDF. Encrypted/password-protected or corrupted PDFs cannot be printed directly.',
        );
      }
    }

    try {
      const meta = await sharp(buffer).metadata();
      if (!meta.width || !meta.height) {
        throw new BadRequestException('Image dimensions could not be read.');
      }
      return {
        mimeType: normalizedMime,
        byteSize: buffer.length,
        pageCount: 1,
        width: meta.width,
        height: meta.height,
        originalName,
      };
    } catch (err) {
      if (err instanceof BadRequestException) throw err;
      throw new BadRequestException('Corrupted or unreadable image file.');
    }
  }

  private parsePageIndices(
    selectedPages: string | undefined,
    totalPages: number,
    pageOrder?: number[],
  ): number[] {
    let indices: number[] = [];
    if (!selectedPages || selectedPages.trim().toLowerCase() === 'all') {
      indices = Array.from({ length: totalPages }, (_, i) => i + 1);
    } else {
      const set = new Set<number>();
      for (const part of selectedPages.split(',')) {
        const trimmed = part.trim();
        if (!trimmed) continue;
        if (trimmed.includes('-')) {
          const [a, b] = trimmed.split('-').map((n) => Number(n.trim()));
          if (Number.isInteger(a) && Number.isInteger(b) && a >= 1 && b >= a) {
            for (let p = a; p <= Math.min(b, totalPages); p++) {
              set.add(p);
            }
          }
        } else {
          const p = Number(trimmed);
          if (Number.isInteger(p) && p >= 1 && p <= totalPages) {
            set.add(p);
          }
        }
      }
      indices = Array.from(set).sort((a, b) => a - b);
    }

    if (indices.length === 0) {
      indices = Array.from({ length: totalPages }, (_, i) => i + 1);
    }

    if (pageOrder && pageOrder.length > 0) {
      const validSet = new Set(indices);
      const reordered = pageOrder.filter((p) => validSet.has(p));
      for (const p of indices) {
        if (!reordered.includes(p)) reordered.push(p);
      }
      return reordered;
    }

    return indices;
  }

  private async transformImageBuffer(
    buffer: Buffer,
    options: {
      rotate?: number;
      crop?: CropRectNormalized;
      grayscale?: boolean;
      aadhaarDefaultMask?: boolean;
      customMaskRect?: CropRectNormalized;
    },
  ): Promise<{ pngBuffer: Buffer; width: number; height: number }> {
    let pipeline = sharp(buffer).rotate(); // auto-orient EXIF first

    const deg = ((options.rotate ?? 0) % 360 + 360) % 360;
    if (deg !== 0) {
      pipeline = pipeline.rotate(deg);
    }

    // Materialize rotation before crop
    let workingBuf = await pipeline.png().toBuffer();
    let meta = await sharp(workingBuf).metadata();
    const imgW = meta.width || 1000;
    const imgH = meta.height || 630;

    const hasMeaningfulCrop =
      options.crop &&
      options.crop.width > 0.05 &&
      options.crop.height > 0.05 &&
      (options.crop.x > 0.002 ||
        options.crop.y > 0.002 ||
        options.crop.width < 0.998 ||
        options.crop.height < 0.998);

    if (hasMeaningfulCrop && options.crop) {
      const normX = Math.max(0, Math.min(0.95, options.crop.x));
      const normY = Math.max(0, Math.min(0.95, options.crop.y));
      const left = Math.max(0, Math.min(imgW - 10, Math.round(normX * imgW)));
      const top = Math.max(0, Math.min(imgH - 10, Math.round(normY * imgH)));
      const width = Math.max(
        10,
        Math.min(imgW - left, Math.round(options.crop.width * imgW)),
      );
      const height = Math.max(
        10,
        Math.min(imgH - top, Math.round(options.crop.height * imgH)),
      );
      workingBuf = await sharp(workingBuf)
        .extract({ left, top, width, height })
        .png()
        .toBuffer();
      meta = await sharp(workingBuf).metadata();
    }

    const finalW = meta.width || imgW;
    const finalH = meta.height || imgH;

    // Burn Aadhaar masking overlay permanently into rasterized image pixels
    if (options.customMaskRect || options.aadhaarDefaultMask) {
      const mask = options.customMaskRect || {
        x: 0.28,
        y: 0.72,
        width: 0.30,
        height: 0.13,
      };
      const rx = Math.round(Math.max(0, mask.x) * finalW);
      const ry = Math.round(Math.max(0, mask.y) * finalH);
      const rw = Math.round(Math.min(1 - mask.x, mask.width) * finalW);
      const rh = Math.round(Math.min(1 - mask.y, mask.height) * finalH);
      if (rw > 4 && rh > 4) {
        const svgOverlay = Buffer.from(
          `<svg width="${finalW}" height="${finalH}">
            <rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" fill="#0F172A" rx="4"/>
            <text x="${rx + rw / 2}" y="${ry + rh / 2 + 4}" text-anchor="middle" fill="#FFFFFF" font-size="${Math.max(10, Math.round(rh * 0.45))}" font-family="sans-serif">XXXX XXXX</text>
          </svg>`,
        );
        workingBuf = await sharp(workingBuf)
          .composite([{ input: svgOverlay, top: 0, left: 0 }])
          .png()
          .toBuffer();
      }
    }

    if (options.grayscale) {
      workingBuf = await sharp(workingBuf).grayscale().png().toBuffer();
    }

    return { pngBuffer: workingBuf, width: finalW, height: finalH };
  }

  async buildNormalPrintReadyPdf(params: {
    buffer: Buffer;
    mimeType: string;
    paperSize: PaperSize;
    colorMode: ColorMode;
    selectedPages?: string;
    rotations?: Record<number, number>;
    cropData?: CropRectNormalized;
    pageOrder?: number[];
  }): Promise<{ pdfBuffer: Buffer; effectivePageCount: number }> {
    const targetDim = PAPER_DIMENSIONS_PT[params.paperSize] || PAPER_DIMENSIONS_PT.A4;

    if (params.mimeType === 'application/pdf') {
      const srcDoc = await PDFDocument.load(params.buffer);
      const total = srcDoc.getPageCount();
      const chosenPages = this.parsePageIndices(
        params.selectedPages,
        total,
        params.pageOrder,
      );

      const outDoc = await PDFDocument.create();
      const copied = await outDoc.copyPages(
        srcDoc,
        chosenPages.map((p) => p - 1),
      );

      copied.forEach((page, idx) => {
        const pageNum = chosenPages[idx];
        const extraRot = params.rotations?.[pageNum] ?? 0;
        if (extraRot !== 0) {
          const currentRot = page.getRotation().angle;
          page.setRotation(degrees((currentRot + extraRot) % 360));
        }
        outDoc.addPage(page);
      });

      const bytes = await outDoc.save();
      return {
        pdfBuffer: Buffer.from(bytes),
        effectivePageCount: chosenPages.length,
      };
    }

    // Image -> single-page PDF scaled proportionally inside margins
    const rot = params.rotations?.[1] ?? 0;
    const { pngBuffer, width, height } = await this.transformImageBuffer(
      params.buffer,
      {
        rotate: rot,
        crop: params.cropData,
        grayscale: params.colorMode === 'bw',
      },
    );

    const outDoc = await PDFDocument.create();
    const page = outDoc.addPage([targetDim.width, targetDim.height]);
    const embedded = await outDoc.embedPng(pngBuffer);

    const margin = 24;
    const maxW = targetDim.width - margin * 2;
    const maxH = targetDim.height - margin * 2;
    const scale = Math.min(maxW / width, maxH / height);
    const drawW = width * scale;
    const drawH = height * scale;
    const x = (targetDim.width - drawW) / 2;
    const y = (targetDim.height - drawH) / 2;

    page.drawImage(embedded, { x, y, width: drawW, height: drawH });
    const bytes = await outDoc.save();
    return { pdfBuffer: Buffer.from(bytes), effectivePageCount: 1 };
  }

  /**
   * Computes proportional Front & Back A4 placement for both top-down SVG/image preview
   * and bottom-up PDF-lib page coordinates so preview and print match identically.
   */
  private computeCardSheetPlacement(params: {
    a4W: number;
    a4H: number;
    frontW: number;
    frontH: number;
    backW: number;
    backH: number;
    opts: AadhaarLayoutOptions;
    yTopDown: boolean;
  }) {
    const { a4W, a4H, frontW, frontH, backW, backH, opts, yTopDown } = params;
    const layoutFormat: CardLayoutFormat = opts.layoutFormat || 'side_by_side';
    const clamp = (val: number, min: number, max: number) =>
      Math.max(min, Math.min(max, val));

    if (layoutFormat === 'side_by_side') {
      const maxCardW = 256;
      const maxCardH = 190;
      const frontScale = Math.min(maxCardW / frontW, maxCardH / frontH);
      const backScale = Math.min(maxCardW / backW, maxCardH / backH);
      const fw = frontW * frontScale;
      const fh = frontH * frontScale;
      const bw = backW * backScale;
      const bh = backH * backScale;

      const frontOffsetX = clamp(opts.front?.offsetX ?? 0, -0.12, 0.12) * a4W;
      const frontOffsetY = clamp(opts.front?.offsetY ?? 0, -0.12, 0.12) * a4H;
      const backOffsetX = clamp(opts.back?.offsetX ?? 0, -0.12, 0.12) * a4W;
      const backOffsetY = clamp(opts.back?.offsetY ?? 0, -0.12, 0.12) * a4H;

      const halfW = a4W / 2;
      const fx = clamp((halfW - fw) / 2 + 6 + frontOffsetX, 20, halfW - fw - 10);
      const bx = clamp(
        halfW + (halfW - bw) / 2 - 6 + backOffsetX,
        halfW + 10,
        a4W - bw - 20,
      );

      // Anchor row cleanly at the top region of the A4 page (like sketch: [Front] [Back])
      const slotCenterFromTop = 165;
      const fy = yTopDown
        ? clamp(slotCenterFromTop - fh / 2 - frontOffsetY, 32, a4H - fh - 32)
        : clamp(a4H - slotCenterFromTop - fh / 2 + frontOffsetY, 32, a4H - fh - 32);
      const by = yTopDown
        ? clamp(slotCenterFromTop - bh / 2 - backOffsetY, 32, a4H - bh - 32)
        : clamp(a4H - slotCenterFromTop - bh / 2 + backOffsetY, 32, a4H - bh - 32);

      const cutLineY = yTopDown
        ? Math.min(a4H - 40, Math.max(fy + fh, by + bh) + 26)
        : Math.max(40, Math.min(fy, by) - 26);

      return {
        layoutFormat,
        fx,
        fy,
        fw,
        fh,
        bx,
        by,
        bw,
        bh,
        guideLines: [
          {
            x1: halfW,
            y1: yTopDown ? 24 : a4H - 24,
            x2: halfW,
            y2: cutLineY,
          },
          {
            x1: 20,
            y1: cutLineY,
            x2: a4W - 20,
            y2: cutLineY,
          },
        ],
      };
    }

    // Classic stacked layout (Top / Bottom halves)
    const maxCardW = 360;
    const maxCardH = 240;
    const frontScale = Math.min(maxCardW / frontW, maxCardH / frontH);
    const backScale = Math.min(maxCardW / backW, maxCardH / backH);
    const fw = frontW * frontScale;
    const fh = frontH * frontScale;
    const bw = backW * backScale;
    const bh = backH * backScale;

    const frontOffsetX = clamp(opts.front?.offsetX ?? 0, -0.2, 0.2) * a4W;
    const frontOffsetY = clamp(opts.front?.offsetY ?? 0, -0.15, 0.15) * a4H;
    const backOffsetX = clamp(opts.back?.offsetX ?? 0, -0.2, 0.2) * a4W;
    const backOffsetY = clamp(opts.back?.offsetY ?? 0, -0.15, 0.15) * a4H;

    const fx = clamp((a4W - fw) / 2 + frontOffsetX, 24, a4W - fw - 24);
    const bx = clamp((a4W - bw) / 2 + backOffsetX, 24, a4W - bw - 24);

    const fy = yTopDown
      ? clamp(a4H * 0.3 - fh / 2 - frontOffsetY, 36, a4H / 2 - fh - 24)
      : clamp(a4H * 0.68 - fh / 2 + frontOffsetY, a4H / 2 + 24, a4H - fh - 36);
    const by = yTopDown
      ? clamp(a4H * 0.68 - bh / 2 - backOffsetY, a4H / 2 + 24, a4H - bh - 36)
      : clamp(a4H * 0.3 - bh / 2 + backOffsetY, 36, a4H / 2 - bh - 24);

    return {
      layoutFormat,
      fx,
      fy,
      fw,
      fh,
      bx,
      by,
      bw,
      bh,
      guideLines: [{ x1: 40, y1: a4H / 2, x2: a4W - 40, y2: a4H / 2 }],
    };
  }

  /**
   * Dual-side Card (Aadhaar / College ID) single A4 sheet generator.
   * Preserves natural proportions (never stretches), supports side-by-side & top-bottom formats,
   * crop/rotate/reposition, and burns optional Aadhaar masking into rasterized layers.
   */
  async buildAadhaarA4PrintReadyPdf(params: {
    frontBuffer: Buffer;
    frontMime: string;
    backBuffer: Buffer;
    backMime: string;
    options?: AadhaarLayoutOptions;
  }): Promise<{ pdfBuffer: Buffer }> {
    if (
      params.frontMime === 'application/pdf' ||
      params.backMime === 'application/pdf'
    ) {
      throw new BadRequestException(
        'Please upload JPG or PNG images (or camera photos) for Front and Back sides.',
      );
    }

    const opts = params.options || {};
    const grayscale = opts.colorMode === 'bw';

    const frontImg = await this.transformImageBuffer(params.frontBuffer, {
      rotate: opts.front?.rotate ?? 0,
      crop: opts.front?.crop,
      grayscale,
      aadhaarDefaultMask: Boolean(opts.aadhaarMasked && !opts.front?.maskRect),
      customMaskRect: opts.aadhaarMasked ? opts.front?.maskRect : undefined,
    });

    const backImg = await this.transformImageBuffer(params.backBuffer, {
      rotate: opts.back?.rotate ?? 0,
      crop: opts.back?.crop,
      grayscale,
      aadhaarDefaultMask: Boolean(opts.aadhaarMasked && !opts.back?.maskRect),
      customMaskRect: opts.aadhaarMasked ? opts.back?.maskRect : undefined,
    });

    const a4W = PAPER_DIMENSIONS_PT.A4.width; // 595.28
    const a4H = PAPER_DIMENSIONS_PT.A4.height; // 841.89

    const doc = await PDFDocument.create();
    const page = doc.addPage([a4W, a4H]);

    page.drawRectangle({
      x: 0,
      y: 0,
      width: a4W,
      height: a4H,
      color: rgb(1, 1, 1),
    });

    const embeddedFront = await doc.embedPng(frontImg.pngBuffer);
    const embeddedBack = await doc.embedPng(backImg.pngBuffer);

    const layout = this.computeCardSheetPlacement({
      a4W,
      a4H,
      frontW: frontImg.width,
      frontH: frontImg.height,
      backW: backImg.width,
      backH: backImg.height,
      opts,
      yTopDown: false,
    });

    page.drawRectangle({
      x: layout.fx - 4,
      y: layout.fy - 4,
      width: layout.fw + 8,
      height: layout.fh + 8,
      borderColor: rgb(0.8, 0.84, 0.9),
      borderWidth: 0.75,
    });
    page.drawImage(embeddedFront, {
      x: layout.fx,
      y: layout.fy,
      width: layout.fw,
      height: layout.fh,
    });

    page.drawRectangle({
      x: layout.bx - 4,
      y: layout.by - 4,
      width: layout.bw + 8,
      height: layout.bh + 8,
      borderColor: rgb(0.8, 0.84, 0.9),
      borderWidth: 0.75,
    });
    page.drawImage(embeddedBack, {
      x: layout.bx,
      y: layout.by,
      width: layout.bw,
      height: layout.bh,
    });

    for (const line of layout.guideLines) {
      page.drawLine({
        start: { x: line.x1, y: line.y1 },
        end: { x: line.x2, y: line.y2 },
        thickness: 0.5,
        color: rgb(0.82, 0.85, 0.9),
        dashArray: [4, 4],
      });
    }

    const bytes = await doc.save();
    return { pdfBuffer: Buffer.from(bytes) };
  }

  /**
   * Renders a clean composite preview data URL for the A4 card sheet so customers
   * see the exact proportional arrangement before submitting.
   */
  async buildAadhaarA4PreviewSvg(params: {
    frontBuffer: Buffer;
    frontMime: string;
    backBuffer: Buffer;
    backMime: string;
    options?: AadhaarLayoutOptions;
  }): Promise<{ previewDataUrl: string }> {
    if (
      params.frontMime === 'application/pdf' ||
      params.backMime === 'application/pdf'
    ) {
      throw new BadRequestException(
        'Please upload JPG or PNG images (or camera photos) for Front and Back sides.',
      );
    }

    const opts = params.options || {};
    const grayscale = opts.colorMode === 'bw';

    const frontImg = await this.transformImageBuffer(params.frontBuffer, {
      rotate: opts.front?.rotate ?? 0,
      crop: opts.front?.crop,
      grayscale,
      aadhaarDefaultMask: Boolean(opts.aadhaarMasked && !opts.front?.maskRect),
      customMaskRect: opts.aadhaarMasked ? opts.front?.maskRect : undefined,
    });

    const backImg = await this.transformImageBuffer(params.backBuffer, {
      rotate: opts.back?.rotate ?? 0,
      crop: opts.back?.crop,
      grayscale,
      aadhaarDefaultMask: Boolean(opts.aadhaarMasked && !opts.back?.maskRect),
      customMaskRect: opts.aadhaarMasked ? opts.back?.maskRect : undefined,
    });

    const a4W = 595;
    const a4H = 842;
    const layout = this.computeCardSheetPlacement({
      a4W,
      a4H,
      frontW: frontImg.width,
      frontH: frontImg.height,
      backW: backImg.width,
      backH: backImg.height,
      opts,
      yTopDown: true,
    });

    const fx = Math.round(layout.fx);
    const fy = Math.round(layout.fy);
    const fw = Math.max(10, Math.round(layout.fw));
    const fh = Math.max(10, Math.round(layout.fh));
    const bx = Math.round(layout.bx);
    const by = Math.round(layout.by);
    const bw = Math.max(10, Math.round(layout.bw));
    const bh = Math.max(10, Math.round(layout.bh));

    const frontThumb = await sharp(frontImg.pngBuffer)
      .resize({ width: Math.min(800, frontImg.width) })
      .jpeg({ quality: 82 })
      .toBuffer();
    const backThumb = await sharp(backImg.pngBuffer)
      .resize({ width: Math.min(800, backImg.width) })
      .jpeg({ quality: 82 })
      .toBuffer();

    const linesSvg = layout.guideLines
      .map(
        (l) =>
          `<line x1="${Math.round(l.x1)}" y1="${Math.round(l.y1)}" x2="${Math.round(l.x2)}" y2="${Math.round(l.y2)}" stroke="#CBD5E1" stroke-dasharray="6,6" stroke-width="1"/>`,
      )
      .join('');

    const composite = await sharp({
      create: {
        width: a4W,
        height: a4H,
        channels: 4,
        background: { r: 255, g: 255, b: 255, alpha: 1 },
      },
    })
      .composite([
        {
          input: await sharp(frontThumb).resize(fw, fh).toBuffer(),
          left: fx,
          top: fy,
        },
        {
          input: await sharp(backThumb).resize(bw, bh).toBuffer(),
          left: bx,
          top: by,
        },
        {
          input: Buffer.from(
            `<svg width="${a4W}" height="${a4H}">
              <rect x="${fx - 3}" y="${fy - 3}" width="${fw + 6}" height="${fh + 6}" fill="none" stroke="#CBD5E1" stroke-width="1"/>
              <rect x="${bx - 3}" y="${by - 3}" width="${bw + 6}" height="${bh + 6}" fill="none" stroke="#CBD5E1" stroke-width="1"/>
              ${linesSvg}
            </svg>`,
          ),
          left: 0,
          top: 0,
        },
      ])
      .png()
      .toBuffer();

    return {
      previewDataUrl: `data:image/png;base64,${composite.toString('base64')}`,
    };
  }

  async issueSignedDownloadUrl(params: {
    fileId: string;
    shopId: string;
    purpose: 'print_job' | 'manual_download';
    ttlSeconds?: number;
  }): Promise<{ url: string; expiresInSeconds: number }> {
    const ttl = params.ttlSeconds ?? 120;
    const token = this.crypto.signDownloadToken(
      params.fileId,
      params.shopId,
      params.purpose,
      ttl,
    );
    return {
      url: `${this.env.apiPublicUrl}/documents/download/${params.fileId}?token=${encodeURIComponent(token)}`,
      expiresInSeconds: ttl,
    };
  }

  async streamSignedFile(
    fileId: string,
    token: string,
    ipAddress?: string,
  ): Promise<{
    buffer: Buffer;
    mimeType: string;
    filename: string;
  }> {
    const payload = this.crypto.verifyDownloadToken(token);
    if (!payload || payload.fileId !== fileId) {
      throw new ForbiddenException('Invalid or expired signed download URL.');
    }

    const res = await this.db.query<{
      id: string;
      shop_id: string;
      storage_key: string;
      original_filename: string;
      mime_type: string;
      iv_hex: string;
      auth_tag_hex: string;
      deleted_at: string | null;
      is_sensitive_aadhaar: boolean;
    }>(
      `SELECT id, shop_id, storage_key, original_filename, mime_type, iv_hex, auth_tag_hex, deleted_at, is_sensitive_aadhaar
       FROM order_files
       WHERE id = $1 AND shop_id = $2`,
      [fileId, payload.shopId],
    );

    if (res.rowCount === 0) {
      throw new NotFoundException('File record not found.');
    }

    const file = res.rows[0];
    if (file.deleted_at) {
      throw new NotFoundException(
        'This file has already been deleted per Print Hub privacy retention policy.',
      );
    }

    const buffer = await this.storage.getDecryptedObject(
      file.storage_key,
      file.iv_hex,
      file.auth_tag_hex,
    );

    await this.audit.log({
      actorType: payload.purpose === 'print_job' ? 'local_agent' : 'shopkeeper',
      shopId: file.shop_id,
      action: 'file.downloaded',
      resourceType: 'order_file',
      resourceId: file.id,
      ipAddress,
      metadata: {
        purpose: payload.purpose,
        isSensitiveAadhaar: file.is_sensitive_aadhaar,
      },
    });

    return {
      buffer,
      mimeType: file.mime_type,
      filename: file.original_filename,
    };
  }

  async getSignedUrlForOrderItem(
    shopId: string,
    orderItemId: string,
    actorId: string,
  ) {
    const res = await this.db.query<{ id: string }>(
      `SELECT id
       FROM order_files
       WHERE order_item_id = $1 AND shop_id = $2 AND file_role = 'print_ready_pdf' AND deleted_at IS NULL
       LIMIT 1`,
      [orderItemId, shopId],
    );
    if (res.rowCount === 0) {
      throw new NotFoundException(
        'Print-ready PDF not found or already deleted.',
      );
    }

    const signed = await this.issueSignedDownloadUrl({
      fileId: res.rows[0].id,
      shopId,
      purpose: 'manual_download',
      ttlSeconds: 180,
    });

    await this.audit.log({
      actorType: 'shopkeeper',
      actorId,
      shopId,
      action: 'file.signed_url_issued',
      resourceType: 'order_file',
      resourceId: res.rows[0].id,
    });

    return signed;
  }
}
