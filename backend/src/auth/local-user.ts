/**
 * MVP authentication runs in single-user "local" mode: every request acts as
 * this seeded user. All data access is still scoped by user id, so plugging in
 * real authentication (JWT/session) only requires replacing the guard.
 */
export const LOCAL_USER_ID = '00000000-0000-4000-8000-000000000001';
export const LOCAL_USER_EMAIL = 'creator@localhost';
