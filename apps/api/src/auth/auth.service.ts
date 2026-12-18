import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { CryptoService, JwtUserPayload } from '../security/crypto.service';
import { AuditService } from '../security/audit.service';
import { getEnvConfig } from '../common/config/env';

export interface RegisterShopDto {
  shopName: string;
  slug?: string;
  address: string;
  city?: string;
  contactPhone: string;
  fullName: string;
  email: string;
  password: string;
  upiId?: string;
}

export interface LoginDto {
  email: string;
  password: string;
}

export interface CreateStaffDto {
  email: string;
  fullName: string;
  phone?: string;
  password: string;
  permissions?: {
    manageOrders?: boolean;
    managePrinters?: boolean;
    managePricing?: boolean;
    manageSubscription?: boolean;
  };
}

@Injectable()
export class AuthService {
  private readonly env = getEnvConfig();

  constructor(
    private readonly db: DatabaseService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
  ) {}

  private normalizeSlug(raw: string): string {
    return raw
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64);
  }

  async registerShop(dto: RegisterShopDto, ipAddress?: string) {
    if (
      !dto.shopName?.trim() ||
      !dto.address?.trim() ||
      !dto.contactPhone?.trim() ||
      !dto.email?.trim() ||
      !dto.password ||
      dto.password.length < 8
    ) {
      throw new BadRequestException(
        'Shop name, address, phone, email, and password (min 8 chars) are required.',
      );
    }

    const email = dto.email.trim().toLowerCase();
    const baseSlug = this.normalizeSlug(dto.slug || dto.shopName);
    if (!baseSlug || baseSlug.length < 3) {
      throw new BadRequestException('Shop URL slug must be at least 3 characters.');
    }

    const existingUser = await this.db.query(
      'SELECT 1 FROM shop_users WHERE email = $1',
      [email],
    );
    if (existingUser.rowCount && existingUser.rowCount > 0) {
      throw new ConflictException('An account with this email already exists.');
    }

    let slug = baseSlug;
    const existingSlug = await this.db.query(
      'SELECT 1 FROM shops WHERE slug = $1',
      [slug],
    );
    if (existingSlug.rowCount && existingSlug.rowCount > 0) {
      slug = `${baseSlug}-${Math.floor(100 + Math.random() * 900)}`;
    }

    const passwordHash = await this.crypto.hashPassword(dto.password);

    const result = await this.db.withTransaction(async (client) => {
      const shopRes = await client.query<{
        id: string;
        slug: string;
        name: string;
        status: string;
      }>(
        `INSERT INTO shops (
          slug, name, address, city, contact_phone, contact_email, upi_id,
          status, is_verified, acceptance_mode, cash_policy
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'active', false, 'manual', 'at_pickup')
        RETURNING id, slug, name, status`,
        [
          slug,
          dto.shopName.trim(),
          dto.address.trim(),
          (dto.city || '').trim(),
          dto.contactPhone.trim(),
          email,
          dto.upiId?.trim() || null,
        ],
      );
      const shop = shopRes.rows[0];

      await client.query(
        `INSERT INTO shop_pricing (shop_id) VALUES ($1)`,
        [shop.id],
      );

      await client.query(
        `INSERT INTO subscriptions (
          shop_id, plan_code, monthly_price_inr, status, trial_starts_at, trial_ends_at, grace_period_days
        ) VALUES ($1, 'shop_monthly_199', $2, 'trial', NOW(), NOW() + ($3 || ' days')::interval, $4)`,
        [
          shop.id,
          this.env.subscriptionPriceInr,
          this.env.subscriptionTrialDays,
          this.env.subscriptionDefaultGraceDays,
        ],
      );

      const userRes = await client.query<{
        id: string;
        email: string;
        full_name: string;
        role: 'shopkeeper';
        permissions: Record<string, boolean>;
      }>(
        `INSERT INTO shop_users (shop_id, email, password_hash, full_name, phone, role, permissions)
         VALUES ($1, $2, $3, $4, $5, 'shopkeeper', '{"manageOrders": true, "managePricing": true, "managePrinters": true, "manageStaff": true, "manageSubscription": true}'::jsonb)
         RETURNING id, email, full_name, role, permissions`,
        [shop.id, email, passwordHash, dto.fullName.trim(), dto.contactPhone.trim()],
      );
      const user = userRes.rows[0];
      return { shop, user };
    });

    await this.audit.log({
      actorType: 'shopkeeper',
      actorId: result.user.id,
      shopId: result.shop.id,
      action: 'shop.registered',
      resourceType: 'shop',
      resourceId: result.shop.id,
      ipAddress,
      metadata: { slug: result.shop.slug, trialDays: this.env.subscriptionTrialDays },
    });

    const token = this.crypto.signJwt({
      sub: result.user.id,
      email: result.user.email,
      role: 'shopkeeper',
      shopId: result.shop.id,
      permissions: result.user.permissions,
    });

    return {
      accessToken: token,
      user: {
        id: result.user.id,
        email: result.user.email,
        fullName: result.user.full_name,
        role: result.user.role,
        shopId: result.shop.id,
        permissions: result.user.permissions,
      },
      shop: result.shop,
    };
  }

  async login(dto: LoginDto, expectedRole?: 'admin', ipAddress?: string) {
    if (!dto.email?.trim() || !dto.password) {
      throw new BadRequestException('Email and password are required.');
    }

    const email = dto.email.trim().toLowerCase();
    const res = await this.db.query<{
      id: string;
      shop_id: string | null;
      email: string;
      password_hash: string;
      full_name: string;
      role: 'shopkeeper' | 'staff' | 'admin';
      permissions: Record<string, boolean>;
      is_active: boolean;
    }>(
      `SELECT id, shop_id, email, password_hash, full_name, role, permissions, is_active
       FROM shop_users
       WHERE email = $1`,
      [email],
    );

    if (res.rowCount === 0) {
      throw new UnauthorizedException('Invalid email or password.');
    }

    const user = res.rows[0];
    if (!user.is_active) {
      throw new ForbiddenException('This user account has been deactivated.');
    }
    if (expectedRole === 'admin' && user.role !== 'admin') {
      throw new ForbiddenException('Administrator credentials required.');
    }

    const valid = await this.crypto.verifyPassword(dto.password, user.password_hash);
    if (!valid) {
      throw new UnauthorizedException('Invalid email or password.');
    }

    await this.db.query(
      'UPDATE shop_users SET last_login_at = NOW() WHERE id = $1',
      [user.id],
    );

    await this.audit.log({
      actorType: user.role,
      actorId: user.id,
      shopId: user.shop_id,
      action: 'auth.login',
      resourceType: 'user',
      resourceId: user.id,
      ipAddress,
    });

    const accessToken = this.crypto.signJwt({
      sub: user.id,
      email: user.email,
      role: user.role,
      shopId: user.shop_id,
      permissions: user.permissions || {},
    });

    return {
      accessToken,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        role: user.role,
        shopId: user.shop_id,
        permissions: user.permissions || {},
      },
    };
  }

  async getProfile(user: JwtUserPayload) {
    const res = await this.db.query<{
      id: string;
      shop_id: string | null;
      email: string;
      full_name: string;
      phone: string | null;
      role: string;
      permissions: Record<string, boolean>;
      last_login_at: string | null;
    }>(
      `SELECT id, shop_id, email, full_name, phone, role, permissions, last_login_at
       FROM shop_users
       WHERE id = $1`,
      [user.sub],
    );
    if (res.rowCount === 0) {
      throw new UnauthorizedException('User not found.');
    }
    const row = res.rows[0];
    return {
      id: row.id,
      shopId: row.shop_id,
      email: row.email,
      fullName: row.full_name,
      phone: row.phone,
      role: row.role,
      permissions: row.permissions,
      lastLoginAt: row.last_login_at,
    };
  }

  async listStaff(shopId: string) {
    const res = await this.db.query(
      `SELECT id, email, full_name, phone, role, permissions, is_active, last_login_at, created_at
       FROM shop_users
       WHERE shop_id = $1
       ORDER BY role ASC, created_at ASC`,
      [shopId],
    );
    return res.rows;
  }

  async createStaff(
    shopId: string,
    ownerId: string,
    dto: CreateStaffDto,
  ) {
    if (!dto.email?.trim() || !dto.fullName?.trim() || !dto.password || dto.password.length < 8) {
      throw new BadRequestException('Email, full name, and password (min 8 chars) are required.');
    }
    const email = dto.email.trim().toLowerCase();
    const existing = await this.db.query('SELECT 1 FROM shop_users WHERE email = $1', [email]);
    if (existing.rowCount && existing.rowCount > 0) {
      throw new ConflictException('Email is already registered.');
    }

    const permissions = {
      manageOrders: dto.permissions?.manageOrders ?? true,
      managePrinters: dto.permissions?.managePrinters ?? true,
      managePricing: dto.permissions?.managePricing ?? false,
      manageSubscription: dto.permissions?.manageSubscription ?? false,
    };

    const passwordHash = await this.crypto.hashPassword(dto.password);
    const res = await this.db.query(
      `INSERT INTO shop_users (shop_id, email, password_hash, full_name, phone, role, permissions)
       VALUES ($1, $2, $3, $4, $5, 'staff', $6::jsonb)
       RETURNING id, email, full_name, phone, role, permissions, is_active, created_at`,
      [shopId, email, passwordHash, dto.fullName.trim(), dto.phone?.trim() || null, JSON.stringify(permissions)],
    );

    await this.audit.log({
      actorType: 'shopkeeper',
      actorId: ownerId,
      shopId,
      action: 'staff.created',
      resourceType: 'user',
      resourceId: res.rows[0].id,
    });

    return res.rows[0];
  }

  async toggleStaffActive(shopId: string, staffId: string, isActive: boolean, actorId: string) {
    if (staffId === actorId) {
      throw new BadRequestException('Cannot deactivate your own owner account.');
    }
    const res = await this.db.query(
      `UPDATE shop_users
       SET is_active = $3, updated_at = NOW()
       WHERE id = $1 AND shop_id = $2 AND role = 'staff'
       RETURNING id, email, full_name, is_active`,
      [staffId, shopId, isActive],
    );
    if (res.rowCount === 0) {
      throw new BadRequestException('Staff member not found for this shop.');
    }
    return res.rows[0];
  }
}
