import { Controller, Get, Module } from '@nestjs/common';
import { DatabaseModule } from './database/database.module';
import { SecurityModule } from './security/security.module';
import { NotificationsModule } from './notifications/notifications.module';
import { AuthModule } from './auth/auth.module';
import { DocumentsModule } from './documents/documents.module';
import { ShopsModule } from './shops/shops.module';
import { PrintersModule } from './printers/printers.module';
import { SubscriptionsModule } from './subscriptions/subscriptions.module';
import { PaymentsModule } from './payments/payments.module';
import { OrdersModule } from './orders/orders.module';
import { AgentModule } from './agent/agent.module';
import { AdminModule } from './admin/admin.module';

@Controller('health')
export class HealthController {
  @Get()
  check() {
    return {
      status: 'ok',
      service: 'printhub-api',
      timestamp: new Date().toISOString(),
    };
  }
}

@Module({
  imports: [
    DatabaseModule,
    SecurityModule,
    NotificationsModule,
    AuthModule,
    DocumentsModule,
    ShopsModule,
    PrintersModule,
    SubscriptionsModule,
    PaymentsModule,
    OrdersModule,
    AgentModule,
    AdminModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
