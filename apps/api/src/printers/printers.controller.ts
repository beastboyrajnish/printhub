import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { PrintingControlState } from '@printhub/shared';
import { PrintersService } from './printers.service';
import { AuthGuard } from '../common/guards/auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtUserPayload } from '../security/crypto.service';

@Controller('printers')
@UseGuards(AuthGuard, RolesGuard)
@Roles('shopkeeper', 'staff')
export class PrintersController {
  constructor(private readonly printers: PrintersService) {}

  @Get()
  listPrinters(@CurrentUser() user: JwtUserPayload) {
    return this.printers.listPrinters(user.shopId!);
  }

  @Post()
  addManualPrinter(
    @CurrentUser() user: JwtUserPayload,
    @Body()
    body: {
      name: string;
      connectionType: 'usb' | 'lan' | 'wifi' | 'manual';
      driverName?: string;
      supportsColor?: boolean;
      supportsBw?: boolean;
      supportsDuplex?: boolean;
      paperSizes?: string[];
      isDefault?: boolean;
    },
  ) {
    return this.printers.addManualPrinter(user.shopId!, user.sub, body);
  }

  @Patch(':id')
  updatePrinter(
    @CurrentUser() user: JwtUserPayload,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.printers.updatePrinter(user.shopId!, id, body);
  }

  @Post('controls')
  setControls(
    @CurrentUser() user: JwtUserPayload,
    @Body() body: { state: PrintingControlState },
  ) {
    return this.printers.setPrintingControlState(
      user.shopId!,
      user.sub,
      body.state,
    );
  }

  @Get('queue')
  listQueue(@CurrentUser() user: JwtUserPayload) {
    return this.printers.listPrintQueue(user.shopId!);
  }

  @Post('queue/:jobId/assign-printer')
  assignPrinter(
    @CurrentUser() user: JwtUserPayload,
    @Param('jobId') jobId: string,
    @Body() body: { printerId: string },
  ) {
    return this.printers.assignPrinterToJob(
      user.shopId!,
      jobId,
      body.printerId,
      user.sub,
    );
  }

  @Post('queue/:jobId/retry')
  retryJob(
    @CurrentUser() user: JwtUserPayload,
    @Param('jobId') jobId: string,
  ) {
    return this.printers.retryFailedJob(user.shopId!, jobId, user.sub);
  }

  @Post('queue/clear')
  clearQueue(
    @CurrentUser() user: JwtUserPayload,
    @Body() body?: { scope?: 'completed' | 'all' },
  ) {
    return this.printers.clearQueueJobs(
      user.shopId!,
      body?.scope === 'all' ? 'all' : 'completed',
    );
  }

  @Delete('queue/:jobId')
  deleteQueueJob(
    @CurrentUser() user: JwtUserPayload,
    @Param('jobId') jobId: string,
  ) {
    return this.printers.deleteQueueJob(user.shopId!, jobId);
  }
}
