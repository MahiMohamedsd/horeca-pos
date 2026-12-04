package com.horeca.pos.platform;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

/** A tenant. Everything a restaurant owns points back here. */
@Entity
@Table(name = "restaurant")
public class Restaurant {
    public enum Status { PENDING_ACTIVATION, ACTIVE, SUSPENDED }

    @Id
    private UUID id;
    private String name;
    private String address;
    private String phone;
    @Enumerated(EnumType.STRING)
    private Status status;
    private Instant createdAt;
    private String logoUrl;
    private String primaryColor;
    private String defaultLanguage = "fr";
    private String currency = "DZD";
    private String paymentMethods = "CASH";
    private String receiptFooter;

    protected Restaurant() {}

    public Restaurant(String name, String address, String phone) {
        this.id = UUID.randomUUID();
        this.name = name;
        this.address = address;
        this.phone = phone;
        this.status = Status.PENDING_ACTIVATION;
        this.createdAt = Instant.now();
    }

    public UUID getId() { return id; }
    public String getName() { return name; }
    public String getAddress() { return address; }
    public String getPhone() { return phone; }
    public Status getStatus() { return status; }
    public Instant getCreatedAt() { return createdAt; }
    public void setStatus(Status status) { this.status = status; }
    public String getLogoUrl() { return logoUrl; }
    public String getPrimaryColor() { return primaryColor; }
    public String getDefaultLanguage() { return defaultLanguage; }
    public String getCurrency() { return currency; }
    public String getPaymentMethods() { return paymentMethods; }
    public String getReceiptFooter() { return receiptFooter; }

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
