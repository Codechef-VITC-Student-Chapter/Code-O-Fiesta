export class ApiError extends Error {
  // Optional machine-readable reason the client can branch on.
  public code?: string;

  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  withCode(code: string): this {
    this.code = code;
    return this;
  }
}

export class UnauthorizedError extends ApiError {
  constructor(message = 'Unauthorized') {
    super(401, message);
  }
}

export class ForbiddenError extends ApiError {
  constructor(message = 'Forbidden') {
    super(403, message);
  }
}

export class NotFoundError extends ApiError {
  constructor(message = 'Not found') {
    super(404, message);
  }
}

export class BadRequestError extends ApiError {
  constructor(message = 'Bad request') {
    super(400, message);
  }
}

export class ConflictError extends ApiError {
  constructor(message = 'Conflict') {
    super(409, message);
  }
}

export class TooManyRequestsError extends ApiError {
  constructor(
    message = 'Too many requests. Please try again later.',
    public retryAfterSeconds = 60,
  ) {
    super(429, message);
  }
}
