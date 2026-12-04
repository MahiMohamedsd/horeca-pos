package com.horeca.pos.ordering;

/** Where an order comes from. Only PLATFORM orders can carry a partner commission (FR-EXT-02). */
public enum Channel {
    /** At a table. */
    DINE_IN,
    /** Walk-in customer taking the order away. */
    TAKEAWAY,
    /** Phone order. */
    PHONE,
    /** WhatsApp, Instagram and other social networks. */
    SOCIAL,
    /** Delivery platform (Yassir, Qooxy...): the partner code is applied at the till. */
    PLATFORM
}
