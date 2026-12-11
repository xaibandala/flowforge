import { HttpException, type HttpStatus } from '@nestjs/common';

/**
 * An error with a stable, documented error code (docs/api/api-specification.md §1.4).
 * Services throw this instead of plain HttpExceptions so clients can rely on `code`.
 */
export class AppException extends HttpException {
  constructor(
    readonly code: string,
    message: string,
    status: HttpStatus,
    readonly details?: unknown,
  ) {
    super(message, status);
  }
}
