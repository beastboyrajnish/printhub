import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrintingControlState } from '@printhub/shared';
import { DatabaseService } from '../database/database.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuditService } from '../security/audit.service';

@Injectable()
export class PrintersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  async listPrinters(shopId: string) {
    const res = await this.db.query(
      `SELECT p.*, pc.supports_color, pc.supports_bw, pc.supports_duplex,
              pc.paper_sizes, pc.max_dpi,
              d.device_name,
              CASE
                WHEN d.status = 'online' AND (d.last_heartbeat_at IS NULL OR d.last_heartbeat_at < NOW() - INTERVAL '3 minutes')
                THEN 'offline'
                ELSE d.status
              END AS device_status,
              d.last_heartbeat_at AS device_last_heartbeat_at
       FROM printers p
       JOIN printer_capabilities pc ON pc.printer_id = p.id
       LEFT JOIN devices d ON d.id = p.device_id
       WHERE p.shop_id = $1
       ORDER BY p.is_default DESC, p.created_at ASC`,
      [shopId],
    );
    return res.rows;
  }

  async addManualPrinter(
    shopId: string,
    actorId: string,
    dto: {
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
    if (!dto.name?.trim()) {
      throw new BadRequestException('Printer name is required.');
    }
    const extId = `manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    const printer = await this.db.withTransaction(async (client) => {
      if (dto.isDefault) {
        await client.query(
          `UPDATE printers SET is_default = false WHERE shop_id = $1`,
          [shopId],
        );
      }
      // Note: availability stays 'unknown' until verified by Local Agent!
      const pRes = await client.query<{ id: string }>(
        `INSERT INTO printers (
          shop_id, external_printer_id, name, connection_type, driver_name,
          status, is_enabled, is_default, is_simulated
        ) VALUES ($1, $2, $3, $4, $5, 'unknown', true, $6, false)
        RETURNING *`,
        [
          shopId,
          extId,
          dto.name.trim(),
          dto.connectionType || 'manual',
          dto.driverName?.trim() || 'Manual / Unverified',
          Boolean(dto.isDefault),
        ],
      );
      const created = pRes.rows[0];
      await client.query(
        `INSERT INTO printer_capabilities (
          printer_id, supports_color, supports_bw, supports_duplex, paper_sizes
        ) VALUES ($1, $2, $3, $4, $5)`,
        [
          created.id,
          Boolean(dto.supportsColor),
          dto.supportsBw ?? true,
          Boolean(dto.supportsDuplex),
          dto.paperSizes && dto.paperSizes.length > 0
            ? dto.paperSizes
            : ['A4'],
        ],
      );
      return created;
    });

    await this.audit.log({
      actorType: 'shopkeeper',
      actorId,
      shopId,
      action: 'printer.added',
      resourceType: 'printer',
      resourceId: printer.id,
    });

    return printer;
  }

  async updatePrinter(
    shopId: string,
    printerId: string,
    dto: {
      isEnabled?: boolean;
      isDefault?: boolean;
      supportsColor?: boolean;
      supportsBw?: boolean;
      supportsDuplex?: boolean;
      paperSizes?: string[];
    },
  ) {
    const existing = await this.db.query(
      `SELECT id FROM printers WHERE id = $1 AND shop_id = $2`,
      [printerId, shopId],
    );
    if (existing.rowCount === 0) {
      throw new NotFoundException('Printer not found for this shop.');
    }

    await this.db.withTransaction(async (client) => {
      if (dto.isDefault) {
        await client.query(
          `UPDATE printers SET is_default = false WHERE shop_id = $1`,
          [shopId],
        );
      }
      await client.query(
        `UPDATE printers SET
           is_enabled = COALESCE($3, is_enabled),
           is_default = COALESCE($4, is_default),
           updated_at = NOW()
         WHERE id = $1 AND shop_id = $2`,
        [
          printerId,
          shopId,
          typeof dto.isEnabled === 'boolean' ? dto.isEnabled : null,
          typeof dto.isDefault === 'boolean' ? dto.isDefault : null,
        ],
      );
      await client.query(
        `UPDATE printer_capabilities SET
           supports_color = COALESCE($2, supports_color),
           supports_bw = COALESCE($3, supports_bw),
           supports_duplex = COALESCE($4, supports_duplex),
           paper_sizes = COALESCE($5, paper_sizes),
           updated_at = NOW()
         WHERE printer_id = $1`,
        [
          printerId,
          typeof dto.supportsColor === 'boolean' ? dto.supportsColor : null,
          typeof dto.supportsBw === 'boolean' ? dto.supportsBw : null,
          typeof dto.supportsDuplex === 'boolean' ? dto.supportsDuplex : null,
          dto.paperSizes && dto.paperSizes.length > 0 ? dto.paperSizes : null,
        ],
      );
    });

    return { ok: true };
  }

  async setPrintingControlState(
    shopId: string,
    actorId: string,
    state: PrintingControlState,
  ) {
    if (!['running', 'paused', 'emergency_stopped'].includes(state)) {
      throw new BadRequestException('Invalid printing control state.');
    }

    await this.db.withTransaction(async (client) => {
      await client.query(
        `UPDATE shops SET printing_control_state = $2, updated_at = NOW() WHERE id = $1`,
        [shopId, state],
      );

      if (state === 'emergency_stopped') {
        await client.query(
          `UPDATE print_jobs
           SET status = 'paused', error_message = 'Emergency stop triggered from dashboard', updated_at = NOW()
           WHERE shop_id = $1 AND status IN ('queued', 'dispatched')`,
          [shopId],
        );
      } else if (state === 'running') {
        // Resuming safely moves paused jobs back to queued without duplicating any completed/printing job
        await client.query(
          `UPDATE print_jobs
           SET status = 'queued', error_message = NULL, updated_at = NOW()
           WHERE shop_id = $1 AND status = 'paused'`,
          [shopId],
        );
      }
    });

    await this.notifications.notifyShop({
      shopId,
      severity: state === 'emergency_stopped' ? 'error' : state === 'paused' ? 'warning' : 'success',
      title:
        state === 'running'
          ? 'Print Hub Printing Started'
          : state === 'paused'
            ? 'Print Hub Printing Paused'
            : 'EMERGENCY STOP Activated',
      body:
        state === 'running'
          ? 'Eligible queued jobs can now dispatch to printers without duplicating already printed jobs.'
          : state === 'paused'
            ? 'New jobs are held safely in the queue. Active physical printer hardware continues its current page unless stopped on the printer.'
            : 'All pending Print Hub job dispatches have been blocked immediately.',
      event: 'printing_control.updated',
      payload: { printingControlState: state },
    });

    await this.audit.log({
      actorType: 'shopkeeper',
      actorId,
      shopId,
      action: `printing_control.${state}`,
      resourceType: 'shop',
      resourceId: shopId,
    });

    return { printingControlState: state };
  }

  /**
   * Selects a suitable online printer matching color, duplex, and paper size.
   * Returns null if none is currently verified available (job stays safely held in queue).
   */
  async selectSuitablePrinter(
    shopId: string,
    requirements: {
      needsColor: boolean;
      needsDuplex: boolean;
      paperSize: string;
    },
  ): Promise<{ id: string; name: string; device_id: string | null; is_simulated: boolean } | null> {
    const res = await this.db.query<{
      id: string;
      name: string;
      device_id: string | null;
      is_simulated: boolean;
    }>(
      `SELECT p.id, p.name, p.device_id, p.is_simulated
       FROM printers p
       JOIN printer_capabilities pc ON pc.printer_id = p.id
       WHERE p.shop_id = $1
         AND p.is_enabled = true
         AND p.status = 'online'
         AND ($2::boolean = false OR pc.supports_color = true)
         AND ($2::boolean = true OR pc.supports_bw = true)
         AND ($3::boolean = false OR pc.supports_duplex = true)
         AND ($4 = ANY(pc.paper_sizes))
       ORDER BY p.is_default DESC, p.queue_depth ASC, p.last_checked_at DESC NULLS LAST
       LIMIT 1`,
      [shopId, requirements.needsColor, requirements.needsDuplex, requirements.paperSize],
    );

    return res.rowCount && res.rowCount > 0 ? res.rows[0] : null;
  }

  /**
   * Idempotent enqueue: ensures an accepted order gets at most ONE active print job.
   */
  async enqueueForOrder(orderId: string, shopId: string) {
    const existing = await this.db.query(
      `SELECT id, job_uid, status, printer_id
       FROM print_jobs
       WHERE order_id = $1 AND status NOT IN ('failed', 'cancelled')
       LIMIT 1`,
      [orderId],
    );
    if (existing.rowCount && existing.rowCount > 0) {
      return existing.rows[0];
    }

    const reqRes = await this.db.query<{
      color_mode: string;
      duplex: string;
      paper_size: string;
    }>(
      `SELECT ps.color_mode, ps.duplex, ps.paper_size
       FROM order_items oi
       JOIN print_settings ps ON ps.order_item_id = oi.id
       WHERE oi.order_id = $1`,
      [orderId],
    );

    const needsColor = reqRes.rows.some((r) => r.color_mode === 'color');
    const needsDuplex = reqRes.rows.some((r) => r.duplex === 'double');
    const paperSize = reqRes.rows[0]?.paper_size || 'A4';

    const selected = await this.selectSuitablePrinter(shopId, {
      needsColor,
      needsDuplex,
      paperSize,
    });

    const shopRes = await this.db.query<{ printing_control_state: PrintingControlState }>(
      `SELECT printing_control_state FROM shops WHERE id = $1`,
      [shopId],
    );
    const controlState = shopRes.rows[0]?.printing_control_state || 'running';

    const initialStatus =
      controlState === 'paused' || controlState === 'emergency_stopped'
        ? 'paused'
        : 'queued';

    const jobUid = `job-${orderId}-1`;
    const jobRes = await this.db.query(
      `INSERT INTO print_jobs (
        job_uid, order_id, shop_id, printer_id, device_id, status, dispatch_mode
      ) VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (job_uid) DO UPDATE SET updated_at = NOW()
      RETURNING *`,
      [
        jobUid,
        orderId,
        shopId,
        selected?.id ?? null,
        selected?.device_id ?? null,
        initialStatus,
        selected && !selected.is_simulated ? 'local_agent' : 'manual',
      ],
    );

    const job = jobRes.rows[0];
    await this.db.query(
      `UPDATE orders SET selected_printer_id = $2, status = 'queued', updated_at = NOW() WHERE id = $1`,
      [orderId, selected?.id ?? null],
    );

    await this.db.query(
      `INSERT INTO print_job_events (print_job_id, event_type, message, metadata)
       VALUES ($1, $2, $3, $4::jsonb)`,
      [
        job.id,
        selected ? 'printer_assigned' : 'held_no_suitable_printer',
        selected
          ? `Assigned to printer ${selected.name}${selected.is_simulated ? ' (Simulated Dev Printer - download PDF to print manually)' : ''}`
          : 'No suitable online printer available. Job held safely in queue for manual printer selection.',
        JSON.stringify({ needsColor, needsDuplex, paperSize }),
      ],
    );

    if (!selected) {
      await this.notifications.notifyShop({
        shopId,
        orderId,
        severity: 'warning',
        title: 'No Suitable Printer Available',
        body: `Order queued without an online matching printer (${needsColor ? 'Colour' : 'B&W'}, ${paperSize}${needsDuplex ? ', Duplex' : ''}). Select a printer or print manually.`,
        event: 'printer.unavailable',
        payload: { orderId, jobId: job.id },
      });
    }

    return job;
  }

  async listPrintQueue(shopId: string) {
    const res = await this.db.query(
      `SELECT pj.*, o.order_code, o.customer_label, o.status AS order_status,
              o.payment_method, o.payment_status, o.total_amount,
              p.name AS printer_name, p.status AS printer_status, p.is_simulated,
              (SELECT COUNT(*)::int FROM order_files of
               JOIN order_items oi ON oi.id = of.order_item_id
               WHERE oi.order_id = o.id AND of.deleted_at IS NULL) AS active_files_count
       FROM print_jobs pj
       JOIN orders o ON o.id = pj.order_id
       LEFT JOIN printers p ON p.id = pj.printer_id
       WHERE pj.shop_id = $1 AND pj.status != 'completed'
       ORDER BY pj.created_at DESC
       LIMIT 100`,
      [shopId],
    );
    return res.rows;
  }

  async assignPrinterToJob(
    shopId: string,
    jobId: string,
    printerId: string,
    actorId: string,
  ) {
    const printerRes = await this.db.query<{ id: string; name: string; device_id: string | null; is_simulated: boolean }>(
      `SELECT id, name, device_id, is_simulated FROM printers WHERE id = $1 AND shop_id = $2`,
      [printerId, shopId],
    );
    if (printerRes.rowCount === 0) {
      throw new NotFoundException('Selected printer not found.');
    }
    const printer = printerRes.rows[0];

    const res = await this.db.query(
      `UPDATE print_jobs
       SET printer_id = $3,
           device_id = $4,
           dispatch_mode = $5,
           status = CASE WHEN status = 'failed' THEN 'queued' ELSE status END,
           error_message = NULL,
           updated_at = NOW()
       WHERE id = $1 AND shop_id = $2
       RETURNING *`,
      [
        jobId,
        shopId,
        printer.id,
        printer.device_id,
        printer.is_simulated || !printer.device_id ? 'manual' : 'local_agent',
      ],
    );
    if (res.rowCount === 0) {
      throw new NotFoundException('Print job not found.');
    }

    await this.db.query(
      `UPDATE orders SET selected_printer_id = $2, updated_at = NOW() WHERE id = $1`,
      [res.rows[0].order_id, printer.id],
    );

    await this.db.query(
      `INSERT INTO print_job_events (print_job_id, event_type, message)
       VALUES ($1, 'manual_printer_assigned', $2)`,
      [jobId, `Manually assigned to ${printer.name} by user ${actorId}`],
    );

    return res.rows[0];
  }

  async retryFailedJob(shopId: string, jobId: string, actorId: string) {
    const jobRes = await this.db.query<{
      id: string;
      order_id: string;
      status: string;
      attempts: number;
    }>(
      `SELECT id, order_id, status, attempts FROM print_jobs WHERE id = $1 AND shop_id = $2`,
      [jobId, shopId],
    );
    if (jobRes.rowCount === 0) {
      throw new NotFoundException('Print job not found.');
    }
    const oldJob = jobRes.rows[0];
    if (oldJob.status === 'completed' || oldJob.status === 'printing') {
      throw new BadRequestException(
        'Cannot retry a job that is already printing or completed (prevents duplicate printing).',
      );
    }

    const updated = await this.db.query(
      `UPDATE print_jobs
       SET status = 'queued', error_message = NULL, updated_at = NOW()
       WHERE id = $1 AND shop_id = $2
       RETURNING *`,
      [jobId, shopId],
    );

    await this.db.query(
      `UPDATE orders SET status = 'queued', updated_at = NOW() WHERE id = $1`,
      [oldJob.order_id],
    );

    await this.db.query(
      `INSERT INTO print_job_events (print_job_id, event_type, message)
       VALUES ($1, 'job_retried', $2)`,
      [jobId, `Retried safely by user ${actorId}`],
    );

    return updated.rows[0];
  }

  async deleteQueueJob(shopId: string, jobId: string) {
    const res = await this.db.query<{ id: string; order_id: string; status: string }>(
      `DELETE FROM print_jobs
       WHERE id = $1 AND shop_id = $2
       RETURNING id, order_id, status`,
      [jobId, shopId],
    );
    if (res.rowCount === 0) {
      throw new NotFoundException('Print job not found.');
    }
    return { ok: true, deletedId: res.rows[0].id };
  }

  async clearQueueJobs(shopId: string, scope: 'completed' | 'all' = 'completed') {
    const whereClause =
      scope === 'all'
        ? ''
        : `AND status IN ('completed', 'failed', 'cancelled')`;
    const res = await this.db.query(
      `DELETE FROM print_jobs WHERE shop_id = $1 ${whereClause}`,
      [shopId],
    );
    return { ok: true, deletedCount: res.rowCount ?? 0 };
  }
}
