import { Injectable } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { randomToken } from '../common/tokens.js';

/**
 * Online payment provider behind one adapter (ADR-08). The rest of the code only knows this
 * interface, so plugging in the real provider (DEC-05: SATIM/CIB-Edahabia, Chargily…) changes one file.
 * The signed webhook is the ONLY proof that a customer paid.
 */
export interface Checkout { providerRef: string; url: string }
export interface WebhookResult { eventId: string; providerRef: string; outcome: 'SUCCEEDED' | 'FAILED'; amount: string; reason?: string }

export interface PaymentProvider {
  readonly name: string;
  createCheckout(input: { paymentId: string; amount: string; description: string; returnUrl: string }): Promise<Checkout>;
  /** Checks the signature and reads the event. Returns null if the signature is wrong. */
  verifyWebhook(rawBody: string, signature: string | undefined): WebhookResult | null;
}

export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');

/**
 * Simulator used until the provider is chosen. It behaves like a real one: a checkout page URL,
 * then a webhook signed with HMAC-SHA256 (secret PAYMENT_WEBHOOK_SECRET) sent to /webhooks/payment/simulator.
 */
@Injectable()
export class SimulatorProvider implements PaymentProvider {
  readonly name = 'simulator';
  private secret = process.env.PAYMENT_WEBHOOK_SECRET ?? 'dev-webhook-secret-change-me';

  async createCheckout(input: { paymentId: string; amount: string; returnUrl: string }): Promise<Checkout> {
    const providerRef = `sim_${randomToken(12)}`;
    const base = process.env.PUBLIC_URL ?? 'http://localhost:3000';
    return { providerRef, url: `${base}/api/v1/simulator/checkout/${providerRef}?amount=${input.amount}&return=${encodeURIComponent(input.returnUrl)}` };
  }

  sign(rawBody: string) {
    return createHmac('sha256', this.secret).update(rawBody).digest('hex');
  }

  verifyWebhook(rawBody: string, signature: string | undefined): WebhookResult | null {
    if (!signature) return null;
    const expected = Buffer.from(this.sign(rawBody));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    const body = JSON.parse(rawBody) as WebhookResult;
    if (!body.eventId || !body.providerRef || !['SUCCEEDED', 'FAILED'].includes(body.outcome)) return null;
    return body;
  }
}
