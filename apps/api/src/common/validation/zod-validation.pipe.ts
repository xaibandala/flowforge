import { HttpStatus, type PipeTransform } from '@nestjs/common';
import { ErrorCode } from '@flowforge/shared-types';
import type { z } from 'zod';
import { AppException } from '../errors/app-exception.js';

export interface ValidationIssue {
  path: string;
  message: string;
}

/**
 * Validates and transforms a request part (body, query, params) with a shared Zod schema.
 * Failures become 400 VALIDATION_ERROR with `details.issues` (api-specification.md §1.4).
 */
export class ZodValidationPipe<T extends z.ZodType> implements PipeTransform<unknown, z.output<T>> {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.output<T> {
    const result = this.schema.safeParse(value ?? {});
    if (result.success) return result.data;

    const issues: ValidationIssue[] = result.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    throw new AppException(
      ErrorCode.VALIDATION_ERROR,
      'The request is invalid.',
      HttpStatus.BAD_REQUEST,
      { issues },
    );
  }
}
