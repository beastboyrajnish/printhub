import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { GatewayProvider, ShopPricingConfig } from '@printhub/shared';
import { ShopsService } from './shops.service';
import { AuthGuard } from '../common/guards/auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtUserPayload } from '../security/crypto.service';

@Controller('shops')
export class ShopsController {
  constructor(private readonly shopsService: ShopsService) {}

  @Get('public')
  listPublic() {
    return this.shopsService.listPublicPilotShops();
  }

  @Get('public/:slug')
  getPublicShop(@Param('slug') slug: string) {
    return this.shopsService.getPublicShopBySlug(slug);
  }

  @Get('public/:slug/logo')
  async getLogo(@Param('slug') slug: string, @Res() res: Response) {
    const buf = await this.shopsService.getPublicAsset(slug, 'logo');
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(buf);
  }

  @Get('public/:slug/upi-qr')
  async getUpiQr(
    @Param('slug') slug: string,
    @Res() res: Response,
    @Query('amount') amount?: string,
    @Query('note') note?: string,
    @Query('exact') exact?: string,
    @Query('download') download?: string,
  ) {
    const { buffer, mimeType } = await this.shopsService.getShopUpiQrAsset(
      slug,
      { amount, note, exact: exact === '1' || exact === 'true' },
    );
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Cache-Control', 'no-store');
    if (download === '1' || download === 'true') {
      const ext = mimeType === 'image/jpeg' ? 'jpg' : 'png';
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${slug}-upi-qr.${ext}"`,
      );
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    }
    res.send(buffer);
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper', 'staff')
  @Get('me')
  getMyShop(@CurrentUser() user: JwtUserPayload) {
    return this.shopsService.getShopDashboardState(user.shopId!);
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper')
  @Patch('me/profile')
  updateProfile(
    @CurrentUser() user: JwtUserPayload,
    @Body() body: Record<string, unknown>,
  ) {
    return this.shopsService.updateShopProfile(user.shopId!, user.sub, body);
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper')
  @Post('me/logo')
  @UseInterceptors(FileInterceptor('file'))
  uploadLogo(
    @CurrentUser() user: JwtUserPayload,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.shopsService.uploadShopImageAsset(
      user.shopId!,
      user.sub,
      'logo',
      file,
    );
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper')
  @Post('me/upi-qr')
  @UseInterceptors(FileInterceptor('file'))
  uploadUpiQr(
    @CurrentUser() user: JwtUserPayload,
    @UploadedFile() file: Express.Multer.File,
    @Body('upiId') upiId?: string,
  ) {
    return this.shopsService.uploadShopImageAsset(
      user.shopId!,
      user.sub,
      'upi_qr',
      file,
      upiId,
    );
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper', 'staff')
  @Put('me/pricing')
  updatePricing(
    @CurrentUser() user: JwtUserPayload,
    @Body() body: Partial<ShopPricingConfig>,
  ) {
    if (user.role === 'staff' && !user.permissions?.managePricing) {
      throw new ForbiddenException(
        'Staff accounts require managePricing permission to alter rates.',
      );
    }
    return this.shopsService.updatePricing(user.shopId!, user.sub, body);
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper', 'staff')
  @Get('me/reports')
  getReports(@CurrentUser() user: JwtUserPayload) {
    return this.shopsService.getReports(user.shopId!);
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper')
  @Get('me/payment-gateway')
  getMyGatewayConfig(@CurrentUser() user: JwtUserPayload) {
    return this.shopsService.getShopGatewayConfig(user.shopId!);
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper')
  @Put('me/payment-gateway')
  saveMyGatewayConfig(
    @CurrentUser() user: JwtUserPayload,
    @Body()
    body: {
      provider?: GatewayProvider;
      environment?: 'sandbox' | 'production';
      isEnabled?: boolean;
      simulatorEnabled?: boolean;
      keyId?: string;
      keySecret?: string;
      webhookSecret?: string;
      clearKeys?: boolean;
    },
  ) {
    return this.shopsService.saveShopGatewayConfig(user.shopId!, user.sub, body);
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper')
  @Post('me/payment-gateway/test')
  testMyGatewayConfig(
    @CurrentUser() user: JwtUserPayload,
    @Body()
    body?: {
      provider?: GatewayProvider;
      environment?: 'sandbox' | 'production';
      keyId?: string;
      keySecret?: string;
    },
  ) {
    return this.shopsService.testShopGatewayConnection(user.shopId!, body);
  }
}
