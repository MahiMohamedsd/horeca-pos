package com.horeca.pos.common;

import org.springframework.http.HttpStatus;

/**
 * Functional error codes returned to the apps (SRS section F, "Erreurs fonctionnelles").
 *
 * <p>Each code maps to one HTTP status. The apps branch on the code, never on the message,
 * so messages can be reworded or translated freely.
 */
public enum ErrorCode {
    /** No valid session, or the account was deactivated. */
    UNAUTHENTICATED(HttpStatus.UNAUTHORIZED),
    /** The role does not hold the permission, or a platform account tried a restaurant action. */
    ACCESS_DENIED(HttpStatus.FORBIDDEN),
    /**
     * The object does not exist <em>or belongs to another restaurant</em>. Both cases get the
     * same answer so that nothing leaks across tenants (TENANT_MISMATCH in the SRS).
     */
    NOT_FOUND(HttpStatus.NOT_FOUND),
    /** The restaurant or its base licence is not active, or an activation code is not valid. */
    LICENSE_INVALID(HttpStatus.FORBIDDEN),
    /** The operation needs an optional feature the restaurant has not subscribed to. */
    FEATURE_UNAVAILABLE(HttpStatus.FORBIDDEN),
    /** The request breaks a business rule or a field constraint. */
    VALIDATION_FAILED(HttpStatus.BAD_REQUEST),
    /** The request conflicts with the current state (duplicate name, wrong status...). */
    CONFLICT(HttpStatus.CONFLICT),
    /** An ingredient is missing for the requested quantities; nothing was recorded. */
    STOCK_INSUFFICIENT(HttpStatus.CONFLICT),
    /** The client worked on an outdated version of the order; reload and resubmit. */
    ORDER_CONFLICT(HttpStatus.CONFLICT),
    /** The payment would exceed the balance, or overlaps another payment in progress. */
    PAYMENT_CONFLICT(HttpStatus.CONFLICT),
    /** The drawer cannot give the change with the denominations it holds. */
    CHANGE_UNAVAILABLE(HttpStatus.CONFLICT),
    /** Too many failed logins; the account is temporarily locked. */
    TOO_MANY_ATTEMPTS(HttpStatus.TOO_MANY_REQUESTS);

    /** HTTP status sent with this code. */
    public final HttpStatus status;

    ErrorCode(HttpStatus status) {
        this.status = status;
    }
}
