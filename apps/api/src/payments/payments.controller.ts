import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { PaymentsService } from './payments.service';
import { AuthGuard } from '../common/guards/auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtUserPayload } from '../security/crypto.service';

@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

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
