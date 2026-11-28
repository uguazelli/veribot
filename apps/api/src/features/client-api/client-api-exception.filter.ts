import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Request, Response } from 'express';

type ClientApiRequest = Request & { clientApiRequestId?: string; };
type ErrorBody = Record<string, unknown>;

@Catch()
export class ClientApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const context = host.switchToHttp();
    const request = context.getRequest<ClientApiRequest>();
    const response = context.getResponse<Response>();
    const requestId = request.clientApiRequestId || randomUUID();
    const status = exception instanceof HttpException
      ? exception.getStatus()
      : HttpStatus.INTERNAL_SERVER_ERROR;
    const payload = exception instanceof HttpException ? exception.getResponse() : null;
    const details = typeof payload === 'object' && payload !== null ? payload as ErrorBody : {};
    const code = typeof details.code === 'string' ? details.code : this.defaultCode(status);
    const message = this.message(details.message, status);

    response.setHeader('X-Request-ID', requestId);
    response.status(status).json({
      code,
      message,
      requestId,
      ...(typeof details.retryAfter === 'number' ? { retryAfter: details.retryAfter } : {}),
    });
  }

  private defaultCode(status: number): string {
    if (status === HttpStatus.UNAUTHORIZED) return 'unauthorized';
    if (status === HttpStatus.FORBIDDEN) return 'forbidden';
    if (status === HttpStatus.NOT_FOUND) return 'not_found';
    if (status === HttpStatus.TOO_MANY_REQUESTS) return 'rate_limit_exceeded';
    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) return 'internal_error';

    return 'request_failed';
  }

  private message(value: unknown, status: number): string {
    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) return 'An internal error occurred.';
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) return value.filter(item => typeof item === 'string').join(', ');

    return 'The request could not be completed.';
  }
}
