/**
 * Online payment providers (PAY-03, PAY-04; DEC-05 default: an adapter plus a simulator).
 *
 * <p>The provider is not chosen yet (CDC point of vigilance, section 10). Everything provider
 * specific sits behind {@link com.horeca.pos.payment.online.OnlinePaymentProvider}: starting a
 * checkout, and verifying the provider's callback. The POS never sees or stores card data; it
 * only keeps the provider's reference of each transaction.
 *
 * <p>{@link com.horeca.pos.payment.online.SimulatorProvider} plays the provider during
 * development and demonstrations: a page with "pay" and "decline" buttons that sends a signed
 * callback exactly like a real provider would.
 */
package com.horeca.pos.payment.online;
