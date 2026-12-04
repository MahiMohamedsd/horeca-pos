package com.horeca.pos.web;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/**
 * Serves the screens (the React app built from {@code web/} into {@code static/}).
 *
 * <p>The app uses real paths ({@code /pos}, {@code /admin/menu}, {@code /t/{qrToken}}...), so a
 * reload or a scanned QR code reaches the server with that path. Each screen path is forwarded
 * to {@code index.html}, which then shows the right screen. API paths and static files are
 * never matched here.
 */
@Controller
public class ScreensController {

    @GetMapping({"/login", "/server", "/server/**", "/pos", "/pos/**", "/admin", "/admin/**", "/platform", "/platform/**",
        "/t/**"})
    public String screen() {
        return "forward:/index.html";
    }
}
