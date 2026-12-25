import { Global, Module } from '@nestjs/common';
import { PaymentsService } from './payments.service';
import { PaymentsController } from './payments.controller';
import { RazorpayGatewayService } from './razorpay-gateway.service';

@Global()
@Module({
  providers: [RazorpayGatewayService, PaymentsService],
  controllers: [PaymentsController],
  exports: [RazorpayGatewayService, PaymentsService],
})
export class PaymentsModule {}
