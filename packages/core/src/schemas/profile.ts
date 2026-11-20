/**
 * Profile, Address, Phone — Zod schemas for the encrypted vault.
 * These schemas define the PII that NEVER leaves the user's machine.
 */
import { z } from 'zod';

export const Address = z.object({
  id: z.string().uuid(),
  city: z.string().min(1),
  state: z.string().length(2, 'state must be a 2-letter US state code'),
  zip: z.string().regex(/^\d{5}(-\d{4})?$/).optional(),
  street: z.string().optional(),
  is_current: z.boolean().default(false),
});

export const Phone = z.object({
  id: z.string().uuid(),
  /** E.164 format: +12125550000 */
  number: z.string().regex(/^\+1\d{10}$/, 'phone must be E.164 format: +1XXXXXXXXXX'),
  label: z.enum(['mobile', 'home', 'work']).optional(),
});

export const Profile = z.object({
  id: z.literal('singleton').default('singleton'),
  name_first: z.string().min(1),
  name_last: z.string().min(1),
  name_middle: z.string().optional(),
  /** Required: email-based opt-out flows (Spokeo, BeenVerified) send
   *  confirmation links here. Stored only in the encrypted vault. */
  email: z.string().email('profile must include a valid email address'),
  dob_year: z.number().int().min(1900).max(2010).optional(),
  dob_month: z.number().int().min(1).max(12).optional(),
  dob_day: z.number().int().min(1).max(31).optional(),
  created_at: z.number().int(), // unix ms
  updated_at: z.number().int(),
});

export type Address = z.infer<typeof Address>;
export type Phone = z.infer<typeof Phone>;
export type Profile = z.infer<typeof Profile>;
