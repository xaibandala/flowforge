import { BadRequestException, HttpStatus, NotFoundException } from '@nestjs/common';
import { apiErrorSchema } from '@flowforge/shared-types';
import { describe, expect, it } from 'vitest';
import { AppException } from '../errors/app-exception.js';
import { AllExceptionsFilter } from './all-exceptions.filter.js';

const filter = new AllExceptionsFilter();

describe('AllExceptionsFilter.toErrorResponse', () => {
  it('keeps the code and details of an AppException', () => {
    const { status, body } = filter.toErrorResponse(
      new AppException('EMAIL_TAKEN', 'Email is taken', HttpStatus.CONFLICT, { field: 'email' }),
      'req_1',
    );
    expect(status).toBe(409);
    expect(body).toEqual({
      error: {
        code: 'EMAIL_TAKEN',
        message: 'Email is taken',
        details: { field: 'email' },
        requestId: 'req_1',
      },
    });
  });

  it('maps Nest HTTP exceptions to common codes', () => {
    expect(filter.toErrorResponse(new NotFoundException()).body.error.code).toBe('NOT_FOUND');
    expect(filter.toErrorResponse(new BadRequestException(['a', 'b'])).body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'a; b',
    });
  });

  it('hides the details of unexpected errors', () => {
    const { status, body } = filter.toErrorResponse(new Error('db password is hunter2'));
    expect(status).toBe(500);
    expect(body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(body)).not.toContain('hunter2');
  });

  it('always produces the shared error shape', () => {
    for (const error of [
      new Error('x'),
      new NotFoundException(),
      new AppException('X', 'x', 418),
    ]) {
      expect(apiErrorSchema.safeParse(filter.toErrorResponse(error).body).success).toBe(true);
    }
  });
});
