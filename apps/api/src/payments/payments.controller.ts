import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  RawBodyRequest,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { PaymentsService } from './payments.service';
import { AuthGuard } from '../common/guards/auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtUserPayload } from '../security/crypto.service';

@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get('gateway/status')
  getGatewayStatus() {
    return this.payments.getProviderInfo();
  }

  @Post('webhook/razorpay')
  razorpayWebhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-razorpay-signature') signature: string | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    const raw = req.rawBody ?? JSON.stringify(body);
    return this.payments.handleRazorpayWebhook(raw, signature, body);
  }

  @Post('webhook/cashfree')
  cashfreeWebhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-webhook-signature') signature: string | undefined,
    @Headers('x-webhook-timestamp') timestamp: string | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    const raw = req.rawBody ?? JSON.stringify(body);
    return this.payments.handleCashfreeWebhook(raw, signature, timestamp, body);
  }

  @Post('webhook/phonepe')
  phonepeWebhook(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    return this.payments.handlePhonePeWebhook(authorization, body);
  }

  @Post('webhook/paytm')
  paytmWebhook(@Body() body: Record<string, unknown>) {
    return this.payments.handlePaytmWebhook(body);
  }

  @Post('track/:token/gateway/order')
  createCustomerGatewayOrder(
    @Param('token') token: string,
    @Req() req: Request,
    @Body() body?: { returnOrigin?: string },
  ) {
    const originHeader =
      typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    return this.payments.createCustomerRazorpayOrder(
      token,
      body?.returnOrigin || originHeader,
    );
  }

  @Post('track/:token/gateway/verify')
  verifyCustomerGateway(
    @Param('token') token: string,
    @Body()
    body: {
      gatewayOrderId: string;
      gatewayPaymentId?: string;
      signature?: string;
    },
  ) {
    return this.payments.verifyCustomerRazorpayPayment(token, body);
  }

  @Post('track/:token/gateway/simulate')
  simulateCustomerGateway(
    @Param('token') token: string,
    @Body() body: { gatewayOrderId: string },
  ) {
    return this.payments.simulateCustomerRazorpayCheckout(
      token,
      body.gatewayOrderId,
    );
  }

  @Post('track/:token/razorpay/order')
  createCustomerRazorpayOrder(
    @Param('token') token: string,
    @Req() req: Request,
    @Body() body?: { returnOrigin?: string },
  ) {
    const originHeader =
      typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    return this.payments.createCustomerRazorpayOrder(
      token,
      body?.returnOrigin || originHeader,
    );
  }

  @Post('track/:token/razorpay/verify')
  verifyCustomerRazorpay(
    @Param('token') token: string,
    @Body()
    body: {
      gatewayOrderId: string;
      gatewayPaymentId: string;
      signature: string;
    },
  ) {
    return this.payments.verifyCustomerRazorpayPayment(token, body);
  }

  @Post('track/:token/razorpay/simulate')
  simulateCustomerRazorpay(
    @Param('token') token: string,
    @Body() body: { gatewayOrderId: string },
  ) {
    return this.payments.simulateCustomerRazorpayCheckout(
      token,
      body.gatewayOrderId,
    );
  }

  @Post('track/:token/report-upi')
  reportUpi(
    @Param('token') token: string,
    @Body() body: { customerReference?: string },
  ) {
    return this.payments.reportUpiPaymentByToken(token, body.customerReference);
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper', 'staff')
  @Get()
  listPayments(@CurrentUser() user: JwtUserPayload) {
    return this.payments.listShopPayments(user.shopId!);
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper', 'staff')
  @Get('settlements/me')
  getMySettlements(@CurrentUser() user: JwtUserPayload) {
    return this.payments.getShopSettlementSummary(user.shopId!);
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper', 'staff')
  @Post(':orderId/verify')
  verifyUpi(
    @CurrentUser() user: JwtUserPayload,
    @Param('orderId') orderId: string,
    @Body() body: { decision: 'verified' | 'rejected'; note?: string },
  ) {
    return this.payments.verifyUpiPayment(
      user.shopId!,
      orderId,
      user.sub,
      user.role === 'staff' ? 'staff' : 'shopkeeper',
      body.decision,
      body.note,
    );
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper', 'staff')
  @Post(':orderId/mark-cash-paid')
  markCashPaid(
    @CurrentUser() user: JwtUserPayload,
    @Param('orderId') orderId: string,
    @Body() body: { note?: string },
  ) {
    return this.payments.markCashPaid(
      user.shopId!,
      orderId,
      user.sub,
      user.role === 'staff' ? 'staff' : 'shopkeeper',
      body.note,
    );
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper', 'staff')
  @Post(':orderId/mark-refunded')
  markRefunded(
    @CurrentUser() user: JwtUserPayload,
    @Param('orderId') orderId: string,
    @Body() body: { note?: string },
  ) {
    return this.payments.markRefundCompleted(
      user.shopId!,
      orderId,
      user.sub,
      body.note,
    );
  }
}
