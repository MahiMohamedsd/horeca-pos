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
}
