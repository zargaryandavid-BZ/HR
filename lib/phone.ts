/** Country code added to numbers typed without one */
export const DEFAULT_COUNTRY_CODE = "1";

/**
 * Store and send phone numbers in international form, e.g. "+18185550173".
 * - "+..." keeps its own country code
 * - 10 digits get the US code: "8185550173" → "+18185550173"
 * - 11 digits starting with 1 are already US: "18185550173" → "+18185550173"
 * Anything else is returned as digits, since its country can't be guessed.
 */
export function normalizePhone(value: string | null | undefined): string {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return "";
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return "";
  if (trimmed.startsWith("+")) return `+${digits}`;
  if (digits.length === 10) return `+${DEFAULT_COUNTRY_CODE}${digits}`;
  if (digits.length === 11 && digits.startsWith(DEFAULT_COUNTRY_CODE)) return `+${digits}`;
  return digits;
}

/** Same as normalizePhone, but empty becomes null (for optional database fields) */
export function normalizePhoneOrNull(value: string | null | undefined): string | null {
  return normalizePhone(value) || null;
}

/** "+1 (***) ***-0173": enough to recognise your own number, not to read someone else's */
export function maskPhone(phone: string): string {
  const normalized = normalizePhone(phone);
  const digits = normalized.replace(/\D/g, "");
  if (digits.length < 4) return "***-****";
  if (normalized === `+${DEFAULT_COUNTRY_CODE}${digits.slice(1)}` && digits.length === 11) {
    return `+${DEFAULT_COUNTRY_CODE} (***) ***-${digits.slice(-4)}`;
  }
  // Other countries' codes vary in length, so show only the end
  return `${normalized.startsWith("+") ? "+" : ""}*** ***-${digits.slice(-4)}`;
}
