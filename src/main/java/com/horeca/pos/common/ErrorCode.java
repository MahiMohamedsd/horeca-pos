package com.horeca.pos.common;

import org.springframework.http.HttpStatus;

/** Functional error codes from SRS section F. The HTTP status never reveals another restaurant's data. */
public enum ErrorCode {
    UNAUTHENTICATED(HttpStatus.UNAUTHORIZED),
    ACCESS_DENIED(HttpStatus.FORBIDDEN),
    /** Object belongs to another restaurant: answered exactly like a missing object. */
    NOT_FOUND(HttpStatus.NOT_FOUND),
    LICENSE_INVALID(HttpStatus.FORBIDDEN),
    FEATURE_UNAVAILABLE(HttpStatus.FORBIDDEN),
    VALIDATION_FAILED(HttpStatus.BAD_REQUEST),
    CONFLICT(HttpStatus.CONFLICT),
    TOO_MANY_ATTEMPTS(HttpStatus.TOO_MANY_REQUESTS);

    public final HttpStatus status;

    ErrorCode(HttpStatus status) {
        this.status = status;
    }
}
