import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  Req,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { Request } from 'express';
import { CreateOrderPayload, OrdersService } from './orders.service';
import { AuthGuard } from '../common/guards/auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtUserPayload } from '../security/crypto.service';

@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post('shop/:slug')
  @UseInterceptors(
    FileFieldsInterceptor([
      { name: 'document', maxCount: 1 },
      { name: 'aadhaarFront', maxCount: 1 },
      { name: 'aadhaarBack', maxCount: 1 },
    ]),
  )
  createOrder(
    @Param('slug') slug: string,
    @UploadedFiles()
    files: {
      document?: Express.Multer.File[];
      aadhaarFront?: Express.Multer.File[];
      aadhaarBack?: Express.Multer.File[];
    },
    @Body('payload') payloadRaw: string,
    @Req() req: Request,
  ) {
    if (!payloadRaw) {
      throw new BadRequestException('Order payload JSON is required.');
    }
    let payload: CreateOrderPayload;
    try {
      payload = JSON.parse(payloadRaw) as CreateOrderPayload;
    } catch {
      throw new BadRequestException('Invalid order payload JSON.');
    }

    return this.orders.createOrderForShop(
      slug,
      payload,
      files || {},
      req.ip,
      req.headers['user-agent'],
    );
  }

  @Get('track/:token')
  trackOrder(@Param('token') token: string) {
    return this.orders.trackOrderByToken(token);
  }

  @Post('track/:token/cancel')
  cancelOrder(@Param('token') token: string) {
    return this.orders.cancelByToken(token);
  }

  @Post('track/:token/complaint')
  submitComplaint(
    @Param('token') token: string,
    @Body() body: { category: string; description: string; contactInfo?: string },
  ) {
    return this.orders.submitComplaintByToken(token, body);
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper', 'staff')
  @Get()
  listShopOrders(
    @CurrentUser() user: JwtUserPayload,
    @Query('bucket') bucket?: string,
  ) {
    return this.orders.listOrdersForShop(user.shopId!, bucket);
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper', 'staff')
  @Get(':id')
  getOrderDetail(
    @CurrentUser() user: JwtUserPayload,
    @Param('id') orderId: string,
  ) {
    return this.orders.getOrderDetailForShop(user.shopId!, orderId);
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper', 'staff')
  @Post(':id/accept')
  acceptOrder(
    @CurrentUser() user: JwtUserPayload,
    @Param('id') orderId: string,
  ) {
    return this.orders.acceptOrder(
      user.shopId!,
      orderId,
      user.sub,
      user.role === 'staff' ? 'staff' : 'shopkeeper',
    );
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper', 'staff')
  @Post(':id/reject')
  rejectOrder(
    @CurrentUser() user: JwtUserPayload,
    @Param('id') orderId: string,
    @Body() body?: { reason?: string },
  ) {
    return this.orders.rejectOrder(
      user.shopId!,
      orderId,
      user.sub,
      user.role === 'staff' ? 'staff' : 'shopkeeper',
      body?.reason,
    );
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper', 'staff')
  @Post(':id/mark-printed')
  markPrinted(
    @CurrentUser() user: JwtUserPayload,
    @Param('id') orderId: string,
  ) {
    return this.orders.markPrintedManually(
      user.shopId!,
      orderId,
      user.sub,
      user.role === 'staff' ? 'staff' : 'shopkeeper',
    );
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper', 'staff')
  @Post(':id/ready-for-pickup')
  markReady(
    @CurrentUser() user: JwtUserPayload,
    @Param('id') orderId: string,
  ) {
    return this.orders.markReadyForPickup(user.shopId!, orderId, user.sub);
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper', 'staff')
  @Post(':id/collected')
  markCollected(
    @CurrentUser() user: JwtUserPayload,
    @Param('id') orderId: string,
  ) {
    return this.orders.markCollected(user.shopId!, orderId, user.sub);
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper', 'staff')
  @Post('clear')
  clearBucket(
    @CurrentUser() user: JwtUserPayload,
    @Body() body: { bucket: 'active_completed' | 'active' | 'failed' },
  ) {
    return this.orders.clearOrdersBucket(
      user.shopId!,
      body.bucket,
      user.sub,
      user.role === 'staff' ? 'staff' : 'shopkeeper',
    );
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper', 'staff')
  @Delete(':id')
  deleteOrder(
    @CurrentUser() user: JwtUserPayload,
    @Param('id') orderId: string,
  ) {
    return this.orders.deleteOrder(
      user.shopId!,
      orderId,
      user.sub,
      user.role === 'staff' ? 'staff' : 'shopkeeper',
    );
  }
}
