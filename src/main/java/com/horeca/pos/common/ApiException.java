package com.horeca.pos.common;

public class ApiException extends RuntimeException {
    public final ErrorCode code;

    public ApiException(ErrorCode code, String message) {
        super(message);
        this.code = code;
    }

    public static ApiException notFound() {
        return new ApiException(ErrorCode.NOT_FOUND, "Not found");
    }
}
