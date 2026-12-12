import { z } from 'zod';

/** Emails are compared and stored lower-cased (docs/database/schema.md §3.1). */
export const emailSchema = z.string().trim().toLowerCase().max(255).pipe(z.email());

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;
export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Password must be at most ${PASSWORD_MAX_LENGTH} characters`);

export const personNameSchema = z.string().trim().min(1, 'Name is required').max(100);

/** Opaque single-use tokens from emails (verification, reset, invitation). */
export const opaqueTokenSchema = z.string().min(16).max(128);
export const DEV_ADMIN_EMAIL = 'admin@flowforge.local';

// ---------------------------------------------------------------- Requests

export const registerRequestSchema = z
  .object({ email: emailSchema, password: passwordSchema, name: personNameSchema })
  .refine((body) => body.password.toLowerCase() !== body.email, {
    message: 'Password must not be the same as the email address',
    path: ['password'],
  });
export type RegisterRequest = z.infer<typeof registerRequestSchema>;

export const loginRequestSchema = z.object({
  // The local development seeder also accepts the short sign-in name `admin`.
  email: z.union([emailSchema, z.literal('admin')]),
  password: z.string().min(1, 'Password is required').max(PASSWORD_MAX_LENGTH),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const logoutRequestSchema = z.object({ allDevices: z.boolean().optional() });
export type LogoutRequest = z.infer<typeof logoutRequestSchema>;

export const verifyEmailRequestSchema = z.object({ token: opaqueTokenSchema });
export type VerifyEmailRequest = z.infer<typeof verifyEmailRequestSchema>;

export const forgotPasswordRequestSchema = z.object({ email: emailSchema });
export type ForgotPasswordRequest = z.infer<typeof forgotPasswordRequestSchema>;

export const resetPasswordRequestSchema = z.object({
  token: opaqueTokenSchema,
  password: passwordSchema,
});
export type ResetPasswordRequest = z.infer<typeof resetPasswordRequestSchema>;

export const updateProfileRequestSchema = z.object({ name: personNameSchema.optional() });
export type UpdateProfileRequest = z.infer<typeof updateProfileRequestSchema>;

export const changePasswordRequestSchema = z
  .object({
    currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH),
    newPassword: passwordSchema,
  })
  .refine((body) => body.currentPassword !== body.newPassword, {
    message: 'New password must be different from the current password',
    path: ['newPassword'],
  });
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;

// ---------------------------------------------------------------- Responses

export const userSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  emailVerified: z.boolean(),
  createdAt: z.string(),
});
export type User = z.infer<typeof userSchema>;

export const authResponseSchema = z.object({ user: userSchema, accessToken: z.string() });
export type AuthResponse = z.infer<typeof authResponseSchema>;

export const refreshResponseSchema = z.object({ accessToken: z.string() });
export type RefreshResponse = z.infer<typeof refreshResponseSchema>;
