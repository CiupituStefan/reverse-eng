import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import { Response } from 'express';

const REASON: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  410: 'Gone',
  413: 'Payload Too Large',
  415: 'Unsupported Media Type',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
};

/** Normalises every error to `{ statusCode, error, message, details? }`. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let error = REASON[500];
    let message = 'Internal server error';
    let details: unknown;

    if (exception instanceof ThrottlerException) {
      status = 429;
      error = REASON[429];
      message = 'Too many requests, try again later';
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      error = REASON[status] ?? 'Error';
      if (typeof body === 'string') message = body;
      else if (body && typeof body === 'object') {
        const b = body as Record<string, unknown>;
        if (Array.isArray(b.message)) {
          message = 'Validation failed';
          details = b.message;
        } else if (typeof b.message === 'string') message = b.message;
        if (typeof b.error === 'string' && b.error !== REASON[status]) error = b.error;
        if (b.details !== undefined) details = b.details;
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError && exception.code === 'P2025') {
      status = 404;
      error = REASON[404];
      message = 'Not found';
    } else if (exception && typeof exception === 'object' && (exception as { type?: string }).type === 'entity.too.large') {
      status = 413;
      error = REASON[413];
      message = 'Request body too large';
    } else if (exception instanceof SyntaxError && 'body' in (exception as object)) {
      status = 400;
      error = REASON[400];
      message = 'Malformed JSON body';
    } else {
      this.logger.error((exception as Error)?.stack ?? String(exception));
    }

    res.status(status).json(details === undefined ? { statusCode: status, error, message } : { statusCode: status, error, message, details });
  }
}
