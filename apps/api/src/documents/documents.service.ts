import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PDFDocument, degrees, rgb } from 'pdf-lib';
import sharp from 'sharp';
import { PaperSize, ColorMode } from '@printhub/shared';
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

    if (
      options.crop &&
      options.crop.width > 0.05 &&
      options.crop.height > 0.05
    ) {
      const left = Math.max(0, Math.min(imgW - 10, Math.round(options.crop.x * imgW)));
      const top = Math.max(0, Math.min(imgH - 10, Math.round(options.crop.y * imgH)));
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
   * Mandatory Aadhaar Front + Back single A4 sheet generator.
   * Preserves natural proportions (never stretches), supports crop/rotate/reposition,
   * and burns optional Aadhaar number masking into rasterized layers before embedding.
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
        'Please upload JPG or PNG images (or camera photos) for Aadhaar Front and Back sides.',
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

    // White background
    page.drawRectangle({
      x: 0,
      y: 0,
      width: a4W,
      height: a4H,
      color: rgb(1, 1, 1),
    });

    const embeddedFront = await doc.embedPng(frontImg.pngBuffer);
    const embeddedBack = await doc.embedPng(backImg.pngBuffer);

    // Target box per card half: legible standard Aadhaar print size while strictly preserving aspect ratio
    const maxCardW = 360; // ~12.7 cm max width for clear legibility
    const maxCardH = 240; // ~8.5 cm max height

    const frontScale = Math.min(
      maxCardW / frontImg.width,
      maxCardH / frontImg.height,
    );
    const frontDrawW = frontImg.width * frontScale;
    const frontDrawH = frontImg.height * frontScale;

    const backScale = Math.min(
      maxCardW / backImg.width,
      maxCardH / backImg.height,
    );
    const backDrawW = backImg.width * backScale;
    const backDrawH = backImg.height * backScale;

    const clampOffset = (val: number | undefined, min: number, max: number) =>
      Math.max(min, Math.min(max, val ?? 0));

    const frontOffsetX = clampOffset(opts.front?.offsetX, -0.2, 0.2) * a4W;
    const frontOffsetY = clampOffset(opts.front?.offsetY, -0.15, 0.15) * a4H;
    const backOffsetX = clampOffset(opts.back?.offsetX, -0.2, 0.2) * a4W;
    const backOffsetY = clampOffset(opts.back?.offsetY, -0.15, 0.15) * a4H;

    // Upper slot centered around 68% of A4 height
    const frontX = Math.max(
      24,
      Math.min(a4W - frontDrawW - 24, (a4W - frontDrawW) / 2 + frontOffsetX),
    );
    const frontY = Math.max(
      a4H / 2 + 24,
      Math.min(a4H - frontDrawH - 36, a4H * 0.68 - frontDrawH / 2 + frontOffsetY),
    );

    // Lower slot centered around 30% of A4 height
    const backX = Math.max(
      24,
      Math.min(a4W - backDrawW - 24, (a4W - backDrawW) / 2 + backOffsetX),
    );
    const backY = Math.max(
      36,
      Math.min(a4H / 2 - backDrawH - 24, a4H * 0.30 - backDrawH / 2 + backOffsetY),
    );

    // Subtle cut guides
    page.drawRectangle({
      x: frontX - 4,
      y: frontY - 4,
      width: frontDrawW + 8,
      height: frontDrawH + 8,
      borderColor: rgb(0.8, 0.84, 0.9),
      borderWidth: 0.75,
    });
    page.drawImage(embeddedFront, {
      x: frontX,
      y: frontY,
      width: frontDrawW,
      height: frontDrawH,
    });

    page.drawRectangle({
      x: backX - 4,
      y: backY - 4,
      width: backDrawW + 8,
      height: backDrawH + 8,
      borderColor: rgb(0.8, 0.84, 0.9),
      borderWidth: 0.75,
    });
    page.drawImage(embeddedBack, {
      x: backX,
      y: backY,
      width: backDrawW,
      height: backDrawH,
    });

    // Center fold/cut line
    page.drawLine({
      start: { x: 40, y: a4H / 2 },
      end: { x: a4W - 40, y: a4H / 2 },
      thickness: 0.5,
      color: rgb(0.82, 0.85, 0.9),
      dashArray: [4, 4],
    });

    const bytes = await doc.save();
    return { pdfBuffer: Buffer.from(bytes) };
  }

  /**
   * Renders a clean SVG+image preview data URL for the Aadhaar A4 sheet so customers
   * see the exact proportional arrangement before submitting.
   */
  async buildAadhaarA4PreviewSvg(params: {
    frontBuffer: Buffer;
    frontMime: string;
    backBuffer: Buffer;
    backMime: string;
    options?: AadhaarLayoutOptions;
  }): Promise<{ previewDataUrl: string }> {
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
    const maxCardW = 360;
    const maxCardH = 240;

    const frontScale = Math.min(maxCardW / frontImg.width, maxCardH / frontImg.height);
    const fw = Math.round(frontImg.width * frontScale);
    const fh = Math.round(frontImg.height * frontScale);

    const backScale = Math.min(maxCardW / backImg.width, maxCardH / backImg.height);
    const bw = Math.round(backImg.width * backScale);
    const bh = Math.round(backImg.height * backScale);

    const clampOffset = (val: number | undefined, min: number, max: number) =>
      Math.max(min, Math.min(max, val ?? 0));

    const frontOffsetX = clampOffset(opts.front?.offsetX, -0.2, 0.2) * a4W;
    const frontOffsetY = clampOffset(opts.front?.offsetY, -0.15, 0.15) * a4H;
    const backOffsetX = clampOffset(opts.back?.offsetX, -0.2, 0.2) * a4W;
    const backOffsetY = clampOffset(opts.back?.offsetY, -0.15, 0.15) * a4H;

    // SVG Y goes top-down, PDF Y goes bottom-up, so invert offsetY for SVG
    const fx = Math.round(Math.max(24, Math.min(a4W - fw - 24, (a4W - fw) / 2 + frontOffsetX)));
    const fy = Math.round(Math.max(36, Math.min(a4H / 2 - fh - 24, a4H * 0.30 - fh / 2 - frontOffsetY)));

    const bx = Math.round(Math.max(24, Math.min(a4W - bw - 24, (a4W - bw) / 2 + backOffsetX)));
    const by = Math.round(Math.max(a4H / 2 + 24, Math.min(a4H - bh - 36, a4H * 0.68 - bh / 2 - backOffsetY)));

    const frontThumb = await sharp(frontImg.pngBuffer)
      .resize({ width: Math.min(800, frontImg.width) })
      .jpeg({ quality: 82 })
      .toBuffer();
    const backThumb = await sharp(backImg.pngBuffer)
      .resize({ width: Math.min(800, backImg.width) })
      .jpeg({ quality: 82 })
      .toBuffer();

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
              <line x1="40" y1="${a4H / 2}" x2="${a4W - 40}" y2="${a4H / 2}" stroke="#CBD5E1" stroke-dasharray="6,6" stroke-width="1"/>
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
