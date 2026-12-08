import multer from "multer";
import { ZodError } from "zod";
import { HttpError } from "../utils/http-error.js";

export function notFoundHandler(request, response) {
  response.status(404).json({
    error: {
      code: "NOT_FOUND",
      message: `Route ${request.method} ${request.originalUrl} was not found`
    }
  });
}

export function errorHandler(error, _request, response, _next) {
  if (response.headersSent) {
    return _next(error);
  }

  if (error instanceof ZodError) {
    return response.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Request validation failed",
        details: error.flatten()
      }
    });
  }

  if (error instanceof multer.MulterError) {
    return response.status(400).json({
      error: { code: "UPLOAD_ERROR", message: error.message }
    });
  }

  if (error instanceof HttpError) {
    return response.status(error.status).json({
      error: {
        code: `HTTP_${error.status}`,
        message: error.message,
        ...(error.details ? { details: error.details } : {})
      }
    });
  }

  if (error?.code === "SQLITE_CONSTRAINT_UNIQUE") {
    return response.status(409).json({
      error: { code: "CONFLICT", message: "A record with that value already exists" }
    });
  }

  console.error(error);
  return response.status(500).json({
    error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred" }
  });
}
