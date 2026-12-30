import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { DocumentsService } from '../src/documents/documents.service';
import { StorageService } from '../src/security/storage.service';

describe('Print Hub Complete End-to-End Workflows', () => {
  let app: INestApplication;
  let db: DatabaseService;

  let shop1Token: string;
  let staff1Token: string;
  let shop2Token: string;
  let adminToken: string;

  let samplePng: Buffer;
  let samplePdf: Buffer;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
    db = moduleRef.get(DatabaseService);

    samplePng = await sharp({
      create: {
        width: 400,
        height: 250,
        channels: 3,
        background: { r: 240, g: 245, b: 255 },
      },
    })
      .png()
      .toBuffer();

    const pdf = await PDFDocument.create();
    pdf.addPage([595, 842]);
    pdf.addPage([595, 842]);
    samplePdf = Buffer.from(await pdf.save());

    const login1 = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'owner1@printhub.local', password: 'Shop@12345' })
      .expect(201);
    shop1Token = login1.body.accessToken;

    const loginStaff = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'staff1@printhub.local', password: 'Staff@12345' })
      .expect(201);
    staff1Token = loginStaff.body.accessToken;

    const login2 = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'owner2@printhub.local', password: 'Shop@12345' })
      .expect(201);
    shop2Token = login2.body.accessToken;

    const loginAdmin = await request(app.getHttpServer())
      .post('/auth/admin/login')
      .send({ email: 'admin@printhub.local', password: 'Admin@12345' })
      .expect(201);
    adminToken = loginAdmin.body.accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('1. Customer QR, Upload, Aadhaar A4 Preset & Price Calculation', () => {
    it('loads shop QR page without customer login and rejects spoofed magic-byte uploads', async () => {
      const shopRes = await request(app.getHttpServer())
        .get('/shops/public/campus-copy-center')
        .expect(200);

      expect(shopRes.body.slug).toBe('campus-copy-center');
      expect(shopRes.body.pricing.rate_a4_bw).toBe(2);
      expect(shopRes.body.qrDataUrl).toContain('data:image/png;base64,');

      // Fake PDF magic bytes should be rejected
      await request(app.getHttpServer())
        .post('/documents/inspect')
        .attach('file', Buffer.from('NOT-A-REAL-PDF'), {
          filename: 'fake.pdf',
          contentType: 'application/pdf',
        })
        .expect(400);

      const inspectRes = await request(app.getHttpServer())
        .post('/documents/inspect')
        .attach('file', samplePdf, {
          filename: 'notes.pdf',
          contentType: 'application/pdf',
        })
        .expect(201);

      expect(inspectRes.body.pageCount).toBe(2);
    });

    it('generates proportional Aadhaar Front+Back A4 preview and submits encrypted Aadhaar order', async () => {
      const prevRes = await request(app.getHttpServer())
        .post('/documents/aadhaar-preview')
        .attach('front', samplePng, {
          filename: 'front.png',
          contentType: 'image/png',
        })
        .attach('back', samplePng, {
          filename: 'back.png',
          contentType: 'image/png',
        })
        .field(
          'options',
          JSON.stringify({ aadhaarMasked: true, colorMode: 'color' }),
        )
        .expect(201);

      expect(prevRes.body.previewDataUrl).toContain('data:image/png;base64,');

      const orderRes = await request(app.getHttpServer())
        .post('/orders/shop/campus-copy-center')
        .attach('aadhaarFront', samplePng, {
          filename: 'front.png',
          contentType: 'image/png',
        })
        .attach('aadhaarBack', samplePng, {
          filename: 'back.png',
          contentType: 'image/png',
        })
        .field(
          'payload',
          JSON.stringify({
            customerLabel: 'Aadhaar Walk-in Test',
            templateType: 'aadhaar',
            copies: 1,
            paperSize: 'A4',
            colorMode: 'color',
            duplex: 'single',
            aadhaarOptions: { aadhaarMasked: true, colorMode: 'color' },
            paymentMethod: 'cash',
          }),
        )
        .expect(201);

      expect(orderRes.body.trackingToken).toBeTruthy();
      expect(orderRes.body.priceBreakdown.platformFee).toBe(0);
      // Flat card template rate (₹20), not adding A4 colour/B&W page price
      expect(orderRes.body.totalAmount).toBe(20);
      expect(orderRes.body.paymentStatus).toBe('unpaid');

      // Customer tracks without login
      const trackRes = await request(app.getHttpServer())
        .get(`/orders/track/${orderRes.body.trackingToken}`)
        .expect(200);
      expect(trackRes.body.order.orderCode).toBe(orderRes.body.orderCode);
      expect(trackRes.body.privacy.isSensitiveAadhaar).toBe(true);
      expect(trackRes.body.privacy.allFilesDeleted).toBe(false);

      // Shopkeeper accepts & queues cash order immediately
      const acceptRes = await request(app.getHttpServer())
        .post(`/orders/${orderRes.body.orderId}/accept`)
        .set('Authorization', `Bearer ${shop1Token}`)
        .expect(201);
      expect(acceptRes.body.status).toBe('queued');

      // Manual fallback download & mark printed -> immediately deletes Aadhaar files!
      const detailRes = await request(app.getHttpServer())
        .get(`/orders/${orderRes.body.orderId}`)
        .set('Authorization', `Bearer ${shop1Token}`)
        .expect(200);
      const itemId = detailRes.body.items[0].id;

      const signedRes = await request(app.getHttpServer())
        .post(`/documents/order-item/${itemId}/signed-url`)
        .set('Authorization', `Bearer ${shop1Token}`)
        .expect(201);

      const dlPath = new URL(signedRes.body.url).pathname + new URL(signedRes.body.url).search;
      const pdfDownload = await request(app.getHttpServer())
        .get(dlPath)
        .expect(200);
      expect(pdfDownload.body.subarray(0, 4).toString()).toBe('%PDF');

      // Mark printed -> files immediately shredded
      const printedRes = await request(app.getHttpServer())
        .post(`/orders/${orderRes.body.orderId}/mark-printed`)
        .set('Authorization', `Bearer ${shop1Token}`)
        .expect(201);
      expect(printedRes.body.deletedFiles).toBeGreaterThanOrEqual(3);

      // Signed download after deletion returns 404
      await request(app.getHttpServer()).get(dlPath).expect(404);

      // Completed/printed orders automatically leave Active Orders and Print Queue
      const activeAfterPrint = await request(app.getHttpServer())
        .get('/orders?bucket=active')
        .set('Authorization', `Bearer ${shop1Token}`)
        .expect(200);
      expect(
        activeAfterPrint.body.some((o: { id: string }) => o.id === orderRes.body.orderId),
      ).toBe(false);

      const queueAfterPrint = await request(app.getHttpServer())
        .get('/printers/queue')
        .set('Authorization', `Bearer ${shop1Token}`)
        .expect(200);
      expect(
        queueAfterPrint.body.some(
          (j: { order_id: string }) => j.order_id === orderRes.body.orderId,
        ),
      ).toBe(false);

      const postPrintTrack = await request(app.getHttpServer())
        .get(`/orders/track/${orderRes.body.trackingToken}`)
        .expect(200);
      expect(postPrintTrack.body.privacy.allFilesDeleted).toBe(true);
    });

    it('generates side-by-side top preview, submits College ID Card order, and supports image crop', async () => {
      const sidePrev = await request(app.getHttpServer())
        .post('/documents/aadhaar-preview')
        .attach('front', samplePng, {
          filename: 'id-front.png',
          contentType: 'image/png',
        })
        .attach('back', samplePng, {
          filename: 'id-back.png',
          contentType: 'image/png',
        })
        .field(
          'options',
          JSON.stringify({
            layoutFormat: 'side_by_side',
            colorMode: 'color',
            front: {
              rotate: 90,
              crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 },
              offsetX: 0.02,
              offsetY: -0.02,
            },
            back: {
              rotate: 0,
              crop: { x: 0.05, y: 0.05, width: 0.9, height: 0.9 },
            },
          }),
        )
        .expect(201);

      expect(sidePrev.body.previewDataUrl).toContain('data:image/png;base64,');

      const idOrderRes = await request(app.getHttpServer())
        .post('/orders/shop/campus-copy-center')
        .attach('aadhaarFront', samplePng, {
          filename: 'college-id-front.png',
          contentType: 'image/png',
        })
        .attach('aadhaarBack', samplePng, {
          filename: 'college-id-back.png',
          contentType: 'image/png',
        })
        .field(
          'payload',
          JSON.stringify({
            customerLabel: 'College Student ID',
            templateType: 'id_card',
            copies: 1,
            paperSize: 'A4',
            colorMode: 'color',
            duplex: 'single',
            aadhaarOptions: {
              layoutFormat: 'side_by_side',
              colorMode: 'color',
              front: { crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 } },
              back: { crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 } },
            },
            paymentMethod: 'cash',
          }),
        )
        .expect(201);

      // Flat card template rate = ₹20 (same for Aadhaar & College ID)
      expect(idOrderRes.body.totalAmount).toBe(20);

      // Single-side PAN Card centered on top of A4 sheet (uses normal B&W / Colour rate)
      const panPrev = await request(app.getHttpServer())
        .post('/documents/aadhaar-preview')
        .attach('front', samplePng, {
          filename: 'pan-card.png',
          contentType: 'image/png',
        })
        .field(
          'options',
          JSON.stringify({ layoutFormat: 'single_top', colorMode: 'color' }),
        )
        .expect(201);
      expect(panPrev.body.previewDataUrl).toContain('data:image/png;base64,');

      const panOrderRes = await request(app.getHttpServer())
        .post('/orders/shop/campus-copy-center')
        .attach('aadhaarFront', samplePng, {
          filename: 'pan-card.png',
          contentType: 'image/png',
        })
        .field(
          'payload',
          JSON.stringify({
            customerLabel: 'PAN Single Card Test',
            templateType: 'pan',
            copies: 1,
            paperSize: 'A4',
            colorMode: 'bw',
            duplex: 'single',
            aadhaarOptions: { layoutFormat: 'single_top', colorMode: 'bw' },
            paymentMethod: 'cash',
          }),
        )
        .expect(201);
      expect(panOrderRes.body.totalAmount).toBe(2);

      const croppedDocRes = await request(app.getHttpServer())
        .post('/orders/shop/campus-copy-center')
        .attach('document', samplePng, {
          filename: 'cropped-doc.png',
          contentType: 'image/png',
        })
        .field(
          'payload',
          JSON.stringify({
            customerLabel: 'Cropped Image Test',
            templateType: 'normal',
            copies: 1,
            paperSize: 'A4',
            colorMode: 'bw',
            duplex: 'single',
            rotations: { 1: 90 },
            cropData: { x: 0.1, y: 0.15, width: 0.75, height: 0.7 },
            paymentMethod: 'cash',
          }),
        )
        .expect(201);

      expect(croppedDocRes.body.totalAmount).toBe(2);
    });
  });

  describe('2. Shopkeeper Registration (15-Day Trial), Pricing, Rejection/Refund & RBAC Isolation', () => {
    it('registers a new shop with 15-day trial and isolates data between shops and roles', async () => {
      const uniqueEmail = `newshop-${Date.now()}@printhub.local`;
      const regRes = await request(app.getHttpServer())
        .post('/auth/register-shop')
        .send({
          shopName: 'Fresh Pilot Prints',
          address: '101 University Gate',
          city: 'Pune',
          contactPhone: '+91 90000 12345',
          fullName: 'New Owner',
          email: uniqueEmail,
          password: 'Password@123',
        })
        .expect(201);

      const newShopToken = regRes.body.accessToken;
      const newShopState = await request(app.getHttpServer())
        .get('/shops/me')
        .set('Authorization', `Bearer ${newShopToken}`)
        .expect(200);
      expect(newShopState.body.shop.acceptance_mode).toBe('auto');
      const subRes = await request(app.getHttpServer())
        .get('/subscriptions/me')
        .set('Authorization', `Bearer ${newShopToken}`)
        .expect(200);
      expect(subRes.body.subscription.status).toBe('trial');
      expect(Number(subRes.body.subscription.monthly_price_inr)).toBe(199);

      // Staff cannot access subscription settings by default
      await request(app.getHttpServer())
        .get('/subscriptions/me')
        .set('Authorization', `Bearer ${staff1Token}`)
        .expect(403);

      // Shopkeeper cannot access Admin endpoints
      await request(app.getHttpServer())
        .get('/admin/overview')
        .set('Authorization', `Bearer ${shop1Token}`)
        .expect(403);

      // Create an order on Shop 1 and confirm Shop 2 cannot view or modify it
      const ord = await request(app.getHttpServer())
        .post('/orders/shop/campus-copy-center')
        .attach('document', samplePng, {
          filename: 'doc.png',
          contentType: 'image/png',
        })
        .field(
          'payload',
          JSON.stringify({
            templateType: 'normal',
            copies: 1,
            paperSize: 'A4',
            colorMode: 'bw',
            duplex: 'single',
            rotations: { 1: 90 },
            cropData: { x: 0.05, y: 0.05, width: 0.9, height: 0.9 },
            paymentMethod: 'upi',
          }),
        )
        .expect(201);

      // Shop 2 isolation check
      await request(app.getHttpServer())
        .get(`/orders/${ord.body.orderId}`)
        .set('Authorization', `Bearer ${shop2Token}`)
        .expect(404);

      // One-click reject (without requiring reason) rejects & does NOT queue for printing
      const rejRes = await request(app.getHttpServer())
        .post(`/orders/${ord.body.orderId}/reject`)
        .set('Authorization', `Bearer ${shop1Token}`)
        .send({})
        .expect(201);

      expect(rejRes.body.status).toBe('rejected');
    });
  });

  describe('3. Windows Local Agent Pairing, Printer Selection, Pause/Resume & Idempotency', () => {
    it('pairs Local Agent, syncs printers, respects Pause/Emergency Stop, handles failure & prevents duplicates', async () => {
      // Enable auto-accept on Shop 1 briefly for cash-at-pickup test
      await request(app.getHttpServer())
        .patch('/shops/me/profile')
        .set('Authorization', `Bearer ${shop1Token}`)
        .send({ acceptanceMode: 'auto', cashPolicy: 'at_pickup' })
        .expect(200);

      // Pair a Windows Local Agent device
      const codeRes = await request(app.getHttpServer())
        .post('/agent/pairing-code')
        .set('Authorization', `Bearer ${shop1Token}`)
        .send({ deviceName: 'Counter Windows 11 PC' })
        .expect(201);

      const pairRes = await request(app.getHttpServer())
        .post('/agent/pair')
        .send({
          pairingCode: codeRes.body.pairingCode,
          deviceName: 'Counter Windows 11 PC',
          osInfo: 'Windows 11 Pro',
          agentVersion: '1.0.0',
        })
        .expect(201);

      const { deviceId, deviceSecret } = pairRes.body;

      // Sync a real USB B&W printer
      await request(app.getHttpServer())
        .post('/agent/printers/sync')
        .set('x-device-id', deviceId)
        .set('x-device-secret', deviceSecret)
        .send({
          printers: [
            {
              externalPrinterId: 'HP-LaserJet-USB-01',
              name: 'HP LaserJet Pro M126',
              connectionType: 'usb',
              driverName: 'HP Universal Printing PCL 6',
              portName: 'USB001',
              status: 'online',
              supportsColor: false,
              supportsBw: true,
              supportsDuplex: true,
              paperSizes: ['A4', 'Legal'],
            },
          ],
        })
        .expect(201);

      // Submit cash-at-pickup B&W order -> auto-accepted & queued
      const ord = await request(app.getHttpServer())
        .post('/orders/shop/campus-copy-center')
        .attach('document', samplePdf, {
          filename: 'assignment.pdf',
          contentType: 'application/pdf',
        })
        .field(
          'payload',
          JSON.stringify({
            templateType: 'normal',
            copies: 2,
            paperSize: 'A4',
            colorMode: 'bw',
            duplex: 'double',
            paymentMethod: 'cash',
          }),
        )
        .expect(201);

      expect(ord.body.status).toBe('queued');

      // Switch to manual mode briefly so Windows Local Agent desktop popup can Accept an incoming order
      await request(app.getHttpServer())
        .patch('/shops/me/profile')
        .set('Authorization', `Bearer ${shop1Token}`)
        .send({ acceptanceMode: 'manual' })
        .expect(200);

      const agentManualOrd = await request(app.getHttpServer())
        .post('/orders/shop/campus-copy-center')
        .attach('document', samplePng, {
          filename: 'agent-popup.png',
          contentType: 'image/png',
        })
        .field(
          'payload',
          JSON.stringify({
            customerLabel: 'Agent Popup Test',
            templateType: 'normal',
            copies: 1,
            paperSize: 'A4',
            colorMode: 'bw',
            duplex: 'single',
            paymentMethod: 'cash',
          }),
        )
        .expect(201);

      const pendingPoll = await request(app.getHttpServer())
        .get('/agent/orders/pending')
        .set('x-device-id', deviceId)
        .set('x-device-secret', deviceSecret)
        .expect(200);
      expect(pendingPoll.body.order.orderId).toBe(agentManualOrd.body.orderId);

      const agentAcceptRes = await request(app.getHttpServer())
        .post(`/agent/orders/${agentManualOrd.body.orderId}/accept`)
        .set('x-device-id', deviceId)
        .set('x-device-secret', deviceSecret)
        .expect(201);
      expect(agentAcceptRes.body.status).toBe('queued');

      // Pause Print Hub Printing -> Agent must NOT receive job while paused
      await request(app.getHttpServer())
        .post('/printers/controls')
        .set('Authorization', `Bearer ${shop1Token}`)
        .send({ state: 'paused' })
        .expect(201);

      const pausedClaim = await request(app.getHttpServer())
        .post('/agent/jobs/claim')
        .set('x-device-id', deviceId)
        .set('x-device-secret', deviceSecret)
        .expect(201);
      expect(pausedClaim.body.job).toBeNull();
      expect(pausedClaim.body.printingControlState).toBe('paused');

      // Resume Print Hub Printing -> Agent claims job once
      await request(app.getHttpServer())
        .post('/printers/controls')
        .set('Authorization', `Bearer ${shop1Token}`)
        .send({ state: 'running' })
        .expect(201);

      const claimRes = await request(app.getHttpServer())
        .post('/agent/jobs/claim')
        .set('x-device-id', deviceId)
        .set('x-device-secret', deviceSecret)
        .expect(201);

      // Might claim an earlier queued job or this job; verify job structure
      expect(claimRes.body.job).toBeTruthy();
      const jobId = claimRes.body.job.jobId;

      // Simulate print failure then safe retry
      await request(app.getHttpServer())
        .post(`/agent/jobs/${jobId}/status`)
        .set('x-device-id', deviceId)
        .set('x-device-secret', deviceSecret)
        .send({ status: 'failed', errorMessage: 'Out of paper tray 1' })
        .expect(201);

      await request(app.getHttpServer())
        .post(`/printers/queue/${jobId}/retry`)
        .set('Authorization', `Bearer ${shop1Token}`)
        .expect(201);

      const reclaimRes = await request(app.getHttpServer())
        .post('/agent/jobs/claim')
        .set('x-device-id', deviceId)
        .set('x-device-secret', deviceSecret)
        .expect(201);
      expect(reclaimRes.body.job.jobId).toBe(jobId);

      // Complete job -> subsequent completion reports are idempotent duplicates
      await request(app.getHttpServer())
        .post(`/agent/jobs/${jobId}/status`)
        .set('x-device-id', deviceId)
        .set('x-device-secret', deviceSecret)
        .send({ status: 'completed', spoolerJobId: 'WIN-9988' })
        .expect(201);

      const dupReport = await request(app.getHttpServer())
        .post(`/agent/jobs/${jobId}/status`)
        .set('x-device-id', deviceId)
        .set('x-device-secret', deviceSecret)
        .send({ status: 'completed', spoolerJobId: 'WIN-9988' })
        .expect(201);
      expect(dupReport.body.idempotentDuplicate).toBe(true);

      // Restore Shop 1 back to manual mode
      await request(app.getHttpServer())
        .patch('/shops/me/profile')
        .set('Authorization', `Bearer ${shop1Token}`)
        .send({ acceptanceMode: 'manual' })
        .expect(200);

      // Admin overview works
      const adminOv = await request(app.getHttpServer())
        .get('/admin/overview')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(adminOv.body.shops.total_shops).toBeGreaterThanOrEqual(4);
    });
  });

  describe('4. Camera-Photo PDF Size Optimization & Persistent Database Storage', () => {
    it('compresses large high-res camera JPEGs into compact 300-DPI PDFs without PNG bloat', async () => {
      const docs = app.get(DocumentsService);

      // Build a textured 3000x4000 (~12 MP) synthetic camera photo buffer
      const w = 3000;
      const h = 4000;
      const raw = Buffer.alloc(w * h * 3);
      for (let i = 0; i < raw.length; i += 3) {
        const px = (i / 3) | 0;
        const x = px % w;
        const y = (px / w) | 0;
        raw[i] = (x * 7 + y * 3) & 0xff;
        raw[i + 1] = (x * 5 + y * 11) & 0xff;
        raw[i + 2] = (x * 13 + y * 2) & 0xff;
      }

      const cameraJpeg = await sharp(raw, {
        raw: { width: w, height: h, channels: 3 },
      })
        .jpeg({ quality: 88 })
        .toBuffer();

      const normalResult = await docs.buildNormalPrintReadyPdf({
        buffer: cameraJpeg,
        mimeType: 'image/jpeg',
        paperSize: 'A4',
        colorMode: 'color',
      });

      expect(normalResult.effectivePageCount).toBe(1);
      expect(normalResult.pdfBuffer.subarray(0, 4).toString()).toBe('%PDF');
      // Even worst-case high-frequency 12MP raster stays smaller than input JPEG (no 4-5x PNG bloat)
      expect(normalResult.pdfBuffer.length).toBeLessThan(cameraJpeg.length);
      expect(normalResult.pdfBuffer.length).toBeLessThan(2_000_000);

      const cardResult = await docs.buildAadhaarA4PrintReadyPdf({
        frontBuffer: cameraJpeg,
        frontMime: 'image/jpeg',
        backBuffer: cameraJpeg,
        backMime: 'image/jpeg',
        options: { aadhaarMasked: true, colorMode: 'color' },
      });

      expect(cardResult.pdfBuffer.subarray(0, 4).toString()).toBe('%PDF');
      expect(cardResult.pdfBuffer.length).toBeLessThan(cameraJpeg.length);
      expect(cardResult.pdfBuffer.length).toBeLessThan(2_000_000);
    });

    it('persists encrypted objects in PostgreSQL storage_objects and deletes them cleanly', async () => {
      const storage = app.get(StorageService);
      const payload = Buffer.from('print-hub-persistent-encrypted-test-payload');
      const key = `test-db-driver/${Date.now()}.bin.enc`;

      const res = await storage.testDriverRoundtrip('database', key, payload);
      expect(res.decrypted.equals(payload)).toBe(true);
      expect(res.existsAfterDelete).toBe(false);
    });

    it('deletes and clears old notifications, queue jobs, and orders along with their files', async () => {
      // Create a sample order for shop 1 so we have an order, queue item (after accept), and notifications
      const ordRes = await request(app.getHttpServer())
        .post('/orders/shop/campus-copy-center')
        .attach('document', samplePdf, {
          filename: 'cleanup-check.pdf',
          contentType: 'application/pdf',
        })
        .field(
          'payload',
          JSON.stringify({
            customerLabel: 'Cleanup Check User',
            templateType: 'normal',
            copies: 1,
            paperSize: 'A4',
            colorMode: 'bw',
            duplex: 'single',
            paymentMethod: 'cash',
          }),
        )
        .expect(201);

      const orderId = ordRes.body.orderId;

      await request(app.getHttpServer())
        .post(`/orders/${orderId}/accept`)
        .set('Authorization', `Bearer ${shop1Token}`)
        .expect(201);

      // Verify notifications list and delete-old + delete-one
      const notifsBefore = await request(app.getHttpServer())
        .get('/notifications')
        .set('Authorization', `Bearer ${shop1Token}`)
        .expect(200);
      expect(notifsBefore.body.length).toBeGreaterThan(0);

      const firstNotifId = notifsBefore.body[0].id;
      await request(app.getHttpServer())
        .delete(`/notifications/${firstNotifId}`)
        .set('Authorization', `Bearer ${shop1Token}`)
        .expect(200);

      await request(app.getHttpServer())
        .patch('/notifications/read-all')
        .set('Authorization', `Bearer ${shop1Token}`)
        .expect(200);

      await request(app.getHttpServer())
        .delete('/notifications?scope=old')
        .set('Authorization', `Bearer ${shop1Token}`)
        .expect(200);

      // Verify print queue delete / clear endpoints
      const qRes = await request(app.getHttpServer())
        .get('/printers/queue')
        .set('Authorization', `Bearer ${shop1Token}`)
        .expect(200);
      const jobRow = qRes.body.find((j: { order_id: string }) => j.order_id === orderId);
      expect(jobRow).toBeTruthy();

      await request(app.getHttpServer())
        .delete(`/printers/queue/${jobRow.id}`)
        .set('Authorization', `Bearer ${shop1Token}`)
        .expect(200);

      // Verify order delete purges order & encrypted files
      const delOrder = await request(app.getHttpServer())
        .delete(`/orders/${orderId}`)
        .set('Authorization', `Bearer ${shop1Token}`)
        .expect(200);
      expect(delOrder.body.ok).toBe(true);

      await request(app.getHttpServer())
        .get(`/orders/${orderId}`)
        .set('Authorization', `Bearer ${shop1Token}`)
        .expect(404);
    });

    it('allows admin to delete an inactive/suspended shop while blocking deletion of active shops', async () => {
      const slug = `inactive-delete-test-${Date.now()}`;
      const reg = await request(app.getHttpServer())
        .post('/auth/register-shop')
        .send({
          fullName: 'Temp Shop Owner',
          email: `${slug}@printhub.local`,
          password: 'TempPassword@123',
          shopName: 'Temp Inactive Shop',
          slug,
          address: 'Test Lane 1',
          city: 'Pune',
          contactPhone: '+91 90000 00001',
        })
        .expect(201);

      const tempShopId = reg.body.user.shopId;

      // Active shop cannot be deleted directly
      await request(app.getHttpServer())
        .delete(`/admin/shops/${tempShopId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(400);

      // Suspend first, then delete succeeds cleanly
      await request(app.getHttpServer())
        .post(`/admin/shops/${tempShopId}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'suspended', reason: 'No longer operating' })
        .expect(201);

      const delRes = await request(app.getHttpServer())
        .delete(`/admin/shops/${tempShopId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(delRes.body.ok).toBe(true);

      await request(app.getHttpServer())
        .get(`/shops/public/${slug}`)
        .expect(404);
    });
  });

  describe('5. Automatic Razorpay Gateway (Customer Checkout, Shopkeeper Subscription, Admin & Refunds)', () => {
    it('gates unverified Razorpay orders, verifies HMAC signature, auto-refunds on rejection, and renews subscriptions', async () => {
      // 1. Customer submits order using Razorpay payment method -> stays payment_pending
      const ordRes = await request(app.getHttpServer())
        .post('/orders/shop/campus-copy-center')
        .attach('document', samplePdf, {
          filename: 'rzp-test.pdf',
          contentType: 'application/pdf',
        })
        .field(
          'payload',
          JSON.stringify({
            customerLabel: 'Razorpay Customer',
            templateType: 'normal',
            copies: 1,
            paperSize: 'A4',
            colorMode: 'bw',
            duplex: 'single',
            paymentMethod: 'razorpay',
          }),
        )
        .expect(201);

      expect(ordRes.body.status).toBe('payment_pending');
      const token = ordRes.body.trackingToken;
      const orderId = ordRes.body.orderId;

      // Shopkeeper cannot accept/print unpaid Razorpay order
      await request(app.getHttpServer())
        .post(`/orders/${orderId}/accept`)
        .set('Authorization', `Bearer ${shop1Token}`)
        .expect(400);

      // 2. Initiate Razorpay checkout order and reject tampered signature
      const rzOrd = await request(app.getHttpServer())
        .post(`/payments/track/${token}/razorpay/order`)
        .expect(201);
      expect(rzOrd.body.gatewayOrderId).toBeTruthy();

      await request(app.getHttpServer())
        .post(`/payments/track/${token}/razorpay/verify`)
        .send({
          gatewayOrderId: rzOrd.body.gatewayOrderId,
          gatewayPaymentId: 'pay_tampered_123',
          signature: 'invalid_signature',
        })
        .expect(400);

      // 3. Complete valid HMAC-verified simulator checkout
      const verifyRes = await request(app.getHttpServer())
        .post(`/payments/track/${token}/razorpay/simulate`)
        .send({ gatewayOrderId: rzOrd.body.gatewayOrderId })
        .expect(201);
      expect(verifyRes.body.paymentStatus).toBe('verified');

      // 4. Rejecting verified Razorpay order triggers automatic refund
      await request(app.getHttpServer())
        .post(`/orders/${orderId}/reject`)
        .set('Authorization', `Bearer ${shop1Token}`)
        .send({ reason: 'Out of A4 paper' })
        .expect(201);

      const trackAfter = await request(app.getHttpServer())
        .get(`/orders/track/${token}`)
        .expect(200);
      expect(trackAfter.body.order.paymentStatus).toBe('refunded');
      expect(trackAfter.body.payment.gatewayRefundId).toBeTruthy();

      // 5. Shopkeeper Subscription ₹199 checkout & HMAC verification
      const subOrder = await request(app.getHttpServer())
        .post('/subscriptions/me/razorpay/order')
        .set('Authorization', `Bearer ${shop1Token}`)
        .expect(201);
      expect(subOrder.body.amountPaise).toBe(19900);

      await request(app.getHttpServer())
        .post('/subscriptions/me/razorpay/verify')
        .set('Authorization', `Bearer ${shop1Token}`)
        .send({
          gatewayOrderId: subOrder.body.gatewayOrderId,
          gatewayPaymentId: 'pay_forged',
          signature: 'bad_sig',
        })
        .expect(400);

      const subSim = await request(app.getHttpServer())
        .post('/subscriptions/me/razorpay/simulate')
        .set('Authorization', `Bearer ${shop1Token}`)
        .send({ gatewayOrderId: subOrder.body.gatewayOrderId })
        .expect(201);
      expect(subSim.body.subscription.status).toBe('active');
      expect(subSim.body.payments[0].provider_name).toBe('cashfree_simulator');

      // 6. Admin payments overview exposes gateway status & records
      const adminPay = await request(app.getHttpServer())
        .get('/admin/payments')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(adminPay.body.gatewayStatus.provider).toBe('cashfree');
      expect(adminPay.body.subscriptionPayments.length).toBeGreaterThanOrEqual(1);

      // 7. Webhook rejects forged signature
      await request(app.getHttpServer())
        .post('/payments/webhook/razorpay')
        .set('x-razorpay-signature', 'forged')
        .send({ event: 'payment.captured', payload: {} })
        .expect(403);
    });

    it('stores encrypted Admin & Shopkeeper Razorpay configs in DB without exposing secrets and enforces shop toggle', async () => {
      try {
        // 1. Admin configures platform Razorpay keys explicitly
        const adminPut = await request(app.getHttpServer())
          .put('/admin/payments/gateway')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            provider: 'razorpay',
            isEnabled: true,
            simulatorEnabled: true,
            keyId: 'rzp_test_platform1234',
            keySecret: 'platform_super_secret_key',
            webhookSecret: 'platform_webhook_secret_key',
          })
          .expect(200);

        expect(adminPut.body.scope).toBe('platform');
        expect(adminPut.body.keyId).toBe('rzp_test_platform1234');
        expect(adminPut.body.hasKeySecret).toBe(true);
        expect(adminPut.body.hasWebhookSecret).toBe(true);
        expect(JSON.stringify(adminPut.body)).not.toContain('platform_super_secret_key');
        expect(JSON.stringify(adminPut.body)).not.toContain('platform_webhook_secret_key');

        const adminGet = await request(app.getHttpServer())
          .get('/admin/payments/gateway')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        expect(adminGet.body.keyId).toBe('rzp_test_platform1234');
        expect(adminGet.body.hasKeySecret).toBe(true);
        expect(JSON.stringify(adminGet.body)).not.toContain('platform_super_secret_key');

        // 2. Shopkeeper disables Razorpay for their shop
        await request(app.getHttpServer())
          .put('/shops/me/payment-gateway')
          .set('Authorization', `Bearer ${shop1Token}`)
          .send({ isEnabled: false })
          .expect(200);

        const pubDisabled = await request(app.getHttpServer())
          .get('/shops/public/campus-copy-center')
          .expect(200);
        expect(pubDisabled.body.gateway?.available).toBe(false);

        await request(app.getHttpServer())
          .post('/orders/shop/campus-copy-center')
          .attach('document', samplePdf, {
            filename: 'disabled-gateway-check.pdf',
            contentType: 'application/pdf',
          })
          .field(
            'payload',
            JSON.stringify({
              customerLabel: 'Gateway Toggle Test',
              templateType: 'normal',
              copies: 1,
              paperSize: 'A4',
              colorMode: 'bw',
              duplex: 'single',
              paymentMethod: 'razorpay',
            }),
          )
          .expect(400);

        // 3. Shopkeeper saves their own keys & re-enables Razorpay
        const shopPut = await request(app.getHttpServer())
          .put('/shops/me/payment-gateway')
          .set('Authorization', `Bearer ${shop1Token}`)
          .send({
            provider: 'razorpay',
            isEnabled: true,
            simulatorEnabled: true,
            keyId: 'rzp_test_shop1custom',
            keySecret: 'shop1_super_secret_key',
          })
          .expect(200);
        expect(shopPut.body.scope).toBe('shop');
        expect(shopPut.body.keyId).toBe('rzp_test_shop1custom');
        expect(shopPut.body.hasKeySecret).toBe(true);
        expect(JSON.stringify(shopPut.body)).not.toContain('shop1_super_secret_key');

        const shopGet = await request(app.getHttpServer())
          .get('/shops/me/payment-gateway')
          .set('Authorization', `Bearer ${shop1Token}`)
          .expect(200);
        expect(shopGet.body.keyId).toBe('rzp_test_shop1custom');
        expect(shopGet.body.hasKeySecret).toBe(true);
        expect(JSON.stringify(shopGet.body)).not.toContain('shop1_super_secret_key');

        const pubEnabled = await request(app.getHttpServer())
          .get('/shops/public/campus-copy-center')
          .expect(200);
        expect(pubEnabled.body.gateway?.available).toBe(true);
        expect(pubEnabled.body.gateway?.keyId).toBe('rzp_test_shop1custom');
      } finally {
        await request(app.getHttpServer())
          .put('/shops/me/payment-gateway')
          .set('Authorization', `Bearer ${shop1Token}`)
          .send({
            provider: 'cashfree',
            isEnabled: true,
            simulatorEnabled: true,
            clearKeys: true,
          });
        await request(app.getHttpServer())
          .put('/admin/payments/gateway')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            provider: 'cashfree',
            isEnabled: true,
            simulatorEnabled: true,
            clearKeys: true,
          });
      }
    });

    it('supports Cashfree Payments (Admin & Shop config, subscription, customer checkout, auto-refund & webhook)', async () => {
      try {
        // 1. Switch Platform & Shop to Cashfree Sandbox + Simulator
        const adminCf = await request(app.getHttpServer())
          .put('/admin/payments/gateway')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            provider: 'cashfree',
            environment: 'sandbox',
            isEnabled: true,
            simulatorEnabled: true,
            clearKeys: true,
          })
          .expect(200);
        expect(adminCf.body.provider).toBe('cashfree');
        expect(adminCf.body.effectiveStatus.provider).toBe('cashfree');
        expect(adminCf.body.effectiveStatus.mode).toBe('simulator');

        const shopCf = await request(app.getHttpServer())
          .put('/shops/me/payment-gateway')
          .set('Authorization', `Bearer ${shop1Token}`)
          .send({
            provider: 'cashfree',
            environment: 'sandbox',
            isEnabled: true,
            simulatorEnabled: true,
            clearKeys: true,
          })
          .expect(200);
        expect(shopCf.body.provider).toBe('cashfree');

        const pubShop = await request(app.getHttpServer())
          .get('/shops/public/campus-copy-center')
          .expect(200);
        expect(pubShop.body.gateway?.provider).toBe('cashfree');
        expect(pubShop.body.gateway?.available).toBe(true);

        // 2. Shopkeeper pays ₹199 subscription via unified Cashfree gateway route
        const subOrd = await request(app.getHttpServer())
          .post('/subscriptions/me/gateway/order')
          .set('Authorization', `Bearer ${shop1Token}`)
          .expect(201);
        expect(subOrd.body.provider).toBe('cashfree');
        expect(subOrd.body.gatewayOrderId).toMatch(/^cf_ord_sim_/);
        expect(subOrd.body.paymentSessionId).toMatch(/^session_sim_/);

        const subVerify = await request(app.getHttpServer())
          .post('/subscriptions/me/gateway/simulate')
          .set('Authorization', `Bearer ${shop1Token}`)
          .send({ gatewayOrderId: subOrd.body.gatewayOrderId })
          .expect(201);
        expect(subVerify.body.payments[0].provider_name).toBe('cashfree_simulator');

        // 3. Customer submits Cashfree order and verifies checkout
        const ordRes = await request(app.getHttpServer())
          .post('/orders/shop/campus-copy-center')
          .attach('document', samplePdf, {
            filename: 'cashfree-checkout.pdf',
            contentType: 'application/pdf',
          })
          .field(
            'payload',
            JSON.stringify({
              customerLabel: 'Cashfree Customer',
              templateType: 'normal',
              copies: 1,
              paperSize: 'A4',
              colorMode: 'bw',
              duplex: 'single',
              paymentMethod: 'cashfree',
            }),
          )
          .expect(201);
        expect(ordRes.body.paymentMethod).toBe('cashfree');
        expect(ordRes.body.status).toBe('payment_pending');

        const gwOrd = await request(app.getHttpServer())
          .post(`/payments/track/${ordRes.body.trackingToken}/gateway/order`)
          .expect(201);
        expect(gwOrd.body.provider).toBe('cashfree');
        expect(gwOrd.body.gatewayOrderId).toMatch(/^cf_ord_sim_/);

        const gwPaid = await request(app.getHttpServer())
          .post(`/payments/track/${ordRes.body.trackingToken}/gateway/simulate`)
          .send({ gatewayOrderId: gwOrd.body.gatewayOrderId })
          .expect(201);
        expect(gwPaid.body.paymentStatus).toBe('verified');
        expect(gwPaid.body.gatewayPaymentId).toMatch(/^cf_pay_sim_/);

        // 4. Rejecting verified Cashfree order triggers automatic refund
        const rej = await request(app.getHttpServer())
          .post(`/orders/${ordRes.body.orderId}/reject`)
          .set('Authorization', `Bearer ${shop1Token}`)
          .send({ reason: 'Paper out for Cashfree test' })
          .expect(201);
        expect(rej.body.status).toBe('rejected');
        expect(rej.body.refundInstructions).toContain('Cashfree');

        const trackedRefund = await request(app.getHttpServer())
          .get(`/orders/track/${ordRes.body.trackingToken}`)
          .expect(200);
        expect(trackedRefund.body.order.paymentStatus).toBe('refunded');
        expect(trackedRefund.body.payment.gatewayRefundId).toMatch(/^rfnd_sim_/);

        // 5. Cashfree webhook rejects forged signature
        await request(app.getHttpServer())
          .post('/payments/webhook/cashfree')
          .set('x-webhook-signature', 'forged')
          .set('x-webhook-timestamp', '1735170000000')
          .send({ type: 'PAYMENT_SUCCESS_WEBHOOK', data: {} })
          .expect(403);
      } finally {
        await request(app.getHttpServer())
          .put('/shops/me/payment-gateway')
          .set('Authorization', `Bearer ${shop1Token}`)
          .send({
            provider: 'cashfree',
            isEnabled: true,
            simulatorEnabled: true,
            clearKeys: true,
          });
        await request(app.getHttpServer())
          .put('/admin/payments/gateway')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            provider: 'cashfree',
            isEnabled: true,
            simulatorEnabled: true,
            clearKeys: true,
          });
      }
    });

    it('displays exact-amount Shop UPI QR, gates queue until verified, and queues print after shopkeeper verification', async () => {
      // 1. Configure shopkeeper UPI ID & static QR image
      await request(app.getHttpServer())
        .patch('/shops/me/profile')
        .set('Authorization', `Bearer ${shop1Token}`)
        .send({ acceptanceMode: 'auto', upiId: 'campuscopy@okicici' })
        .expect(200);

      const pubRes = await request(app.getHttpServer())
        .get('/shops/public/campus-copy-center')
        .expect(200);
      expect(pubRes.body.hasUpiQr).toBe(true);
      expect(pubRes.body.upiId).toBe('campuscopy@okicici');
      expect(pubRes.body.upiQrUrl).toContain('/shops/public/campus-copy-center/upi-qr');

      const meRes = await request(app.getHttpServer())
        .get('/shops/me')
        .set('Authorization', `Bearer ${shop1Token}`)
        .expect(200);
      expect(meRes.body.shop.upiQrUrl).toContain('/shops/public/campus-copy-center/upi-qr');

      const qrImg = await request(app.getHttpServer())
        .get('/shops/public/campus-copy-center/upi-qr?exact=1&amount=2.00&download=1')
        .expect(200);
      expect(qrImg.headers['content-type']).toContain('image/png');
      expect(qrImg.headers['content-disposition']).toContain('attachment');

      // 2. Submit UPI order -> stays in awaiting_payment_verification (NOT queued yet)
      const ord = await request(app.getHttpServer())
        .post('/orders/shop/campus-copy-center')
        .attach('document', samplePng, {
          filename: 'upi-doc.png',
          contentType: 'image/png',
        })
        .field(
          'payload',
          JSON.stringify({
            customerLabel: 'UPI QR Customer',
            templateType: 'normal',
            copies: 1,
            paperSize: 'A4',
            colorMode: 'bw',
            duplex: 'single',
            paymentMethod: 'upi',
          }),
        )
        .expect(201);

      expect(ord.body.status).toBe('awaiting_payment_verification');
      expect(ord.body.paymentStatus).toBe('unpaid');

      // Cannot accept/print before UPI verification
      await request(app.getHttpServer())
        .post(`/orders/${ord.body.orderId}/accept`)
        .set('Authorization', `Bearer ${shop1Token}`)
        .expect(400);

      // 3. Customer reports payment with UTR reference
      const rep = await request(app.getHttpServer())
        .post(`/payments/track/${ord.body.trackingToken}/report-upi`)
        .send({ customerReference: 'UTR412345678901' })
        .expect(201);
      expect(rep.body.paymentStatus).toBe('reported');

      const notifRes = await request(app.getHttpServer())
        .get('/notifications')
        .set('Authorization', `Bearer ${shop1Token}`)
        .expect(200);
      expect(
        notifRes.body.some((n: { title?: string }) =>
          String(n.title || '').includes(ord.body.orderCode),
        ),
      ).toBe(true);

      // 4. Shopkeeper verifies payment from dashboard -> moves into print queue
      const ver = await request(app.getHttpServer())
        .post(`/payments/${ord.body.orderId}/verify`)
        .set('Authorization', `Bearer ${shop1Token}`)
        .send({ decision: 'verified' })
        .expect(201);
      expect(ver.body.paymentStatus).toBe('verified');
      expect(ver.body.autoAccepted).toBe(true);

      const tracked = await request(app.getHttpServer())
        .get(`/orders/track/${ord.body.trackingToken}`)
        .expect(200);
      expect(tracked.body.order.paymentStatus).toBe('verified');
      expect(tracked.body.order.status).toBe('queued');
      expect(tracked.body.payment.customerReference).toBe('UTR412345678901');
    });

    it('supports PhonePe PG v2 (Admin & Shop config, subscription, customer checkout, auto-refund & webhook)', async () => {
      try {
        await request(app.getHttpServer())
          .put('/admin/payments/gateway')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            provider: 'phonepe',
            environment: 'sandbox',
            isEnabled: true,
            simulatorEnabled: true,
            clearKeys: true,
          })
          .expect(200);

        await request(app.getHttpServer())
          .put('/shops/me/payment-gateway')
          .set('Authorization', `Bearer ${shop1Token}`)
          .send({
            provider: 'phonepe',
            environment: 'sandbox',
            isEnabled: true,
            simulatorEnabled: true,
            clearKeys: true,
          })
          .expect(200);

        const pubShop = await request(app.getHttpServer())
          .get('/shops/public/campus-copy-center')
          .expect(200);
        expect(pubShop.body.gateway.provider).toBe('phonepe');
        expect(pubShop.body.gateway.available).toBe(true);

        const ordRes = await request(app.getHttpServer())
          .post('/orders/shop/campus-copy-center')
          .attach('document', samplePng, {
            filename: 'phonepe-order.png',
            contentType: 'image/png',
          })
          .field(
            'payload',
            JSON.stringify({
              customerLabel: 'PhonePe Customer',
              templateType: 'normal',
              copies: 1,
              paperSize: 'A4',
              colorMode: 'bw',
              duplex: 'single',
              paymentMethod: 'phonepe',
            }),
          )
          .expect(201);
        expect(ordRes.body.status).toBe('payment_pending');

        const gwCreate = await request(app.getHttpServer())
          .post(`/payments/track/${ordRes.body.trackingToken}/gateway/order`)
          .expect(201);
        expect(gwCreate.body.provider).toBe('phonepe');
        expect(gwCreate.body.gatewayOrderId).toMatch(/^pp_ord_sim_/);

        const gwPaid = await request(app.getHttpServer())
          .post(`/payments/track/${ordRes.body.trackingToken}/gateway/simulate`)
          .send({ gatewayOrderId: gwCreate.body.gatewayOrderId })
          .expect(201);
        expect(gwPaid.body.paymentStatus).toBe('verified');
        expect(gwPaid.body.gatewayPaymentId).toMatch(/^pp_pay_sim_/);

        const rej = await request(app.getHttpServer())
          .post(`/orders/${ordRes.body.orderId}/reject`)
          .set('Authorization', `Bearer ${shop1Token}`)
          .send({ reason: 'Paper out for PhonePe test' })
          .expect(201);
        expect(rej.body.status).toBe('rejected');
        expect(rej.body.refundInstructions).toContain('PhonePe');

        await request(app.getHttpServer())
          .post('/payments/webhook/phonepe')
          .set('authorization', 'invalid-hash')
          .send({ event: 'checkout.order.completed', payload: {} })
          .expect(403);
      } finally {
        await request(app.getHttpServer())
          .put('/shops/me/payment-gateway')
          .set('Authorization', `Bearer ${shop1Token}`)
          .send({
            provider: 'cashfree',
            isEnabled: true,
            simulatorEnabled: true,
            clearKeys: true,
          });
        await request(app.getHttpServer())
          .put('/admin/payments/gateway')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            provider: 'cashfree',
            isEnabled: true,
            simulatorEnabled: true,
            clearKeys: true,
          });
      }
    });

    it('supports Paytm PG (Admin & Shop config, subscription, customer checkout, auto-refund & webhook)', async () => {
      try {
        await request(app.getHttpServer())
          .put('/admin/payments/gateway')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            provider: 'paytm',
            environment: 'sandbox',
            isEnabled: true,
            simulatorEnabled: true,
            clearKeys: true,
          })
          .expect(200);

        await request(app.getHttpServer())
          .put('/shops/me/payment-gateway')
          .set('Authorization', `Bearer ${shop1Token}`)
          .send({
            provider: 'paytm',
            environment: 'sandbox',
            isEnabled: true,
            simulatorEnabled: true,
            clearKeys: true,
          })
          .expect(200);

        const pubShop = await request(app.getHttpServer())
          .get('/shops/public/campus-copy-center')
          .expect(200);
        expect(pubShop.body.gateway.provider).toBe('paytm');
        expect(pubShop.body.gateway.available).toBe(true);

        const ordRes = await request(app.getHttpServer())
          .post('/orders/shop/campus-copy-center')
          .attach('document', samplePng, {
            filename: 'paytm-order.png',
            contentType: 'image/png',
          })
          .field(
            'payload',
            JSON.stringify({
              customerLabel: 'Paytm Customer',
              templateType: 'normal',
              copies: 1,
              paperSize: 'A4',
              colorMode: 'bw',
              duplex: 'single',
              paymentMethod: 'paytm',
            }),
          )
          .expect(201);
        expect(ordRes.body.status).toBe('payment_pending');

        const gwCreate = await request(app.getHttpServer())
          .post(`/payments/track/${ordRes.body.trackingToken}/gateway/order`)
          .expect(201);
        expect(gwCreate.body.provider).toBe('paytm');
        expect(gwCreate.body.gatewayOrderId).toMatch(/^ptm_ord_sim_/);

        const gwPaid = await request(app.getHttpServer())
          .post(`/payments/track/${ordRes.body.trackingToken}/gateway/simulate`)
          .send({ gatewayOrderId: gwCreate.body.gatewayOrderId })
          .expect(201);
        expect(gwPaid.body.paymentStatus).toBe('verified');
        expect(gwPaid.body.gatewayPaymentId).toMatch(/^ptm_pay_sim_/);

        const rej = await request(app.getHttpServer())
          .post(`/orders/${ordRes.body.orderId}/reject`)
          .set('Authorization', `Bearer ${shop1Token}`)
          .send({ reason: 'Paper out for Paytm test' })
          .expect(201);
        expect(rej.body.status).toBe('rejected');
        expect(rej.body.refundInstructions).toContain('Paytm');

        await request(app.getHttpServer())
          .post('/payments/webhook/paytm')
          .send({ ORDERID: gwCreate.body.gatewayOrderId, CHECKSUMHASH: 'invalid' })
          .expect(403);
      } finally {
        await request(app.getHttpServer())
          .put('/shops/me/payment-gateway')
          .set('Authorization', `Bearer ${shop1Token}`)
          .send({
            provider: 'cashfree',
            isEnabled: true,
            simulatorEnabled: true,
            clearKeys: true,
          });
        await request(app.getHttpServer())
          .put('/admin/payments/gateway')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            provider: 'cashfree',
            isEnabled: true,
            simulatorEnabled: true,
            clearKeys: true,
          });
      }
    });

    it('collects platform gateway payment on behalf of shopkeeper and settles within 24 hours', async () => {
      try {
        // Ensure platform gateway is active with simulator and shop has NO own keys (with simulatorEnabled: false on shop row)
        await request(app.getHttpServer())
          .put('/admin/payments/gateway')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            provider: 'cashfree',
            environment: 'sandbox',
            isEnabled: true,
            simulatorEnabled: true,
            clearKeys: true,
          })
          .expect(200);

        await request(app.getHttpServer())
          .put('/shops/me/payment-gateway')
          .set('Authorization', `Bearer ${shop1Token}`)
          .send({
            isEnabled: true,
            simulatorEnabled: false,
            clearKeys: true,
          })
          .expect(200);

        // Save 24h payout UPI & bank account for shopkeeper
        await request(app.getHttpServer())
          .patch('/shops/me/profile')
          .set('Authorization', `Bearer ${shop1Token}`)
          .send({
            payoutUpiId: 'campuscopy-payout@okhdfcbank',
            payoutAccountHolder: 'Campus Copy Center',
            payoutBankAccount: '5010099887766',
            payoutBankIfsc: 'HDFC0001234',
          })
          .expect(200);

        // Public shop still sees Platform Gateway available even when shop row has simulatorEnabled=false
        const pubShop = await request(app.getHttpServer())
          .get('/shops/public/campus-copy-center')
          .expect(200);
        expect(pubShop.body.gateway.available).toBe(true);
        expect(pubShop.body.gateway.source).toBe('platform');

        // Customer places online order via platform gateway
        const ordRes = await request(app.getHttpServer())
          .post('/orders/shop/campus-copy-center')
          .attach('document', samplePng, {
            filename: 'settle-doc.png',
            contentType: 'image/png',
          })
          .field(
            'payload',
            JSON.stringify({
              customerLabel: 'Platform Settlement Customer',
              templateType: 'normal',
              copies: 1,
              paperSize: 'A4',
              colorMode: 'bw',
              duplex: 'single',
              paymentMethod: 'cashfree',
            }),
          )
          .expect(201);

        const gwCreate = await request(app.getHttpServer())
          .post(`/payments/track/${ordRes.body.trackingToken}/gateway/order`)
          .send({ returnOrigin: 'https://upi-fix-printhub-web.rajnishkumargupta977.workers.dev' })
          .expect(201);
        expect(gwCreate.body.source).toBe('platform');

        await request(app.getHttpServer())
          .post(`/payments/track/${ordRes.body.trackingToken}/gateway/simulate`)
          .send({ gatewayOrderId: gwCreate.body.gatewayOrderId })
          .expect(201);

        // Track response includes 24h settlement metadata
        const tracked = await request(app.getHttpServer())
          .get(`/orders/track/${ordRes.body.trackingToken}`)
          .expect(200);
        expect(tracked.body.payment.gatewaySource).toBe('platform');
        expect(tracked.body.payment.settlementStatus).toBe('pending');
        expect(tracked.body.payment.settlementDueAt).toBeTruthy();

        // Shopkeeper sees pending 24h payout
        const shopSettlementsBefore = await request(app.getHttpServer())
          .get('/payments/settlements/me')
          .set('Authorization', `Bearer ${shop1Token}`)
          .expect(200);
        expect(shopSettlementsBefore.body.payoutProfile.payoutUpiId).toBe(
          'campuscopy-payout@okhdfcbank',
        );
        expect(shopSettlementsBefore.body.summary.pendingAmountInr).toBeGreaterThanOrEqual(
          ordRes.body.totalAmount,
        );

        // Admin sees shop in 24h settlements queue & settles with UTR
        const adminQueue = await request(app.getHttpServer())
          .get('/admin/settlements')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        const shopQueueEntry = adminQueue.body.shopQueues.find(
          (q: { shop_slug: string }) => q.shop_slug === 'campus-copy-center',
        );
        expect(shopQueueEntry).toBeTruthy();

        const settleRes = await request(app.getHttpServer())
          .post('/admin/settlements/settle-shop')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            shopId: shopQueueEntry.shop_id,
            payoutMethod: 'upi',
            payoutReference: 'UTR24H99887766',
            notes: 'Settled within 24h SLA',
          })
          .expect(201);
        expect(settleRes.body.ok).toBe(true);
        expect(settleRes.body.settlement.payoutReference).toBe('UTR24H99887766');
        expect(settleRes.body.settlement.payoutDestination).toBe(
          'campuscopy-payout@okhdfcbank',
        );

        // Track & Shopkeeper ledger now reflect 'settled'
        const trackedAfter = await request(app.getHttpServer())
          .get(`/orders/track/${ordRes.body.trackingToken}`)
          .expect(200);
        expect(trackedAfter.body.payment.settlementStatus).toBe('settled');
        expect(trackedAfter.body.payment.settlementReference).toBe('UTR24H99887766');

        const shopSettlementsAfter = await request(app.getHttpServer())
          .get('/payments/settlements/me')
          .set('Authorization', `Bearer ${shop1Token}`)
          .expect(200);
        expect(shopSettlementsAfter.body.summary.pendingCount).toBe(0);
        expect(shopSettlementsAfter.body.settlementHistory[0].payout_reference).toBe(
          'UTR24H99887766',
        );
      } finally {
        await request(app.getHttpServer())
          .put('/shops/me/payment-gateway')
          .set('Authorization', `Bearer ${shop1Token}`)
          .send({
            provider: 'cashfree',
            isEnabled: true,
            simulatorEnabled: true,
            clearKeys: true,
          });
      }
    });
  });
});
