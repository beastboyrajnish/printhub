import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PDFDocument, degrees, rgb } from 'pdf-lib';
import sharp from 'sharp';
import {
  PaperSize,
  ColorMode,
  CardLayoutFormat,
  CropRectNormalized,
  AadhaarSideTransform,
  AadhaarLayoutOptions,
  computeCardSheetPlacement,
} from '@printhub/shared';
import { getEnvConfig } from '../common/config/env';
import { MalwareScannerService } from '../security/malware-scanner.service';
import { StorageService } from '../security/storage.service';
import { CryptoService } from '../security/crypto.service';
import { DatabaseService } from '../database/database.service';
import { AuditService } from '../security/audit.service';

export type {
  CardLayoutFormat,
  CropRectNormalized,
  AadhaarSideTransform,
  AadhaarLayoutOptions,
};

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
      maxDimension?: number;
      outputFormat?: 'jpeg' | 'png';
    },
  ): Promise<{ imageBuffer: Buffer; format: 'jpeg' | 'png'; width: number; height: number }> {
    const maxDim = options.maxDimension ?? 2000;
    const outputFormat = options.outputFormat ?? 'jpeg';

    let pipeline = sharp(buffer).rotate(); // auto-orient EXIF first

    const deg = ((options.rotate ?? 0) % 360 + 360) % 360;
    if (deg !== 0) {
      pipeline = pipeline.rotate(deg);
    }

    const hasMeaningfulCrop =
      options.crop &&
      options.crop.width > 0.05 &&
      options.crop.height > 0.05 &&
      (options.crop.x > 0.002 ||
        options.crop.y > 0.002 ||
        options.crop.width < 0.998 ||
        options.crop.height < 0.998);

    if (hasMeaningfulCrop && options.crop) {
      // Materialize rotation before fractional extract so crop coords match rotated orientation
      const rotated = await pipeline
        .png({ compressionLevel: 1 })
        .toBuffer({ resolveWithObject: true });
      const imgW = rotated.info.width || 1000;
      const imgH = rotated.info.height || 630;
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
      pipeline = sharp(rotated.data).extract({ left, top, width, height });
    }

    pipeline = pipeline.resize({
      width: maxDim,
      height: maxDim,
      fit: 'inside',
      withoutEnlargement: true,
    });

    // Burn Aadhaar masking overlay permanently into rasterized image pixels
    if (options.customMaskRect || options.aadhaarDefaultMask) {
      const resized = await pipeline
        .png({ compressionLevel: 1 })
        .toBuffer({ resolveWithObject: true });
      const finalW = resized.info.width || 1000;
      const finalH = resized.info.height || 630;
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
        pipeline = sharp(resized.data).composite([
          { input: svgOverlay, top: 0, left: 0 },
        ]);
      } else {
        pipeline = sharp(resized.data);
      }
    }

    if (options.grayscale) {
      pipeline = pipeline.grayscale();
    }

    const encoded =
      outputFormat === 'png'
        ? await pipeline
            .png({ compressionLevel: 6 })
            .toBuffer({ resolveWithObject: true })
        : await pipeline
            .flatten({ background: '#ffffff' })
            .jpeg({ quality: 82, mozjpeg: true })
            .toBuffer({ resolveWithObject: true });

    return {
      imageBuffer: encoded.data,
      format: outputFormat,
      width: encoded.info.width,
      height: encoded.info.height,
    };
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

    // Image -> single-page PDF scaled proportionally inside margins (~240 DPI JPEG for compact spooling)
    const rot = params.rotations?.[1] ?? 0;
    const { imageBuffer, format, width, height } =
      await this.transformImageBuffer(params.buffer, {
        rotate: rot,
        crop: params.cropData,
        grayscale: params.colorMode === 'bw',
        maxDimension: 2000,
        outputFormat: 'jpeg',
      });

    const outDoc = await PDFDocument.create();
    const page = outDoc.addPage([targetDim.width, targetDim.height]);
    const embedded =
      format === 'png'
        ? await outDoc.embedPng(imageBuffer)
        : await outDoc.embedJpg(imageBuffer);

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
   * Dual-side Card (Aadhaar / College ID) single A4 sheet generator.
   * Preserves natural proportions (never stretches), supports side-by-side & top-bottom formats,
   * crop/rotate/reposition, and burns optional Aadhaar masking into rasterized layers.
   */
  async buildAadhaarA4PrintReadyPdf(params: {
    frontBuffer: Buffer;
    frontMime: string;
    backBuffer?: Buffer;
    backMime?: string;
    options?: AadhaarLayoutOptions;
  }): Promise<{ pdfBuffer: Buffer }> {
    if (
      params.frontMime === 'application/pdf' ||
      params.backMime === 'application/pdf'
    ) {
      throw new BadRequestException(
        'Please upload JPG or PNG images (or camera photos) for card printing.',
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
      maxDimension: 1500,
      outputFormat: 'jpeg',
    });

    const hasBack = Boolean(params.backBuffer && opts.layoutFormat !== 'single_top');
    const backImg = hasBack && params.backBuffer
      ? await this.transformImageBuffer(params.backBuffer, {
          rotate: opts.back?.rotate ?? 0,
          crop: opts.back?.crop,
          grayscale,
          aadhaarDefaultMask: Boolean(opts.aadhaarMasked && !opts.back?.maskRect),
          customMaskRect: opts.aadhaarMasked ? opts.back?.maskRect : undefined,
          maxDimension: 1500,
          outputFormat: 'jpeg',
        })
      : null;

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

    const embeddedFront =
      frontImg.format === 'png'
        ? await doc.embedPng(frontImg.imageBuffer)
        : await doc.embedJpg(frontImg.imageBuffer);
    const embeddedBack = backImg
      ? backImg.format === 'png'
        ? await doc.embedPng(backImg.imageBuffer)
        : await doc.embedJpg(backImg.imageBuffer)
      : null;

    const layout = computeCardSheetPlacement({
      a4W,
      a4H,
      frontW: frontImg.width,
      frontH: frontImg.height,
      backW: backImg?.width ?? 1,
      backH: backImg?.height ?? 1,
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

    if (embeddedBack && layout.bw > 0 && layout.bh > 0) {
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
    }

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
    backBuffer?: Buffer;
    backMime?: string;
    options?: AadhaarLayoutOptions;
  }): Promise<{ previewDataUrl: string }> {
    if (
      params.frontMime === 'application/pdf' ||
      params.backMime === 'application/pdf'
    ) {
      throw new BadRequestException(
        'Please upload JPG or PNG images (or camera photos) for card printing.',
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
      maxDimension: 1200,
      outputFormat: 'jpeg',
    });

    const hasBack = Boolean(params.backBuffer && opts.layoutFormat !== 'single_top');
    const backImg = hasBack && params.backBuffer
      ? await this.transformImageBuffer(params.backBuffer, {
          rotate: opts.back?.rotate ?? 0,
          crop: opts.back?.crop,
          grayscale,
          aadhaarDefaultMask: Boolean(opts.aadhaarMasked && !opts.back?.maskRect),
          customMaskRect: opts.aadhaarMasked ? opts.back?.maskRect : undefined,
          maxDimension: 1200,
          outputFormat: 'jpeg',
        })
      : null;

    const a4W = 595;
    const a4H = 842;
    const layout = computeCardSheetPlacement({
      a4W,
      a4H,
      frontW: frontImg.width,
      frontH: frontImg.height,
      backW: backImg?.width ?? 1,
      backH: backImg?.height ?? 1,
      opts,
      yTopDown: true,
    });

    const fx = Math.round(layout.fx);
    const fy = Math.round(layout.fy);
    const fw = Math.max(10, Math.round(layout.fw));
    const fh = Math.max(10, Math.round(layout.fh));
    const bx = Math.round(layout.bx);
    const by = Math.round(layout.by);
    const bw = Math.round(layout.bw);
    const bh = Math.round(layout.bh);

    const frontThumb = await sharp(frontImg.imageBuffer)
      .resize({ width: Math.min(800, frontImg.width) })
      .jpeg({ quality: 82 })
      .toBuffer();

    const layers: sharp.OverlayOptions[] = [
      {
        input: await sharp(frontThumb).resize(fw, fh).toBuffer(),
        left: fx,
        top: fy,
      },
    ];

    if (backImg && bw > 10 && bh > 10) {
      const backThumb = await sharp(backImg.imageBuffer)
        .resize({ width: Math.min(800, backImg.width) })
        .jpeg({ quality: 82 })
        .toBuffer();
      layers.push({
        input: await sharp(backThumb).resize(bw, bh).toBuffer(),
        left: bx,
        top: by,
      });
    }

    const linesSvg = layout.guideLines
      .map(
        (l) =>
          `<line x1="${Math.round(l.x1)}" y1="${Math.round(l.y1)}" x2="${Math.round(l.x2)}" y2="${Math.round(l.y2)}" stroke="#CBD5E1" stroke-dasharray="6,6" stroke-width="1"/>`,
      )
      .join('');

    const backBorderSvg =
      backImg && bw > 10 && bh > 10
        ? `<rect x="${bx - 3}" y="${by - 3}" width="${bw + 6}" height="${bh + 6}" fill="none" stroke="#CBD5E1" stroke-width="1"/>`
        : '';

    layers.push({
      input: Buffer.from(
        `<svg width="${a4W}" height="${a4H}">
          <rect x="${fx - 3}" y="${fy - 3}" width="${fw + 6}" height="${fh + 6}" fill="none" stroke="#CBD5E1" stroke-width="1"/>
          ${backBorderSvg}
          ${linesSvg}
        </svg>`,
      ),
      left: 0,
      top: 0,
    });

    const composite = await sharp({
      create: {
        width: a4W,
        height: a4H,
        channels: 4,
        background: { r: 255, g: 255, b: 255, alpha: 1 },
      },
    })
      .composite(layers)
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
