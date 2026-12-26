import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { CryptoService } from '../security/crypto.service';
import { DocumentsService } from '../documents/documents.service';
import { FileCleanupService } from '../security/file-cleanup.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuditService } from '../security/audit.service';
import { OrdersService } from '../orders/orders.service';

export interface SyncedPrinterInput {
  externalPrinterId: string;
  name: string;
  connectionType: 'usb' | 'lan' | 'wifi' | 'manual';
  driverName?: string;
  portName?: string;
  status: 'online' | 'offline' | 'busy' | 'error' | 'unknown';
  supportsColor: boolean;
  supportsBw: boolean;
  supportsDuplex: boolean;
  paperSizes: string[];
  maxDpi?: number;
}

@Injectable()
export class AgentService {
  constructor(
    private readonly db: DatabaseService,
    private readonly crypto: CryptoService,
    private readonly documents: DocumentsService,
    private readonly cleanup: FileCleanupService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly orders: OrdersService,
  ) {}

  async createPairingCode(shopId: string, actorId: string, deviceName?: string) {
    const rawCode = this.crypto
      .generateRandomToken(6)
      .replace(/[^a-zA-Z0-9]/g, '')
      .toUpperCase()
      .slice(0, 8)
      .padEnd(8, 'X');
    const codeHash = this.crypto.hashToken(rawCode);

    const res = await this.db.query<{ id: string; pairing_expires_at: string }>(
      `INSERT INTO devices (
        shop_id, device_name, pairing_code_hash, pairing_expires_at, status
      ) VALUES ($1, $2, $3, NOW() + INTERVAL '15 minutes', 'pending_pairing')
      RETURNING id, pairing_expires_at`,
      [shopId, deviceName?.trim() || 'Shop Windows PC', codeHash],
    );

    await this.audit.log({
      actorType: 'shopkeeper',
      actorId,
      shopId,
      action: 'device.pairing_code_created',
      resourceType: 'device',
      resourceId: res.rows[0].id,
    });

    return {
      deviceId: res.rows[0].id,
      pairingCode: rawCode,
      expiresAt: res.rows[0].pairing_expires_at,
    };
  }

  async pairDevice(dto: {
    pairingCode: string;
    deviceName: string;
    machineId?: string;
    osInfo?: string;
    agentVersion?: string;
  }) {
    if (!dto.pairingCode?.trim()) {
      throw new BadRequestException('Pairing code is required.');
    }
    const codeHash = this.crypto.hashToken(dto.pairingCode.trim().toUpperCase());
    const res = await this.db.query<{
      id: string;
      shop_id: string;
      pairing_expires_at: string;
    }>(
      `SELECT id, shop_id, pairing_expires_at
       FROM devices
       WHERE pairing_code_hash = $1 AND status = 'pending_pairing'`,
      [codeHash],
    );

    if (res.rowCount === 0) {
      throw new UnauthorizedException('Invalid or already used pairing code.');
    }
    const device = res.rows[0];
    if (new Date(device.pairing_expires_at) < new Date()) {
      throw new UnauthorizedException('Pairing code has expired.');
    }

    const rawSecret = this.crypto.generateRandomToken(32);
    const secretHash = this.crypto.hashToken(rawSecret);

    const shopRes = await this.db.query<{ name: string; slug: string }>(
      `SELECT name, slug FROM shops WHERE id = $1`,
      [device.shop_id],
    );

    await this.db.query(
      `UPDATE devices
       SET device_name = $2,
           machine_id = $3,
           os_info = $4,
           agent_version = $5,
           pairing_code_hash = NULL,
           device_secret_hash = $6,
           status = 'online',
           last_heartbeat_at = NOW(),
           updated_at = NOW()
       WHERE id = $1`,
      [
        device.id,
        dto.deviceName?.trim() || 'Shop Windows PC',
        dto.machineId || null,
        dto.osInfo || 'Windows',
        dto.agentVersion || '1.0.0',
        secretHash,
      ],
    );

    await this.audit.log({
      actorType: 'local_agent',
      actorId: device.id,
      shopId: device.shop_id,
      action: 'device.paired',
      resourceType: 'device',
      resourceId: device.id,
    });

    return {
      deviceId: device.id,
      shopId: device.shop_id,
      shopName: shopRes.rows[0]?.name,
      shopSlug: shopRes.rows[0]?.slug,
      deviceSecret: rawSecret,
    };
  }

  async authenticateDevice(deviceId?: string, deviceSecret?: string) {
    if (!deviceId || !deviceSecret) {
      throw new UnauthorizedException(
        'x-device-id and x-device-secret headers are required.',
      );
    }
    const secretHash = this.crypto.hashToken(deviceSecret);
    const res = await this.db.query<{
      id: string;
      shop_id: string;
      status: string;
    }>(
      `SELECT id, shop_id, status
       FROM devices
       WHERE id = $1 AND device_secret_hash = $2`,
      [deviceId, secretHash],
    );

    if (res.rowCount === 0) {
      throw new UnauthorizedException('Invalid device credentials.');
    }
    if (res.rows[0].status === 'revoked') {
      throw new ForbiddenException('Device access has been revoked.');
    }
    return res.rows[0];
  }

  async heartbeat(
    deviceId: string,
    shopId: string,
    body: { autoStartEnabled?: boolean; agentVersion?: string },
  ) {
    await this.db.query(
      `UPDATE devices
       SET status = 'online',
           auto_start_enabled = COALESCE($2, auto_start_enabled),
           agent_version = COALESCE($3, agent_version),
           last_heartbeat_at = NOW(),
           updated_at = NOW()
       WHERE id = $1`,
      [
        deviceId,
        typeof body.autoStartEnabled === 'boolean'
          ? body.autoStartEnabled
          : null,
        body.agentVersion || null,
      ],
    );

    const shopRes = await this.db.query<{
      printing_control_state: string;
      status: string;
    }>(`SELECT printing_control_state, status FROM shops WHERE id = $1`, [
      shopId,
    ]);

    return {
      ok: true,
      serverTime: new Date().toISOString(),
      printingControlState:
        shopRes.rows[0]?.printing_control_state || 'paused',
      shopStatus: shopRes.rows[0]?.status || 'active',
    };
  }

  async syncPrinters(
    deviceId: string,
    shopId: string,
    printers: SyncedPrinterInput[],
  ) {
    for (const p of printers) {
      const upserted = await this.db.query<{ id: string }>(
        `INSERT INTO printers (
          shop_id, device_id, external_printer_id, name, connection_type,
          driver_name, port_name, status, is_simulated, last_checked_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, false, NOW())
        ON CONFLICT (shop_id, external_printer_id)
        DO UPDATE SET
          device_id = EXCLUDED.device_id,
          name = EXCLUDED.name,
          connection_type = EXCLUDED.connection_type,
          driver_name = EXCLUDED.driver_name,
          port_name = EXCLUDED.port_name,
          status = EXCLUDED.status,
          is_simulated = false,
          last_checked_at = NOW(),
          updated_at = NOW()
        RETURNING id`,
        [
          shopId,
          deviceId,
          p.externalPrinterId,
          p.name,
          p.connectionType || 'usb',
          p.driverName || null,
          p.portName || null,
          p.status || 'online',
        ],
      );

      await this.db.query(
        `INSERT INTO printer_capabilities (
          printer_id, supports_color, supports_bw, supports_duplex, paper_sizes, max_dpi
        ) VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (printer_id) DO UPDATE SET
          supports_color = EXCLUDED.supports_color,
          supports_bw = EXCLUDED.supports_bw,
          supports_duplex = EXCLUDED.supports_duplex,
          paper_sizes = EXCLUDED.paper_sizes,
          max_dpi = EXCLUDED.max_dpi,
          updated_at = NOW()`,
        [
          upserted.rows[0].id,
          Boolean(p.supportsColor),
          p.supportsBw ?? true,
          Boolean(p.supportsDuplex),
          p.paperSizes?.length ? p.paperSizes : ['A4'],
          p.maxDpi || 600,
        ],
      );
    }

    // Rebind any stranded queued/paused jobs for this shop (from no printer or offline device)
    const fallbackOnlinePrinter = await this.db.query<{ id: string }>(
      `SELECT p.id
       FROM printers p
       WHERE p.shop_id = $1 AND p.device_id = $2 AND p.is_enabled = true AND p.status = 'online'
       ORDER BY p.is_default DESC, p.created_at ASC
       LIMIT 1`,
      [shopId, deviceId],
    );
    const activePrinterId = fallbackOnlinePrinter.rows[0]?.id ?? null;

    if (activePrinterId) {
      await this.db.query(
        `UPDATE print_jobs pj
         SET device_id = $2,
             printer_id = COALESCE(pj.printer_id, $3),
             dispatch_mode = 'local_agent',
             updated_at = NOW()
         WHERE pj.shop_id = $1
           AND pj.status IN ('queued', 'paused')
           AND (
             pj.device_id IS NULL
             OR pj.printer_id IS NULL
             OR EXISTS (
               SELECT 1 FROM devices d
               WHERE d.id = pj.device_id
                 AND (d.status != 'online' OR d.last_heartbeat_at IS NULL OR d.last_heartbeat_at < NOW() - INTERVAL '3 minutes')
             )
           )`,
        [shopId, deviceId, activePrinterId],
      );
    }

    return { ok: true, syncedCount: printers.length };
  }

  async claimNextJob(deviceId: string, shopId: string) {
    const shopRes = await this.db.query<{
      printing_control_state: string;
      status: string;
    }>(`SELECT printing_control_state, status FROM shops WHERE id = $1`, [
      shopId,
    ]);
    const controlState = shopRes.rows[0]?.printing_control_state || 'paused';
    if (controlState !== 'running' || shopRes.rows[0]?.status !== 'active') {
      return { job: null, printingControlState: controlState };
    }

    const claimed = await this.db.withTransaction(async (client) => {
      const nextRes = await client.query<{
        id: string;
        job_uid: string;
        order_id: string;
        printer_id: string | null;
      }>(
        `SELECT pj.id, pj.job_uid, pj.order_id, pj.printer_id
         FROM print_jobs pj
         JOIN orders o ON o.id = pj.order_id
         WHERE pj.shop_id = $1
           AND o.status IN ('accepted', 'queued')
           AND (
             pj.status = 'queued'
             OR (pj.status = 'dispatched' AND pj.attempts < 3 AND pj.dispatched_at < NOW() - INTERVAL '3 minutes')
           )
           AND (
             pj.device_id IS NULL
             OR pj.device_id = $2
             OR EXISTS (
               SELECT 1 FROM devices d
               WHERE d.id = pj.device_id
                 AND (
                   d.status != 'online'
                   OR d.last_heartbeat_at IS NULL
                   OR d.last_heartbeat_at < NOW() - INTERVAL '3 minutes'
                 )
             )
           )
           AND EXISTS (
             SELECT 1
             FROM order_items oi
             JOIN order_files of ON of.order_item_id = oi.id
             WHERE oi.order_id = pj.order_id
               AND of.file_role = 'print_ready_pdf'
               AND of.deleted_at IS NULL
           )
         ORDER BY pj.created_at ASC
         FOR UPDATE OF pj SKIP LOCKED
         LIMIT 1`,
        [shopId, deviceId],
      );

      if (nextRes.rowCount === 0) {
        return null;
      }

      const job = nextRes.rows[0];
      await client.query(
        `UPDATE print_jobs
         SET status = 'dispatched',
             device_id = $2,
             attempts = attempts + 1,
             dispatched_at = NOW(),
             updated_at = NOW()
         WHERE id = $1`,
        [job.id, deviceId],
      );
      await client.query(
        `INSERT INTO print_job_events (print_job_id, event_type, message)
         VALUES ($1, 'dispatched_to_agent', $2)`,
        [job.id, `Claimed by device ${deviceId}`],
      );
      return job;
    });

    if (!claimed) {
      return { job: null, printingControlState: controlState };
    }

    const fileRes = await this.db.query<{
      file_id: string;
      order_code: string;
      copies: number;
      paper_size: string;
      color_mode: string;
      duplex: string;
      printer_name: string | null;
      external_printer_id: string | null;
    }>(
      `SELECT of.id AS file_id, o.order_code, ps.copies, ps.paper_size, ps.color_mode, ps.duplex,
              pr.name AS printer_name, pr.external_printer_id
       FROM orders o
       JOIN order_items oi ON oi.order_id = o.id
       JOIN print_settings ps ON ps.order_item_id = oi.id
       JOIN order_files of ON of.order_item_id = oi.id AND of.file_role = 'print_ready_pdf' AND of.deleted_at IS NULL
       LEFT JOIN printers pr ON pr.id = $2
       WHERE o.id = $1
       LIMIT 1`,
      [claimed.order_id, claimed.printer_id],
    );

    if (fileRes.rowCount === 0) {
      await this.db.query(
        `UPDATE print_jobs SET status = 'failed', error_message = 'Print-ready PDF missing or expired' WHERE id = $1`,
        [claimed.id],
      );
      return { job: null, printingControlState: controlState };
    }

    const meta = fileRes.rows[0];
    const signed = await this.documents.issueSignedDownloadUrl({
      fileId: meta.file_id,
      shopId,
      purpose: 'print_job',
      ttlSeconds: 180,
    });

    return {
      printingControlState: controlState,
      job: {
        jobId: claimed.id,
        jobUid: claimed.job_uid,
        orderId: claimed.order_id,
        orderCode: meta.order_code,
        printerName: meta.printer_name,
        externalPrinterId: meta.external_printer_id,
        copies: meta.copies,
        paperSize: meta.paper_size,
        colorMode: meta.color_mode,
        duplex: meta.duplex,
        downloadUrl: signed.url,
      },
    };
  }

  async reportJobStatus(
    deviceId: string,
    shopId: string,
    jobId: string,
    body: {
      status: 'printing' | 'completed' | 'failed';
      spoolerJobId?: string;
      errorMessage?: string;
    },
  ) {
    const jobRes = await this.db.query<{
      id: string;
      order_id: string;
      status: string;
    }>(
      `SELECT id, order_id, status FROM print_jobs WHERE id = $1 AND shop_id = $2`,
      [jobId, shopId],
    );
    if (jobRes.rowCount === 0) {
      throw new NotFoundException('Print job not found.');
    }
    const existing = jobRes.rows[0];
    if (existing.status === 'completed') {
      return { ok: true, idempotentDuplicate: true };
    }

    const orderRes = await this.db.query<{ order_code: string }>(
      `SELECT order_code FROM orders WHERE id = $1`,
      [existing.order_id],
    );
    const orderCode = orderRes.rows[0]?.order_code || '';

    if (body.status === 'printing') {
      await this.db.withTransaction(async (client) => {
        await client.query(
          `UPDATE print_jobs
           SET status = 'printing', spooler_job_id = COALESCE($2, spooler_job_id),
               started_at = COALESCE(started_at, NOW()), updated_at = NOW()
           WHERE id = $1`,
          [jobId, body.spoolerJobId || null],
        );
        await client.query(
          `UPDATE orders SET status = 'printing', updated_at = NOW() WHERE id = $1`,
          [existing.order_id],
        );
        await client.query(
          `INSERT INTO print_job_events (print_job_id, event_type, message)
           VALUES ($1, 'spooler_printing', $2)`,
          [jobId, `Spooler job ${body.spoolerJobId || 'started'} on device ${deviceId}`],
        );
      });

      await this.notifications.notifyOrder({
        shopId,
        orderId: existing.order_id,
        orderCode,
        title: 'Printing Started',
        body: 'Your document is currently printing.',
        event: 'order.updated',
        payload: { status: 'printing' },
      });
    } else if (body.status === 'completed') {
      await this.db.withTransaction(async (client) => {
        await client.query(
          `UPDATE print_jobs
           SET status = 'completed', completed_at = NOW(), updated_at = NOW()
           WHERE id = $1`,
          [jobId],
        );
        await client.query(
          `UPDATE orders SET status = 'printed', printed_at = NOW(), updated_at = NOW() WHERE id = $1`,
          [existing.order_id],
        );
        await client.query(
          `INSERT INTO print_job_events (print_job_id, event_type, message)
           VALUES ($1, 'print_completed', 'Windows Print Spooler confirmed completion')`,
          [jobId],
        );
      });

      // Immediate privacy deletion on confirmed printing
      await this.cleanup.deleteOrderFilesImmediately(
        existing.order_id,
        'printed_confirmed_agent',
      );

      await this.notifications.notifyShop({
        shopId,
        orderId: existing.order_id,
        severity: 'success',
        title: `Printed — ${orderCode}`,
        body: 'Local Agent confirmed print completion. Customer files securely deleted.',
        event: 'print_job.updated',
        payload: { orderId: existing.order_id, status: 'printed' },
      });

      await this.notifications.notifyOrder({
        shopId,
        orderId: existing.order_id,
        orderCode,
        title: 'Printed',
        body: 'Your document finished printing and source files were securely deleted.',
        event: 'order.updated',
        payload: { status: 'printed' },
      });
    } else if (body.status === 'failed') {
      await this.db.withTransaction(async (client) => {
        await client.query(
          `UPDATE print_jobs
           SET status = 'failed', error_message = $2, updated_at = NOW()
           WHERE id = $1`,
          [jobId, body.errorMessage || 'Windows Print Spooler error'],
        );
        await client.query(
          `UPDATE orders SET status = 'print_failed', updated_at = NOW() WHERE id = $1`,
          [existing.order_id],
        );
        await client.query(
          `INSERT INTO print_job_events (print_job_id, event_type, message)
           VALUES ($1, 'print_failed', $2)`,
          [jobId, body.errorMessage || 'Print failed'],
        );
      });

      await this.notifications.notifyShop({
        shopId,
        orderId: existing.order_id,
        severity: 'error',
        title: `Print Failed — ${orderCode}`,
        body: body.errorMessage || 'Windows printer reported an error. Check paper/ink and retry.',
        event: 'print_job.updated',
        payload: { orderId: existing.order_id, status: 'print_failed' },
      });
    }

    return { ok: true };
  }

  async listDevicesForShop(shopId: string) {
    const res = await this.db.query(
      `SELECT id, device_name, machine_id, os_info, agent_version, status, auto_start_enabled, last_heartbeat_at, created_at
       FROM devices
       WHERE shop_id = $1
       ORDER BY created_at DESC`,
      [shopId],
    );
    return res.rows;
  }

  async revokeDevice(shopId: string, deviceId: string, actorId: string) {
    await this.db.query(
      `UPDATE devices SET status = 'revoked', device_secret_hash = NULL, updated_at = NOW()
       WHERE id = $1 AND shop_id = $2`,
      [deviceId, shopId],
    );
    await this.audit.log({
      actorType: 'shopkeeper',
      actorId,
      shopId,
      action: 'device.revoked',
      resourceType: 'device',
      resourceId: deviceId,
    });
    return { ok: true };
  }

  async getNextPendingOrderForDevice(shopId: string) {
    const res = await this.db.query<{
      id: string;
      order_code: string;
      customer_label: string;
      total_amount: string;
      created_at: string;
      display_name: string | null;
      copies: number | null;
    }>(
      `SELECT o.id, o.order_code, o.customer_label, o.total_amount, o.created_at,
              oi.display_name, ps.copies
       FROM orders o
       LEFT JOIN order_items oi ON oi.order_id = o.id
       LEFT JOIN print_settings ps ON ps.order_item_id = oi.id
       WHERE o.shop_id = $1
         AND o.status IN ('pending', 'payment_pending', 'awaiting_payment_verification')
       ORDER BY o.created_at DESC
       LIMIT 1`,
      [shopId],
    );

    if (res.rowCount === 0) {
      return { order: null };
    }
    const row = res.rows[0];
    return {
      order: {
        orderId: row.id,
        orderCode: row.order_code,
        customerLabel: row.customer_label,
        summary: `${row.display_name || 'Print Order'}${row.copies ? ` (${row.copies}x)` : ''} • ₹${Number(row.total_amount).toFixed(2)}`,
        totalAmount: Number(row.total_amount),
        createdAt: row.created_at,
      },
    };
  }

  async decidePendingOrderFromDevice(
    shopId: string,
    deviceId: string,
    orderId: string,
    decision: 'accept' | 'reject',
  ) {
    if (decision === 'accept') {
      return this.orders.acceptOrder(shopId, orderId, deviceId, 'local_agent');
    }
    return this.orders.rejectOrder(
      shopId,
      orderId,
      deviceId,
      'local_agent',
      'Rejected by shopkeeper',
    );
  }
}
