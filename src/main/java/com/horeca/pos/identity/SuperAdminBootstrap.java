package com.horeca.pos.identity;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

/**
 * First start of a new installation: creates the {@code superadmin} account when no Super
 * Admin exists yet and {@code POS_BOOTSTRAP_ADMIN_PASSWORD} is set. Does nothing otherwise,
 * so the variable can be removed after the first start.
 */
@Component
public class SuperAdminBootstrap implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(SuperAdminBootstrap.class);

    private final AppUserRepository users;
    private final PasswordEncoder encoder;
    private final PosProperties props;

    public SuperAdminBootstrap(AppUserRepository users, PasswordEncoder encoder, PosProperties props) {
        this.users = users;
        this.encoder = encoder;
        this.props = props;
    }

    @Override
    public void run(ApplicationArguments args) {
        String password = props.bootstrap() == null ? null : props.bootstrap().superAdminPassword();
        if (password == null || password.isBlank() || users.existsByRole(Role.SUPER_ADMIN)) {
            return;
        }
        users.save(new AppUser(null, "superadmin", "Super Admin", encoder.encode(password), Role.SUPER_ADMIN));
        log.info("Created the first Super Admin account 'superadmin'");
    }
}
