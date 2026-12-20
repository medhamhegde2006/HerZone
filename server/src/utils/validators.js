const { z } = require('zod');

const phoneRegex = /^\+?[0-9\s\-().]{7,20}$/;

const registerSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(100),
    email: z.string().trim().email('Enter a valid email address').toLowerCase(),
    phone: z
      .string()
      .trim()
      .regex(phoneRegex, 'Enter a valid phone number (7-20 digits)'),
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .max(128),
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address').toLowerCase(),
  password: z.string().min(1, 'Password is required'),
  rememberMe: z.boolean().optional().default(false),
});

const refreshTokenSchema = z.object({
  refreshToken: z.string().min(10, 'Refresh token is required'),
});

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: z.string().min(8, 'New password must be at least 8 characters').max(128),
    confirmNewPassword: z.string(),
  })
  .refine((data) => data.newPassword === data.confirmNewPassword, {
    message: 'New passwords do not match',
    path: ['confirmNewPassword'],
  });

const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Enter a valid email address').toLowerCase(),
});

const verifyOtpSchema = z.object({
  email: z.string().trim().email('Enter a valid email address').toLowerCase(),
  otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit code'),
});

const resetPasswordSchema = z
  .object({
    email: z.string().trim().email('Enter a valid email address').toLowerCase(),
    otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit code'),
    newPassword: z.string().min(8, 'New password must be at least 8 characters').max(128),
    confirmNewPassword: z.string(),
  })
  .refine((data) => data.newPassword === data.confirmNewPassword, {
    message: 'Passwords do not match',
    path: ['confirmNewPassword'],
  });

const syncProfileSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(100).optional(),
  phone: z
    .string()
    .trim()
    .regex(phoneRegex, 'Enter a valid phone number (7-20 digits)')
    .optional()
    .or(z.literal('')),
});

const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(100),
  phone: z.string().trim().regex(phoneRegex, 'Enter a valid phone number'),
  dateOfBirth: z.string().nullable().optional(),
  gender: z.string().trim().max(40).nullable().optional(),
  profilePhotoUrl: z.string().max(500000).nullable().optional(),
});

const contactSchema = z.object({
  name: z.string().trim().min(2, 'Contact name is required').max(100),
  phone: z.string().trim().regex(phoneRegex, 'Enter a valid phone number (7-20 digits)'),
  relationship: z.string().trim().min(2, 'Relationship is required').max(60),
  email: z
    .string()
    .trim()
    .email('Enter a valid email address')
    .optional()
    .or(z.literal(''))
    .nullable(),
  isPrimary: z.boolean().optional().default(false),
});

const createJourneySchema = z.object({
  originAddress: z.string().trim().min(2, 'Origin address is required').max(255),
  originLat: z.number().min(-90).max(90),
  originLng: z.number().min(-180).max(180),
  destinationAddress: z.string().trim().min(2, 'Destination address is required').max(255),
  destinationLat: z.number().min(-90).max(90),
  destinationLng: z.number().min(-180).max(180),
  travelMode: z.enum(['CAR', 'TWO_WHEELER', 'WALKING', 'CYCLING', 'PUBLIC_TRANSPORT', 'TAXI']),
  routeDistanceMeters: z.number().int().nonnegative().nullable().optional(),
  estimatedDurationMinutes: z.number().int().positive().nullable().optional(),
  expectedDurationMinutes: z.number().int().min(1).max(720),
  plannedPolyline: z.string().max(50000).nullable().optional(),
  routeSummary: z.string().max(255).nullable().optional(),
  checkInIntervalMinutes: z.number().int().min(1).max(120).optional(),
  contactIds: z
    .array(z.string().trim().min(1, 'Contact ID cannot be empty').max(128))
    .min(1, 'Select at least one trusted emergency contact'),
});

const stopJourneySchema = z.object({
  status: z.enum(['COMPLETED', 'CANCELLED']).optional().default('COMPLETED'),
});

const locationUpdateSchema = z.object({
  journeyId: z.string().trim().min(1, 'Journey ID is required').max(128),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy: z.number().nonnegative().nullable().optional(),
  speed: z.number().nonnegative().nullable().optional(),
  heading: z.number().min(0).max(360).nullable().optional(),
});

const checkInResponseSchema = z.object({
  response: z.enum(['SAFE', 'HELP_REQUESTED']),
});

const triggerSosSchema = z.object({
  journeyId: z.string().trim().min(1).max(128).nullable().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  addressSnapshot: z.string().max(255).nullable().optional(),
  undoWindowSeconds: z.number().int().min(0).max(15).optional().default(5),
});

const updateSettingsSchema = z.object({
  notifyJourneyStart: z.boolean().optional(),
  notifyJourneyEnd: z.boolean().optional(),
  notifySafetyCheckIn: z.boolean().optional(),
  notifyEmergency: z.boolean().optional(),
  locationSharingMode: z.enum(['ACTIVE_JOURNEY_ONLY', 'SOS_ONLY']).optional(),
  routeDeviationThresholdMeters: z.number().int().min(100).max(5000).optional(),
  unexpectedStopMinutes: z.number().int().min(1).max(60).optional(),
  checkInIntervalMinutes: z.number().int().min(1).max(120).optional(),
});

const fcmTokenSchema = z.object({
  token: z.string().trim().min(10, 'Valid FCM token is required').max(4096),
});

const orsAutocompleteQuerySchema = z.object({
  q: z
    .string()
    .trim()
    .min(2, 'Enter at least 2 characters to search destinations')
    .max(120, 'Search query is too long'),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
});

const orsReverseQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
});

const orsRouteSchema = z.object({
  originLat: z.number().min(-90).max(90),
  originLng: z.number().min(-180).max(180),
  destinationLat: z.number().min(-90).max(90),
  destinationLng: z.number().min(-180).max(180),
  travelMode: z.enum(['CAR', 'WALKING', 'CYCLING'], {
    errorMap: () => ({
      message: 'Supported OpenRouteService travel modes are Driving (CAR), Walking (WALKING), and Cycling (CYCLING).',
    }),
  }),
});

module.exports = {
  registerSchema,
  loginSchema,
  refreshTokenSchema,
  changePasswordSchema,
  forgotPasswordSchema,
  verifyOtpSchema,
  resetPasswordSchema,
  syncProfileSchema,
  updateProfileSchema,
  contactSchema,
  createJourneySchema,
  stopJourneySchema,
  locationUpdateSchema,
  checkInResponseSchema,
  triggerSosSchema,
  updateSettingsSchema,
  fcmTokenSchema,
  orsAutocompleteQuerySchema,
  orsReverseQuerySchema,
  orsRouteSchema,
};
