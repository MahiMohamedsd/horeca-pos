package com.horeca.pos.common;

import java.util.Map;

/**
 * A business refusal with its {@link ErrorCode}. Thrown from services; turned into a JSON
 * response by {@link ApiErrorHandler}. Throwing it inside a transaction rolls the transaction back.
 */
public class ApiException extends RuntimeException {

    /** Machine-readable reason, sent to the client. */
    public final ErrorCode code;

    /** Optional structured detail for the client (for example the missing ingredients). */
    public final Map<String, Object> details;

    public ApiException(ErrorCode code, String message) {
        this(code, message, Map.of());
    }

    public ApiException(ErrorCode code, String message, Map<String, Object> details) {
        super(message);
        this.code = code;
        this.details = details;
    }

    /** The standard answer for a missing object or an object of another restaurant. */
    public static ApiException notFound() {
        return new ApiException(ErrorCode.NOT_FOUND, "Not found");
    }

    /** Shorthand for a {@link ErrorCode#VALIDATION_FAILED} refusal. */
    public static ApiException invalid(String message) {
        return new ApiException(ErrorCode.VALIDATION_FAILED, message);
    }

    /** Shorthand for a {@link ErrorCode#CONFLICT} refusal. */
    public static ApiException conflict(String message) {
        return new ApiException(ErrorCode.CONFLICT, message);
    }
}
