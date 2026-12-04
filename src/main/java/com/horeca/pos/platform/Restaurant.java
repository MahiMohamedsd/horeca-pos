package com.horeca.pos.platform;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/** A restaurant, i.e. a tenant, with its profile and regional settings (FR-ADM-01, FR-ADM-02). */
@Entity
@Table(name = "restaurant")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class Restaurant {

    /** Lifecycle of a restaurant on the platform. */
    public enum Status {
        /** Created by Evolvit IT; waiting for the manager to enter the activation code. */
        PENDING_ACTIVATION,
        ACTIVE,
        /** Suspended by Evolvit IT: staff can sign in but every operation is refused. Data is kept. */
        SUSPENDED
    }

    @Id
    private UUID id;

    private String name;
    private String address;
    private String phone;

    @Setter
    @Enumerated(EnumType.STRING)
    private Status status;

    private Instant createdAt;

    /** Logo shown on the apps and receipts. */
    private String logoUrl;

    /** Brand colour, {@code #RRGGBB}. */
    private String primaryColor;

    /** {@code fr}, {@code en} or {@code ar} (right to left). */
    private String defaultLanguage;

    /** Always DZD in V1. */
    private String currency;

    /** Comma-separated subset of CASH, CARD, QR. */
    private String paymentMethods;

    private String receiptFooter;

    public Restaurant(String name, String address, String phone) {
        this.id = UUID.randomUUID();
        this.name = name;
        this.address = address;
        this.phone = phone;
        this.status = Status.PENDING_ACTIVATION;
        this.createdAt = Instant.now();
        this.defaultLanguage = "fr";
        this.currency = "DZD";
        this.paymentMethods = "CASH";
    }

    /** Replaces the editable profile in one step (the settings screen saves it whole). */
    public void updateProfile(String name, String address, String phone, String logoUrl, String primaryColor,
                              String defaultLanguage, String paymentMethods, String receiptFooter) {
        this.name = name;
        this.address = address;
        this.phone = phone;
        this.logoUrl = logoUrl;
        this.primaryColor = primaryColor;
        this.defaultLanguage = defaultLanguage;
        this.paymentMethods = paymentMethods;
        this.receiptFooter = receiptFooter;
    }
}
