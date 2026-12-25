import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { CryptoService } from '../../security/crypto.service';
import { DatabaseService } from '../../database/database.service';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly crypto: CryptoService,
    private readonly db: DatabaseService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const authHeader: string | undefined = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Authentication token required.');
    }

    const token = authHeader.slice(7).trim();
    let payload: ReturnType<CryptoService['verifyJwt']>;
    try {
      payload = this.crypto.verifyJwt(token);
    } catch {
      throw new UnauthorizedException('Invalid or expired session token.');
    }

    let userRes;
    try {
      userRes = await this.db.query<{
        id: string;
        email: string;
        role: 'shopkeeper' | 'staff' | 'admin';
        shop_id: string | null;
        permissions: Record<string, boolean>;
        is_active: boolean;
      }>(
        `SELECT id, email, role, shop_id, permissions, is_active
         FROM shop_users
         WHERE id = $1`,
        [payload.sub],
      );
    } catch {
      // Transient DB / connection pool interruption should not force client logout (HTTP 401)
      throw new ServiceUnavailableException(
        'Database temporarily unavailable; please retry.',
      );
    }

    if (userRes.rowCount === 0 || !userRes.rows[0].is_active) {
      throw new UnauthorizedException('Account is inactive or not found.');
    }

    const row = userRes.rows[0];
    request.user = {
      sub: row.id,
      email: row.email,
      role: row.role,
      shopId: row.shop_id,
      permissions: row.permissions || {},
    };
    return true;
  }
}
