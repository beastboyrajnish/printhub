import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { AuthService, CreateStaffDto, LoginDto, RegisterShopDto } from './auth.service';
import { AuthGuard } from '../common/guards/auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtUserPayload } from '../security/crypto.service';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register-shop')
  registerShop(@Body() dto: RegisterShopDto, @Req() req: Request) {
    return this.authService.registerShop(dto, req.ip);
  }

  @Post('login')
  login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.authService.login(dto, undefined, req.ip);
  }

  @Post('admin/login')
  adminLogin(@Body() dto: LoginDto, @Req() req: Request) {
    return this.authService.login(dto, 'admin', req.ip);
  }

  @UseGuards(AuthGuard)
  @Get('me')
  me(@CurrentUser() user: JwtUserPayload) {
    return this.authService.getProfile(user);
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper')
  @Get('staff')
  listStaff(@CurrentUser() user: JwtUserPayload) {
    return this.authService.listStaff(user.shopId!);
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper')
  @Post('staff')
  createStaff(
    @CurrentUser() user: JwtUserPayload,
    @Body() dto: CreateStaffDto,
  ) {
    return this.authService.createStaff(user.shopId!, user.sub, dto);
  }

  @UseGuards(AuthGuard, RolesGuard)
  @Roles('shopkeeper')
  @Patch('staff/:id/status')
  toggleStaff(
    @CurrentUser() user: JwtUserPayload,
    @Param('id') staffId: string,
    @Body() body: { isActive: boolean },
  ) {
    return this.authService.toggleStaffActive(
      user.shopId!,
      staffId,
      Boolean(body.isActive),
      user.sub,
    );
  }
}
