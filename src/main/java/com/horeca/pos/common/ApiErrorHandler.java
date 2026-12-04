package com.horeca.pos.common;

import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

/**
 * Turns refusals into one JSON shape for every endpoint:
 * {@code {"code": "...", "message": "...", "fields": {...}, "details": {...}}}.
 */
@RestControllerAdvice
public class ApiErrorHandler {

    /**
     * Error body.
     *
     * @param code    value of {@link ErrorCode}
     * @param message human-readable explanation (English; the apps translate by code)
     * @param fields  per-field validation messages, empty when not a validation error
     * @param details structured detail attached by the service, for example missing stock
     */
    public record ApiError(String code, String message, Map<String, String> fields, Map<String, Object> details) {}

    @ExceptionHandler(ApiException.class)
    ResponseEntity<ApiError> business(ApiException e) {
        return ResponseEntity.status(e.code.status)
            .body(new ApiError(e.code.name(), e.getMessage(), Map.of(), e.details));
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    ResponseEntity<ApiError> invalidFields(MethodArgumentNotValidException e) {
        Map<String, String> fields = new LinkedHashMap<>();
        e.getBindingResult().getFieldErrors().forEach(f -> fields.putIfAbsent(f.getField(), f.getDefaultMessage()));
        return badRequest("Invalid request", fields);
    }

    /** Unreadable JSON, unknown enum value or wrong type in the body. */
    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<ApiError> unreadable(HttpMessageNotReadableException e) {
        return badRequest("Malformed request body", Map.of());
    }

    /** A path or query parameter of the wrong type, such as a malformed UUID. */
    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    ResponseEntity<ApiError> badParameter(MethodArgumentTypeMismatchException e) {
        return badRequest("Invalid parameter: " + e.getName(), Map.of());
    }

    private static ResponseEntity<ApiError> badRequest(String message, Map<String, String> fields) {
        return ResponseEntity.badRequest()
            .body(new ApiError(ErrorCode.VALIDATION_FAILED.name(), message, fields, Map.of()));
    }
}
