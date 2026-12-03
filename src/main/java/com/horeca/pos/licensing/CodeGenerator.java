package com.horeca.pos.licensing;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.HexFormat;

/** Activation codes: 16 random characters shown as XXXX-XXXX-XXXX-XXXX (80 bits). */
public final class CodeGenerator {
    // No 0/O, 1/I/L: codes are read aloud and typed by hand.
    private static final char[] ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ".toCharArray();
    private static final SecureRandom RANDOM = new SecureRandom();

    private CodeGenerator() {}

    public static String newCode() {
        StringBuilder sb = new StringBuilder(19);
        for (int i = 0; i < 16; i++) {
            if (i > 0 && i % 4 == 0) sb.append('-');
            sb.append(ALPHABET[RANDOM.nextInt(ALPHABET.length)]);
        }
        return sb.toString();
    }

    /** Hash of the code as typed: case, spaces and dashes don't matter. */
    public static String hash(String code) {
        String normalised = code.toUpperCase().replaceAll("[^A-Z0-9]", "");
        try {
            byte[] d = MessageDigest.getInstance("SHA-256").digest(normalised.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(d);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
