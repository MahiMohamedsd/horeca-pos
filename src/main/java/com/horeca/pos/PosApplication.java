package com.horeca.pos;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;
import org.springframework.data.jpa.repository.config.EnableJpaRepositories;
import org.springframework.scheduling.annotation.EnableScheduling;

/**
 * HORECA POS backend: multi-restaurant point of sale for cafés and restaurants
 * (Evolvit IT CDC v1.3, SRS v1.2).
 *
 * <p>One package per business module; inside each, entities and repositories hold the data,
 * services hold the rules and transactions, and controllers only map HTTP to services.
 * Every protected operation starts with {@link com.horeca.pos.identity.AccessGuard}.
 */
@SpringBootApplication
@ConfigurationPropertiesScan
@EnableScheduling
// Some modules group their small repositories as nested interfaces in one file.
@EnableJpaRepositories(considerNestedRepositories = true)
public class PosApplication {

    public static void main(String[] args) {
        SpringApplication.run(PosApplication.class, args);
    }
}
