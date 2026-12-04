/**
 * Notifications (NOT-01, NOT-02).
 *
 * <p>Other modules never call this package: they publish events (payment confirmed, printer
 * incident, stock shortage...) and {@link com.horeca.pos.notification.NotificationListener}
 * turns them into stored notifications. Each notification is saved in its own transaction, then
 * pushed live on the staff event stream as a {@code notification} notice. The history stays
 * available to the manager from any device, including a smartphone away from the restaurant.
 */
package com.horeca.pos.notification;
