import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import sharp from 'sharp';
import { calculateOrderPricing, ShopPricingConfig } from '@printhub/shared';
import { AppModule } from '../src/app.module';

describe('Pricing Engine, Printer Capability Matching, Auto-Accept Gate & Admin Suspension', () => {
  let app: INestApplication;
  let shop2Token: string;
  let adminToken: string;
  let samplePng: Buffer;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();

    samplePng = await sharp({
      create: {
        width: 300,
        height: 200,
        channels: 3,
        background: { r: 255, g: 255, b: 255 },
      },
    })
      .png()
      .toBuffer();

    const l2 = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'owner2@printhub.local', password: 'Shop@12345' })
      .expect(201);
    shop2Token = l2.body.accessToken;

    const la = await request(app.getHttpServer())
      .post('/auth/admin/login')
      .send({ email: 'admin@printhub.local', password: 'Admin@12345' })
      .expect(201);
    adminToken = la.body.accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  it('computes shop-specific pricing with duplex, bulk, and template rules and zero platform fee', () => {
    const config: ShopPricingConfig = {
      currency: 'INR',
      rate_a4_bw: 2,
      rate_a4_color: 10,
      double_sided_discount_per_page: 0.5,
      double_sided_multiplier: 1,
      other_paper_rates: {
        A3: { bw: 5, color: 20 },
      },
      template_rates: {
        normal: 0,
        aadhaar: 20,
        pan: 20,
        id_card: 25,
        passport_photo: 40,
      },
      bulk_rules: [{ minPages: 50, discountPercent: 10 }],
      additional_copy_discount_percent: 10,
      minimum_order_amount: 10,
    };

    // 10 pages, 6 copies => 60 impressions (triggers 10% bulk discount)
    // base: 60 * 2 = 120
    // duplex discount: floor(10/2)*6 * 0.5 = 30 * 0.5 = 15
    // additional copy discount (5 extra copies * 10 = 50 pgs * 2 = 100 * 10% = 10)
    // before bulk: 120 - 15 - 10 = 95
    // 10% bulk discount: 9.5 => 85.5
    const res = calculateOrderPricing(config, [
      {
        templateType: 'normal',
        pageCount: 10,
        copies: 6,
        paperSize: 'A4',
        colorMode: 'bw',
        duplex: 'double',
      },
    ]);

    expect(res.platformFee).toBe(0);
    expect(res.lines[0].duplexDiscount).toBe(15);
    expect(res.lines[0].additionalCopyDiscount).toBe(10);
    expect(res.bulkDiscountTotal).toBe(9.5);
    expect(res.totalAmount).toBe(85.5);

    // Double-sided per-page rate & PAN matching normal B&W/Colour rates
    const noDiscountConfig: ShopPricingConfig = {
      currency: 'INR',
      rate_a4_bw: 2,
      rate_a4_color: 10,
      double_sided_rates: { bw: 1.5, color: 8 },
      double_sided_discount_per_page: 0,
      double_sided_multiplier: 1,
      other_paper_rates: { A3: { bw: 5, color: 20 } },
      template_rates: { normal: 0, aadhaar: 20, pan: 0, id_card: 20, passport_photo: 40 },
      bulk_rules: [],
      additional_copy_discount_percent: 0,
      minimum_order_amount: 0,
    };

    const doubleBw = calculateOrderPricing(noDiscountConfig, [
      { templateType: 'normal', pageCount: 4, copies: 1, paperSize: 'A4', colorMode: 'bw', duplex: 'double' },
    ]);
    expect(doubleBw.totalAmount).toBe(6);

    const panBw = calculateOrderPricing(noDiscountConfig, [
      { templateType: 'pan', pageCount: 1, copies: 1, paperSize: 'A4', colorMode: 'bw', duplex: 'single' },
    ]);
    expect(panBw.totalAmount).toBe(2);

    const panColor = calculateOrderPricing(noDiscountConfig, [
      { templateType: 'pan', pageCount: 1, copies: 1, paperSize: 'A4', colorMode: 'color', duplex: 'single' },
    ]);
    expect(panColor.totalAmount).toBe(10);
  });

  it('auto-accept queues orders immediately without payment verification, and holds jobs when no printer matches', async () => {
    // Update shop 2 pricing and enable auto-accept
    await request(app.getHttpServer())
      .put('/shops/me/pricing')
      .set('Authorization', `Bearer ${shop2Token}`)
      .send({ rate_a4_bw: 3 })
      .expect(200);

    await request(app.getHttpServer())
      .patch('/shops/me/profile')
      .set('Authorization', `Bearer ${shop2Token}`)
      .send({ acceptanceMode: 'auto' })
      .expect(200);

    const publicShop = await request(app.getHttpServer())
      .get('/shops/public/sharma-xerox-hub')
      .expect(200);
    expect(publicShop.body.pricing.rate_a4_bw).toBe(3);

    // Legal color order (no printer in Shop 2 supports Legal+color simultaneously -> printer_id null)
    const ord = await request(app.getHttpServer())
      .post('/orders/shop/sharma-xerox-hub')
      .attach('document', samplePng, { filename: 'legal.png', contentType: 'image/png' })
      .field(
        'payload',
        JSON.stringify({
          templateType: 'normal',
          copies: 1,
          paperSize: 'Legal',
          colorMode: 'color',
          duplex: 'single',
          paymentMethod: 'cash',
        }),
      )
      .expect(201);

    // Auto-accept cash order queues immediately without payment verification gate
    expect(ord.body.status).toBe('queued');

    // Queue job should exist with printer_id = null because no online printer supports Legal + color
    const qRes = await request(app.getHttpServer())
      .get('/printers/queue')
      .set('Authorization', `Bearer ${shop2Token}`)
      .expect(200);
    const job = qRes.body.find((j: { order_id: string }) => j.order_id === ord.body.orderId);
    expect(job).toBeTruthy();
    expect(job.printer_id).toBeNull();

    // Customer submits complaint, Admin resolves it
    const compRes = await request(app.getHttpServer())
      .post(`/orders/track/${ord.body.trackingToken}/complaint`)
      .send({
        category: 'delay',
        description: 'Waiting at shop counter for print',
      })
      .expect(201);

    await request(app.getHttpServer())
      .patch(`/admin/complaints/${compRes.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'resolved', adminNotes: 'Shopkeeper assisted customer' })
      .expect(200);

    // Shopkeeper renews ₹199 subscription
    const subRenew = await request(app.getHttpServer())
      .post('/subscriptions/me/renew')
      .set('Authorization', `Bearer ${shop2Token}`)
      .send({ paymentReference: 'SUBTEST199' })
      .expect(201);
    expect(subRenew.body.subscription.status).toBe('active');
    expect(subRenew.body.payments.length).toBeGreaterThanOrEqual(1);

    // Admin suspends Shop 2 -> new customer QR requests are blocked; then re-activates
    await request(app.getHttpServer())
      .post(`/admin/shops/${publicShop.body.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'suspended', reason: 'Test suspension' })
      .expect(201);

    await request(app.getHttpServer())
      .get('/shops/public/sharma-xerox-hub')
      .expect(403);

    await request(app.getHttpServer())
      .post(`/admin/shops/${publicShop.body.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'active' })
      .expect(201);

    await request(app.getHttpServer())
      .get('/shops/public/sharma-xerox-hub')
      .expect(200);
  });
});
