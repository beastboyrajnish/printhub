import {
  BadRequestException,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
  Body,
} from '@nestjs/common';
import {
  FileFieldsInterceptor,
  FileInterceptor,
} from '@nestjs/platform-express';
import { Request, Response } from 'express';
import { AadhaarLayoutOptions, DocumentsService } from './documents.service';
import { AuthGuard } from '../common/guards/auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtUserPayload } from '../security/crypto.service';

@Controller('documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Post('inspect')
  @UseInterceptors(FileInterceptor('file'))
  async inspectFile(@UploadedFile() file?: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException('No file uploaded.');
    }
    return this.documents.inspectUploadedFile(
      file.buffer,
      file.mimetype,
      file.originalname,
    );
  }

  @Post('aadhaar-preview')
  @UseInterceptors(
    FileFieldsInterceptor([
      { name: 'front', maxCount: 1 },
      { name: 'back', maxCount: 1 },
    ]),
  )
  async previewAadhaar(
    @UploadedFiles()
    files: { front?: Express.Multer.File[]; back?: Express.Multer.File[] },
    @Body('options') optionsRaw?: string,
  ) {
    let options: AadhaarLayoutOptions | undefined;
    if (optionsRaw) {
      try {
        options = JSON.parse(optionsRaw) as AadhaarLayoutOptions;
      } catch {
        throw new BadRequestException('Invalid card layout options JSON.');
      }
    }

    const front = files?.front?.[0];
    const back = files?.back?.[0];
    const isSingleCard = options?.layoutFormat === 'single_top';
    if (!front || (!isSingleCard && !back)) {
      throw new BadRequestException(
        isSingleCard
          ? 'Card image is required.'
          : 'Both front and back images are required.',
      );
    }

    await this.documents.inspectUploadedFile(
      front.buffer,
      front.mimetype,
      front.originalname,
    );
    if (back) {
      await this.documents.inspectUploadedFile(
        back.buffer,
        back.mimetype,
        back.originalname,
      );
    }

    return this.documents.buildAadhaarA4PreviewSvg({
      frontBuffer: front.buffer,
      frontMime: front.mimetype,
      backBuffer: back?.buffer,
      backMime: back?.mimetype,
      options,
    });
  }

  @Get('download/:fileId')
  async downloadSigned(
    @Param('fileId') fileId: string,
    @Query('token') token: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    if (!token) {
      throw new BadRequestException('Signed download token is required.');
    }
    const { buffer, mimeType, filename } =
      await this.documents.streamSignedFile(fileId, token, req.ip);

    res.setHeader('Content-Type', mimeType);
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${filename.replace(/[^a-zA-Z0-9._-]/g, '_')}"`,
    );
    res.setHeader('Cache-Control', 'no-store, private, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(buffer);
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper', 'staff')
  @Post('order-item/:itemId/signed-url')
  getOrderItemDownloadUrl(
    @CurrentUser() user: JwtUserPayload,
    @Param('itemId') itemId: string,
  ) {
    return this.documents.getSignedUrlForOrderItem(
      user.shopId!,
      itemId,
      user.sub,
    );
  }
}
