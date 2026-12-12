import { ApiBody } from '@nestjs/swagger';
import { z } from 'zod';

/** Documents a request body in Swagger from the same Zod schema that validates it. */
export function ApiZodBody(schema: z.ZodType): MethodDecorator {
  const jsonSchema = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });
  // OpenAPI does not understand the JSON Schema dialect marker.
  delete (jsonSchema as { $schema?: string }).$schema;
  return ApiBody({ schema: jsonSchema as Record<string, unknown> });
}
