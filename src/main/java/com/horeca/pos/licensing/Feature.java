package com.horeca.pos.licensing;

import jakarta.persistence.*;

@Entity
@Table(name = "feature")
public class Feature {
    @Id
    private String code;
    private String name;
    private String description;

    protected Feature() {}

    public Feature(String code, String name, String description) {
        this.code = code;
        this.name = name;
        this.description = description;
    }

    public String getCode() { return code; }
    public String getName() { return name; }
    public String getDescription() { return description; }
}
