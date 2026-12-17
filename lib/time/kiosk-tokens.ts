import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Short signed codes for the Clock Station.
 *
 * - "q": the QR shown in the employee portal. Expires quickly and is replaced
 *   before it does, so a screenshot sent to a coworker stops working.
 * - "s" / "i": lets the employee identified by a QR scan (s) or typed ID (i)
 *   pick clock out / break on the next screen, after their QR has expired.
 * - "c": a code was texted to this employee; "v": they typed it correctly.
 * - "d": remembers an approved tablet; its id is the manager who approved it.
 * - "t": remembers a tablet set up with the company's short tablet link.
 *
 * Format: BZ<kind>.<id>.<expiry base36>.<signature>. Kept short so the
 * QR stays coarse and easy for a tablet camera to read.
 */
type TokenKind = "q" | "s" | "i" | "c" | "v" | "d" | "t";

export const QR_TOKEN_TTL_SECONDS = 45;
const ACTION_TOKEN_TTL_SECONDS = 120;
export const CODE_TOKEN_TTL_SECONDS = 300;
const VERIFIED_TOKEN_TTL_SECONDS = 60;
export const DEVICE_TOKEN_TTL_SECONDS = 365 * 24 * 60 * 60;

function sign(body: string): string {
  const secret = process.env.EMPLOYEE_SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("EMPLOYEE_SESSION_SECRET must be set to at least 32 characters");
  }
  return createHmac("sha256", secret).update(`kiosk:${body}`).digest("base64url").slice(0, 24);
}

function createToken(kind: TokenKind, employeeId: string, ttlSeconds: number): string {
  const expiry = Math.floor(Date.now() / 1000) + ttlSeconds;
  const body = `BZ${kind}.${employeeId}.${expiry.toString(36)}`;
  return `${body}.${sign(body)}`;
}

type TokenResult =
  | { ok: true; kind: TokenKind; employeeId: string }
  | { ok: false; reason: "invalid" | "expired" };

function verifyToken(token: string, kinds: TokenKind[]): TokenResult {
  const match = /^(BZ([qsicvdt])\.([a-z0-9-]+)\.([a-z0-9]+))\.([\w-]{24})$/i.exec(token);
  if (!match) return { ok: false, reason: "invalid" };
  const [, body, kind, employeeId, expiry, signature] = match;
  if (!timingSafeEqual(Buffer.from(sign(body)), Buffer.from(signature))) {
    return { ok: false, reason: "invalid" };
  }
  if (!kinds.includes(kind as TokenKind)) return { ok: false, reason: "invalid" };
  if (parseInt(expiry, 36) * 1000 < Date.now()) return { ok: false, reason: "expired" };
  return { ok: true, kind: kind as TokenKind, employeeId };
}

export const createQrToken = (employeeId: string) =>
  createToken("q", employeeId, QR_TOKEN_TTL_SECONDS);

export const verifyQrToken = (token: string) => verifyToken(token, ["q"]);

export type KioskMethod = "QR_SCAN" | "KIOSK";

export const createActionToken = (employeeId: string, method: KioskMethod) =>
  createToken(method === "QR_SCAN" ? "s" : "i", employeeId, ACTION_TOKEN_TTL_SECONDS);

export function verifyActionToken(
  token: string
): { employeeId: string; method: KioskMethod } | null {
  const result = verifyToken(token, ["s", "i"]);
  if (!result.ok) return null;
  return { employeeId: result.employeeId, method: result.kind === "s" ? "QR_SCAN" : "KIOSK" };
}

function verifiedId(token: string, kind: TokenKind): string | null {
  const result = verifyToken(token, [kind]);
  return result.ok ? result.employeeId : null;
}

export const createCodeToken = (employeeId: string) => createToken("c", employeeId, CODE_TOKEN_TTL_SECONDS);
export const verifyCodeToken = (token: string) => verifiedId(token, "c");

export const createVerifiedToken = (employeeId: string) => createToken("v", employeeId, VERIFIED_TOKEN_TTL_SECONDS);
export const verifyVerifiedToken = (token: string) => verifiedId(token, "v");

export const createDeviceToken = (userId: string) => createToken("d", userId, DEVICE_TOKEN_TTL_SECONDS);
/** Id of the manager who approved the tablet, or null */
export const verifyDeviceToken = (token: string) => verifiedId(token, "d");

export const createTabletToken = () => createToken("t", "tablet", DEVICE_TOKEN_TTL_SECONDS);
export const verifyTabletToken = (token: string) => verifiedId(token, "t") !== null;

/** No look-alike characters (0/O, 1/I/L), so the code is easy to type on a tablet */
const LINK_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/**
 * The company's short tablet link code: /clock-station/<code>.
 * Fixed for the company (derived from the secret); to cancel it and get a new
 * one, set TABLET_LINK_VERSION in Vercel to any new value.
 */
export function tabletLinkCode(): string {
  const digest = Buffer.from(sign(`tablet-link:${process.env.TABLET_LINK_VERSION ?? ""}`), "base64url");
  return Array.from(digest.subarray(0, 8), (b) => LINK_CODE_ALPHABET[b % LINK_CODE_ALPHABET.length]).join("");
}

export function isTabletLinkCode(code: string): boolean {
  const expected = Buffer.from(tabletLinkCode());
  const given = Buffer.from(code.toUpperCase());
  return given.length === expected.length && timingSafeEqual(given, expected);
}
