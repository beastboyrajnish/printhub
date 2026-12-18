import { Pool } from 'pg';
import * as crypto from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as QRCode from 'qrcode';
import { getEnvConfig } from '../common/config/env';

async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return `${salt}:${derivedKey.toString('hex')}`;
}

async function createSampleQrBuffer(label: string): Promise<Buffer> {
  return QRCode.toBuffer(label, {
    width: 320,
    margin: 2,
    color: { dark: '#0F172A', light: '#FFFFFF' },
  });
}

async function seed(): Promise<void> {
  const env = getEnvConfig();
  if (env.nodeEnv === 'production') {
    throw new Error('Development seed script must not run in production.');
  }

  const pool = new Pool({ connectionString: env.databaseUrl });
  try {
    console.log('Seeding Print Hub development pilot data...');

    const adminEmail = 'admin@printhub.local';
    const existingAdmin = await pool.query(
      'SELECT id FROM shop_users WHERE email = $1',
      [adminEmail],
    );

    if (existingAdmin.rowCount === 0) {
      await pool.query(
        `INSERT INTO shop_users (shop_id, email, password_hash, full_name, role, permissions)
         VALUES (NULL, $1, $2, $3, 'admin', '{"superAdmin": true}'::jsonb)`,
        [adminEmail, await hashPassword('Admin@12345'), 'Print Hub Platform Admin'],
      );
    }

    const pilotShops = [
      {
        slug: 'campus-copy-center',
        name: 'Campus Copy & Print Center',
        description: 'Fast thesis binding, notes, and Aadhaar prints right outside Gate 2.',
        address: 'Shop 12, Vidya Market, Near Engineering College Gate 2',
        city: 'Pune',
        contactPhone: '+91 98765 11001',
        contactEmail: 'owner@campuscopy.local',
        brandColor: '#2563EB',
        upiId: 'campuscopy@upi',
        ownerEmail: 'owner1@printhub.local',
        ownerName: 'Ramesh Kulkarni',
        staffEmail: 'staff1@printhub.local',
        staffName: 'Suresh Patil',
        rateBw: 2.0,
        rateColor: 10.0,
        aadhaarRate: 20.0,
        trialOffsetDays: 12,
      },
      {
        slug: 'sharma-xerox-hub',
        name: 'Sharma Xerox & Digital Print',
        description: 'Colour laser printing, project reports, and laminated ID cards.',
        address: '45 College Road, Opposite Science Block',
        city: 'Pune',
        contactPhone: '+91 98765 22002',
        contactEmail: 'sharma@xerox.local',
        brandColor: '#1D4ED8',
        upiId: 'sharmaprint@upi',
        ownerEmail: 'owner2@printhub.local',
        ownerName: 'Vikram Sharma',
        staffEmail: null,
        staffName: null,
        rateBw: 1.5,
        rateColor: 8.0,
        aadhaarRate: 15.0,
        trialOffsetDays: 5,
      },
      {
        slug: 'metro-student-prints',
        name: 'Metro Student Prints',
        description: 'Bulk lecture notes, double-sided assignments, and quick scans.',
        address: 'G-4 Metro Plaza, Near Central Library',
        city: 'Pune',
        contactPhone: '+91 98765 33003',
        contactEmail: 'metro@prints.local',
        brandColor: '#0284C7',
        upiId: 'metroprints@upi',
        ownerEmail: 'owner3@printhub.local',
        ownerName: 'Anita Deshmukh',
        staffEmail: null,
        staffName: null,
        rateBw: 2.5,
        rateColor: 12.0,
        aadhaarRate: 25.0,
        trialOffsetDays: 15,
      },
    ];

    for (const s of pilotShops) {
      const existingShop = await pool.query<{ id: string }>(
        'SELECT id FROM shops WHERE slug = $1',
        [s.slug],
      );
      if (existingShop.rowCount && existingShop.rowCount > 0) {
        console.log(`Shop ${s.slug} already exists, skipping.`);
        continue;
      }

      const upiQrKey = `assets/upi/${s.slug}-upi-qr.png`;
      const upiQrPath = path.resolve(env.privateStorageDir, upiQrKey);
      await fs.mkdir(path.dirname(upiQrPath), { recursive: true });
      const qrBuf = await createSampleQrBuffer(
        `upi://pay?pa=${s.upiId}&pn=${encodeURIComponent(s.name)}&cu=INR`,
      );
      await fs.writeFile(upiQrPath, qrBuf);

      const shopRes = await pool.query<{ id: string }>(
        `INSERT INTO shops (
          slug, name, description, address, city, contact_phone, contact_email,
          brand_color, upi_id, upi_qr_storage_key, status, is_verified, acceptance_mode, cash_policy
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'active', true, 'manual', 'at_pickup')
        RETURNING id`,
        [
          s.slug,
          s.name,
          s.description,
          s.address,
          s.city,
          s.contactPhone,
          s.contactEmail,
          s.brandColor,
          s.upiId,
          upiQrKey,
        ],
      );
      const shopId = shopRes.rows[0].id;

      await pool.query(
        `INSERT INTO shop_pricing (
          shop_id, currency, rate_a4_bw, rate_a4_color, double_sided_discount_per_page,
          template_rates
        ) VALUES ($1, 'INR', $2, $3, 0.50, $4::jsonb)`,
        [
          shopId,
          s.rateBw,
          s.rateColor,
          JSON.stringify({
            normal: 0,
            aadhaar: s.aadhaarRate,
            pan: 20,
            id_card: 25,
            passport_photo: 40,
          }),
        ],
      );

      await pool.query(
        `INSERT INTO subscriptions (
          shop_id, plan_code, monthly_price_inr, status, trial_starts_at, trial_ends_at, grace_period_days
        ) VALUES ($1, 'shop_monthly_199', 199.00, 'trial', NOW(), NOW() + ($2 || ' days')::interval, 5)`,
        [shopId, s.trialOffsetDays],
      );

      await pool.query(
        `INSERT INTO shop_users (shop_id, email, password_hash, full_name, role, permissions)
         VALUES ($1, $2, $3, $4, 'shopkeeper', '{"manageOrders": true, "managePricing": true, "managePrinters": true, "manageStaff": true, "manageSubscription": true}'::jsonb)`,
        [shopId, s.ownerEmail, await hashPassword('Shop@12345'), s.ownerName],
      );

      if (s.staffEmail && s.staffName) {
        await pool.query(
          `INSERT INTO shop_users (shop_id, email, password_hash, full_name, role, permissions)
           VALUES ($1, $2, $3, $4, 'staff', '{"manageOrders": true, "managePrinters": true, "manageSubscription": false}'::jsonb)`,
          [shopId, s.staffEmail, await hashPassword('Staff@12345'), s.staffName],
        );
      }

      // Register simulated dev printers clearly flagged is_simulated = true (real hardware uses Local Agent)
      const p1 = await pool.query<{ id: string }>(
        `INSERT INTO printers (
          shop_id, external_printer_id, name, connection_type, driver_name,
          status, is_enabled, is_default, is_simulated, last_checked_at
        ) VALUES ($1, $2, $3, 'usb', 'Simulated Dev Driver (HP LaserJet M1005)', 'online', true, true, true, NOW())
        RETURNING id`,
        [shopId, `sim-bw-${s.slug}`, `${s.name.split(' ')[0]} Laser B&W (Dev Sim)`],
      );
      await pool.query(
        `INSERT INTO printer_capabilities (printer_id, supports_color, supports_bw, supports_duplex, paper_sizes, max_dpi)
         VALUES ($1, false, true, true, ARRAY['A4', 'Legal', 'Letter'], 600)`,
        [p1.rows[0].id],
      );

      const p2 = await pool.query<{ id: string }>(
        `INSERT INTO printers (
          shop_id, external_printer_id, name, connection_type, driver_name,
          status, is_enabled, is_default, is_simulated, last_checked_at
        ) VALUES ($1, $2, $3, 'wifi', 'Simulated Dev Driver (Epson EcoTank L3250)', 'online', true, false, true, NOW())
        RETURNING id`,
        [shopId, `sim-color-${s.slug}`, `${s.name.split(' ')[0]} EcoTank Color (Dev Sim)`],
      );
      await pool.query(
        `INSERT INTO printer_capabilities (printer_id, supports_color, supports_bw, supports_duplex, paper_sizes, max_dpi)
         VALUES ($1, true, true, false, ARRAY['A4', 'A3', 'Photo4x6'], 1200)`,
        [p2.rows[0].id],
      );
    }

    console.log('Seed completed.');
    console.log('Dev Credentials:');
    console.log('  Admin: admin@printhub.local / Admin@12345');
    console.log('  Shopkeeper 1: owner1@printhub.local / Shop@12345 (slug: campus-copy-center)');
    console.log('  Staff 1: staff1@printhub.local / Staff@12345');
    console.log('  Shopkeeper 2: owner2@printhub.local / Shop@12345 (slug: sharma-xerox-hub)');
    console.log('  Shopkeeper 3: owner3@printhub.local / Shop@12345 (slug: metro-student-prints)');
  } finally {
    await pool.end();
  }
}

seed()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Seed error:', err);
    process.exit(1);
  });
