import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Post,
  UseGuards,
} from '@nestjs/common';
import { SubscriptionsService } from './subscriptions.service';
import { AuthGuard } from '../common/guards/auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtUserPayload } from '../security/crypto.service';

@Controller('subscriptions')
@UseGuards(AuthGuard, RolesGuard)
@Roles('shopkeeper', 'staff')
export class SubscriptionsController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @Get('me')
  getMySubscription(@CurrentUser() user: JwtUserPayload) {
    if (user.role === 'staff' && !user.permissions?.manageSubscription) {
      throw new ForbiddenException(
        'Staff accounts cannot access subscription settings unless authorized.',
      );
    }
    return this.subscriptions.getForShop(user.shopId!);
  }

  @Post('me/renew')
  renew(
    @CurrentUser() user: JwtUserPayload,
    @Body() body: { paymentReference?: string },
  ) {
    if (user.role === 'staff' && !user.permissions?.manageSubscription) {
      throw new ForbiddenException(
        'Staff accounts cannot manage subscriptions unless authorized.',
      );
    }
    return this.subscriptions.renewSubscription(
      user.shopId!,
      user.sub,
      body.paymentReference,
    );
  }

  @Post('me/gateway/order')
  createGatewayOrder(@CurrentUser() user: JwtUserPayload) {
    if (user.role === 'staff' && !user.permissions?.manageSubscription) {
      throw new ForbiddenException(
        'Staff accounts cannot manage subscriptions unless authorized.',
      );
    }
    return this.subscriptions.createSubscriptionRazorpayOrder(user.shopId!);
  }

  @Post('me/gateway/verify')
  verifyGatewayOrder(
    @CurrentUser() user: JwtUserPayload,
    @Body()
    body: {
      gatewayOrderId: string;
      gatewayPaymentId?: string;
      signature?: string;
    },
  ) {
    if (user.role === 'staff' && !user.permissions?.manageSubscription) {
      throw new ForbiddenException(
        'Staff accounts cannot manage subscriptions unless authorized.',
      );
    }
    return this.subscriptions.verifyRazorpaySubscription(
      user.shopId!,
      user.sub,
      body,
    );
  }

  @Post('me/gateway/simulate')
  simulateGatewayOrder(
    @CurrentUser() user: JwtUserPayload,
    @Body() body: { gatewayOrderId: string },
  ) {
    if (user.role === 'staff' && !user.permissions?.manageSubscription) {
      throw new ForbiddenException(
        'Staff accounts cannot manage subscriptions unless authorized.',
      );
    }
    return this.subscriptions.simulateRazorpaySubscription(
      user.shopId!,
      user.sub,
      body.gatewayOrderId,
    );
  }

  @Post('me/razorpay/order')
  createRazorpayOrder(@CurrentUser() user: JwtUserPayload) {
    if (user.role === 'staff' && !user.permissions?.manageSubscription) {
      throw new ForbiddenException(
        'Staff accounts cannot manage subscriptions unless authorized.',
      );
    }
    return this.subscriptions.createSubscriptionRazorpayOrder(user.shopId!);
  }

  @Post('me/razorpay/verify')
  verifyRazorpayOrder(
    @CurrentUser() user: JwtUserPayload,
    @Body()
    body: {
      gatewayOrderId: string;
      gatewayPaymentId: string;
      signature: string;
    },
  ) {
    if (user.role === 'staff' && !user.permissions?.manageSubscription) {
      throw new ForbiddenException(
        'Staff accounts cannot manage subscriptions unless authorized.',
      );
    }
    return this.subscriptions.verifyRazorpaySubscription(
      user.shopId!,
      user.sub,
      body,
    );
  }

  @Post('me/razorpay/simulate')
  simulateRazorpayOrder(
    @CurrentUser() user: JwtUserPayload,
    @Body() body: { gatewayOrderId: string },
  ) {
    if (user.role === 'staff' && !user.permissions?.manageSubscription) {
      throw new ForbiddenException(
        'Staff accounts cannot manage subscriptions unless authorized.',
      );
    }
    return this.subscriptions.simulateRazorpaySubscription(
      user.shopId!,
      user.sub,
      body.gatewayOrderId,
    );
  }
}
