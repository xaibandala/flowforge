import { z } from 'zod';

/** Global API prefix. Every REST route lives under `/${API_PREFIX}`. */
export const API_PREFIX = 'api/v1';

/** Names of the deployable backend services, used in logs and health output. */
export const SERVICE_NAMES = ['api', 'worker'] as const;
export type ServiceName = (typeof SERVICE_NAMES)[number];

/** Error response body shared by every endpoint (docs/api/api-specification.md §1.4). */
export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
    requestId: z.string().optional(),
  }),
});
export type ApiError = z.infer<typeof apiErrorSchema>;

/** Error codes that are not tied to one feature. Feature codes are added with their phase. */
export const CommonErrorCode = {
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  RATE_LIMITED: 'RATE_LIMITED',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;
export type CommonErrorCode = (typeof CommonErrorCode)[keyof typeof CommonErrorCode];

/** Feature error codes the web app reacts to (full list: api-specification.md §3). */
export const ErrorCode = {
  ...CommonErrorCode,
  // Auth
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  EMAIL_TAKEN: 'EMAIL_TAKEN',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  INVALID_REFRESH_TOKEN: 'INVALID_REFRESH_TOKEN',
  REFRESH_TOKEN_REUSED: 'REFRESH_TOKEN_REUSED',
  INVALID_ORIGIN: 'INVALID_ORIGIN',
  INVALID_OR_EXPIRED_TOKEN: 'INVALID_OR_EXPIRED_TOKEN',
  ALREADY_VERIFIED: 'ALREADY_VERIFIED',
  EMAIL_NOT_VERIFIED: 'EMAIL_NOT_VERIFIED',
  INVALID_CURRENT_PASSWORD: 'INVALID_CURRENT_PASSWORD',
  // Workspaces
  WORKSPACE_LIMIT_REACHED: 'WORKSPACE_LIMIT_REACHED',
  CANNOT_DELETE_PERSONAL_WORKSPACE: 'CANNOT_DELETE_PERSONAL_WORKSPACE',
  CONFIRMATION_MISMATCH: 'CONFIRMATION_MISMATCH',
  CANNOT_CHANGE_OWNER_ROLE: 'CANNOT_CHANGE_OWNER_ROLE',
  OWNER_CANNOT_LEAVE: 'OWNER_CANNOT_LEAVE',
  ALREADY_MEMBER: 'ALREADY_MEMBER',
  INVITATION_PENDING: 'INVITATION_PENDING',
  INVITATION_EMAIL_MISMATCH: 'INVITATION_EMAIL_MISMATCH',
  WORKFLOW_REVISION_CONFLICT: 'WORKFLOW_REVISION_CONFLICT',
  WORKFLOW_ARCHIVED: 'WORKFLOW_ARCHIVED',
  WORKFLOW_ACTIVE: 'WORKFLOW_ACTIVE',
  WORKFLOW_INVALID: 'WORKFLOW_INVALID',
  NO_CHANGES: 'NO_CHANGES',
  TAG_EXISTS: 'TAG_EXISTS',
  NOT_PUBLISHED: 'NOT_PUBLISHED',
  INVALID_TRIGGER_NODE: 'INVALID_TRIGGER_NODE',
  EXECUTION_FINISHED: 'EXECUTION_FINISHED',
  EXECUTION_NOT_RETRYABLE: 'EXECUTION_NOT_RETRYABLE',
  METHOD_NOT_ALLOWED: 'METHOD_NOT_ALLOWED',
  INVALID_SIGNATURE: 'INVALID_SIGNATURE',
  TIMESTAMP_OUT_OF_RANGE: 'TIMESTAMP_OUT_OF_RANGE',
  UNKNOWN_CREDENTIAL_TYPE: 'UNKNOWN_CREDENTIAL_TYPE',
  CREDENTIAL_NAME_TAKEN: 'CREDENTIAL_NAME_TAKEN',
  CREDENTIAL_IN_USE: 'CREDENTIAL_IN_USE',
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];
