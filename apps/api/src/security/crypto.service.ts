import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';
import * as jwt from 'jsonwebtoken';
import { getEnvConfig } from '../common/config/env';

export interface SignedDownloadPayload {
  fileId: string;
  shopId: string;
  purpose: 'print_job' | 'manual_download' | 'branding';
  exp: number;
}

export interface JwtUserPayload {
  sub: string;
  email: string;
  role: 'shopkeeper' | 'staff' | 'admin';
  shopId: string | null;
  permissions: Record<string, boolean>;
}

@Injectable()
export class CryptoService {
  private readonly env = getEnvConfig();

  private getAesKey(): Buffer {
    const hex = this.env.fileEncryptionKeyHex;
    if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
      return crypto.createHash('sha256').update(hex).digest();
    }
    return Buffer.from(hex, 'hex');
  }

  async hashPassword(password: string): Promise<string> {
    const salt = crypto.randomBytes(16).toString('hex');
    const derivedKey = await new Promise<Buffer>((resolve, reject) => {
      crypto.scrypt(password, salt, 64, (err, key) => {
        if (err) reject(err);
        else resolve(key);
      });
    });
    return `${salt}:${derivedKey.toString('hex')}`;
  }

  async verifyPassword(password: string, storedHash: string): Promise<boolean> {
    const [salt, expectedHex] = storedHash.split(':');
    if (!salt || !expectedHex) return false;
    const derivedKey = await new Promise<Buffer>((resolve, reject) => {
      crypto.scrypt(password, salt, 64, (err, key) => {
        if (err) reject(err);
        else resolve(key);
      });
    });
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (expectedBuf.length !== derivedKey.length) return false;
    return crypto.timingSafeEqual(expectedBuf, derivedKey);
  }

  hashToken(rawToken: string): string {
    return crypto.createHash('sha256').update(rawToken).digest('hex');
  }

  generateRandomToken(bytes = 24): string {
    return crypto.randomBytes(bytes).toString('base64url');
  }

  generateOrderCode(): string {
    const now = new Date();
    const y = String(now.getUTCFullYear()).slice(-2);
    const m = String(now.getUTCMonth() + 1).padStart(2, '0');
    const d = String(now.getUTCDate()).padStart(2, '0');
    const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
    return `PH-${y}${m}${d}-${rand}`;
  }

  sha256Buffer(buffer: Buffer): string {
    return crypto.createHash('sha256').update(buffer).digest('hex');
  }

  encryptBuffer(plaintext: Buffer): {
    ciphertext: Buffer;
    ivHex: string;
    authTagHex: string;
  } {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.getAesKey(), iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return {
      ciphertext,
      ivHex: iv.toString('hex'),
      authTagHex: authTag.toString('hex'),
    };
  }

  decryptBuffer(
    ciphertext: Buffer,
    ivHex: string,
    authTagHex: string,
  ): Buffer {
    const iv = Buffer.from(ivHex, 'hex');
    const authTag = Buffer.from(authTagHex, 'hex');
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      this.getAesKey(),
      iv,
    );
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  }

  signJwt(payload: JwtUserPayload): string {
    return jwt.sign(payload, this.env.jwtSecret, {
      expiresIn: this.env.jwtExpiresIn as jwt.SignOptions['expiresIn'],
    });
  }

  verifyJwt(token: string): JwtUserPayload {
    return jwt.verify(token, this.env.jwtSecret) as JwtUserPayload;
  }

  signDownloadToken(
    fileId: string,
    shopId: string,
    purpose: SignedDownloadPayload['purpose'],
    ttlSeconds = 120,
  ): string {
    const payload: SignedDownloadPayload = {
      fileId,
      shopId,
      purpose,
      exp: Math.floor(Date.now() / 1000) + ttlSeconds,
    };
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString(
      'base64url',
    );
    const sig = crypto
      .createHmac('sha256', this.env.fileSigningSecret)
      .update(encoded)
      .digest('base64url');
    return `${encoded}.${sig}`;
  }

  verifyDownloadToken(token: string): SignedDownloadPayload | null {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', this.env.fileSigningSecret)
      .update(encoded)
      .digest('base64url');

    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expectedSig);
    if (
      sigBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(sigBuf, expectedBuf)
    ) {
      return null;
    }

    try {
      const parsed = JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf8'),
      ) as SignedDownloadPayload;
      if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }
}
