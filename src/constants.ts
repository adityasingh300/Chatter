export const LIMITS = {
  USERNAME_MIN_LENGTH: 3,
  USERNAME_MAX_LENGTH: 30,
  PASSWORD_MIN_LENGTH: 6,
  PASSWORD_MAX_LENGTH: 128,
  MESSAGE_MAX_LENGTH: 10000,
  ROOM_NAME_MAX_LENGTH: 32,
} as const;

export function escapeHtml(unsafe: string): string {
  return unsafe
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function validateInput(input: string, maxLength: number): string {
  if (!input || typeof input !== "string") {
    throw new Error("Invalid input");
  }
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error("Input cannot be empty");
  }
  if (trimmed.length > maxLength) {
    throw new Error(`Input exceeds maximum length of ${maxLength} characters`);
  }
  return trimmed;
}

export function validateUsername(raw: string): string {
  const trimmed = validateInput(raw, LIMITS.USERNAME_MAX_LENGTH);
  if (trimmed.length < LIMITS.USERNAME_MIN_LENGTH) {
    throw new Error(
      `Username must be at least ${LIMITS.USERNAME_MIN_LENGTH} characters`,
    );
  }
  if (!/^[a-zA-Z0-9_.-]+$/.test(trimmed)) {
    throw new Error(
      "Username may only contain letters, numbers, underscores, hyphens, and dots",
    );
  }
  return trimmed;
}

export function validatePassword(raw: string): string {
  if (!raw || typeof raw !== "string") {
    throw new Error("Password is required");
  }
  if (raw.length < LIMITS.PASSWORD_MIN_LENGTH) {
    throw new Error(
      `Password must be at least ${LIMITS.PASSWORD_MIN_LENGTH} characters`,
    );
  }
  if (raw.length > LIMITS.PASSWORD_MAX_LENGTH) {
    throw new Error(
      `Password exceeds maximum length of ${LIMITS.PASSWORD_MAX_LENGTH} characters`,
    );
  }
  return raw;
}

export function sanitizeRoomName(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^#+/, "")
    .replace(/[^a-z0-9-_]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  if (!cleaned || cleaned.length > LIMITS.ROOM_NAME_MAX_LENGTH) {
    throw new Error(
      `Room name must be 1-${LIMITS.ROOM_NAME_MAX_LENGTH} alphanumeric characters`,
    );
  }
  return cleaned;
}
