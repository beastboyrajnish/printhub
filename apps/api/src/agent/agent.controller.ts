import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AgentService, SyncedPrinterInput } from './agent.service';
import { AuthGuard } from '../common/guards/auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtUserPayload } from '../security/crypto.service';

@Controller('agent')
export class AgentController {
  constructor(private readonly agent: AgentService) {}

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper', 'staff')
  @Post('pairing-code')
  createPairingCode(
    @CurrentUser() user: JwtUserPayload,
    @Body() body: { deviceName?: string },
  ) {
    return this.agent.createPairingCode(
      user.shopId!,
      user.sub,
      body.deviceName,
    );
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper', 'staff')
  @Get('devices')
  listDevices(@CurrentUser() user: JwtUserPayload) {
    return this.agent.listDevicesForShop(user.shopId!);
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper')
  @Post('devices/:id/revoke')
  revokeDevice(
    @CurrentUser() user: JwtUserPayload,
    @Param('id') id: string,
  ) {
    return this.agent.revokeDevice(user.shopId!, id, user.sub);
  }

  @Post('pair')
  pairDevice(
    @Body()
    body: {
      pairingCode: string;
      deviceName: string;
      machineId?: string;
      osInfo?: string;
      agentVersion?: string;
    },
  ) {
    return this.agent.pairDevice(body);
  }

  @Post('heartbeat')
  async heartbeat(
    @Headers('x-device-id') deviceId: string,
    @Headers('x-device-secret') deviceSecret: string,
    @Body() body: { autoStartEnabled?: boolean; agentVersion?: string },
  ) {
    const dev = await this.agent.authenticateDevice(deviceId, deviceSecret);
    return this.agent.heartbeat(dev.id, dev.shop_id, body);
  }

  @Post('printers/sync')
  async syncPrinters(
    @Headers('x-device-id') deviceId: string,
    @Headers('x-device-secret') deviceSecret: string,
    @Body() body: { printers: SyncedPrinterInput[] },
  ) {
    const dev = await this.agent.authenticateDevice(deviceId, deviceSecret);
    return this.agent.syncPrinters(dev.id, dev.shop_id, body.printers || []);
  }

  @Post('jobs/claim')
  async claimNextJob(
    @Headers('x-device-id') deviceId: string,
    @Headers('x-device-secret') deviceSecret: string,
  ) {
    const dev = await this.agent.authenticateDevice(deviceId, deviceSecret);
    return this.agent.claimNextJob(dev.id, dev.shop_id);
  }

  @Get('orders/pending')
  async getNextPendingOrder(
    @Headers('x-device-id') deviceId: string,
    @Headers('x-device-secret') deviceSecret: string,
  ) {
    const dev = await this.agent.authenticateDevice(deviceId, deviceSecret);
    return this.agent.getNextPendingOrderForDevice(dev.shop_id);
  }

  @Post('orders/:orderId/accept')
  async acceptOrderFromAgent(
    @Headers('x-device-id') deviceId: string,
    @Headers('x-device-secret') deviceSecret: string,
    @Param('orderId') orderId: string,
  ) {
    const dev = await this.agent.authenticateDevice(deviceId, deviceSecret);
    return this.agent.decidePendingOrderFromDevice(
      dev.shop_id,
      dev.id,
      orderId,
      'accept',
    );
  }

  @Post('orders/:orderId/reject')
  async rejectOrderFromAgent(
    @Headers('x-device-id') deviceId: string,
    @Headers('x-device-secret') deviceSecret: string,
    @Param('orderId') orderId: string,
  ) {
    const dev = await this.agent.authenticateDevice(deviceId, deviceSecret);
    return this.agent.decidePendingOrderFromDevice(
      dev.shop_id,
      dev.id,
      orderId,
      'reject',
    );
  }

  @Post('jobs/:jobId/status')
  async reportStatus(
    @Headers('x-device-id') deviceId: string,
    @Headers('x-device-secret') deviceSecret: string,
    @Param('jobId') jobId: string,
    @Body()
    body: {
      status: 'printing' | 'completed' | 'failed';
      spoolerJobId?: string;
      errorMessage?: string;
    },
  ) {
    const dev = await this.agent.authenticateDevice(deviceId, deviceSecret);
    return this.agent.reportJobStatus(dev.id, dev.shop_id, jobId, body);
  }
}
