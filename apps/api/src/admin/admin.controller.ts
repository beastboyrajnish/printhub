import { Body, Controller, Delete, Get, Param, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { GatewayProvider } from '@printhub/shared';
import { AdminService } from './admin.service';
import { AuthGuard } from '../common/guards/auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtUserPayload } from '../security/crypto.service';

@Controller('admin')
@UseGuards(AuthGuard, RolesGuard)
@Roles('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('overview')
  getOverview() {
    return this.admin.getOverview();
  }

  @Get('shops')
  listShops() {
    return this.admin.listShops();
  }

  @Post('shops/:id/verify')
  verifyShop(
    @CurrentUser() user: JwtUserPayload,
    @Param('id') shopId: string,
    @Body() body: { isVerified: boolean },
  ) {
    return this.admin.setShopVerification(
      shopId,
      Boolean(body.isVerified),
      user.sub,
    );
  }

  @Post('shops/:id/status')
  setShopStatus(
    @CurrentUser() user: JwtUserPayload,
    @Param('id') shopId: string,
    @Body() body: { status: 'active' | 'suspended'; reason?: string },
  ) {
    return this.admin.setShopStatus(
      shopId,
      body.status,
      user.sub,
      body.reason,
    );
  }

  @Delete('shops/:id')
  deleteInactiveShop(
    @CurrentUser() user: JwtUserPayload,
    @Param('id') shopId: string,
  ) {
    return this.admin.deleteInactiveShop(shopId, user.sub);
  }

  @Get('subscriptions')
  listSubscriptions() {
    return this.admin.listSubscriptions();
  }

  @Post('subscriptions/:shopId/extend-trial')
  extendTrial(
    @CurrentUser() user: JwtUserPayload,
    @Param('shopId') shopId: string,
    @Body() body: { extraDays: number },
  ) {
    return this.admin.extendTrial(shopId, Number(body.extraDays), user.sub);
  }

  @Get('orders')
  listOrders() {
    return this.admin.listOrdersAndFailures();
  }

  @Get('payments')
  listPayments() {
    return this.admin.listAllPayments();
  }

  @Get('payments/gateway')
  getGatewayConfig() {
    return this.admin.getPlatformGatewayConfig();
  }

  @Put('payments/gateway')
  saveGatewayConfig(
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
    return this.admin.savePlatformGatewayConfig(user.sub, body);
  }

  @Post('payments/gateway/test')
  testGatewayConfig(
    @Body()
    body?: {
      provider?: GatewayProvider;
      environment?: 'sandbox' | 'production';
      keyId?: string;
      keySecret?: string;
    },
  ) {
    return this.admin.testPlatformGatewayConnection(body);
  }

  @Post('payments/:orderId/refund')
  refundPayment(
    @CurrentUser() user: JwtUserPayload,
    @Param('orderId') orderId: string,
    @Body() body?: { note?: string },
  ) {
    return this.admin.refundOrderPayment(orderId, user.sub, body?.note);
  }

  @Get('settlements')
  getSettlements() {
    return this.admin.getSettlementDashboard();
  }

  @Post('settlements/settle-shop')
  settleShop(
    @CurrentUser() user: JwtUserPayload,
    @Body()
    body: {
      shopId: string;
      paymentIds?: string[];
      payoutMethod?: 'upi' | 'bank_transfer' | 'cashfree_payout' | 'manual';
      payoutDestination?: string;
      payoutReference: string;
      notes?: string;
    },
  ) {
    return this.admin.settleShopPayments(user.sub, body);
  }

  @Get('complaints')
  listComplaints() {
    return this.admin.listComplaints();
  }

  @Patch('complaints/:id')
  resolveComplaint(
    @CurrentUser() user: JwtUserPayload,
    @Param('id') id: string,
    @Body()
    body: {
      status: 'investigating' | 'resolved' | 'dismissed';
      adminNotes?: string;
    },
  ) {
    return this.admin.resolveComplaint(id, user.sub, body);
  }
}
