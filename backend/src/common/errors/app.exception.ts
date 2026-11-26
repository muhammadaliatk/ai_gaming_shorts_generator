import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Domain exception carrying a stable machine-readable `code` that the
 * frontend can rely on, plus optional structured details.
 */
export class AppException extends HttpException {
  constructor(
    public readonly code: string,
    message: string,
    status: HttpStatus = HttpStatus.BAD_REQUEST,
    public readonly details?: Record<string, unknown>,
  ) {
    super({ code, message, details }, status);
  }
}
