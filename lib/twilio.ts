import twilio from "twilio";
import { normalizePhone } from "@/lib/phone";

/** Send an SMS via Twilio */
export async function sendSms(to: string, body: string): Promise<boolean> {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_PHONE_NUMBER;

  if (!accountSid || !authToken || !from) {
    console.warn("Twilio credentials not configured; SMS skipped");
    return false;
  }

  try {
    const client = twilio(accountSid, authToken);
    // Twilio needs the country code; numbers saved without one are US numbers
    await client.messages.create({ to: normalizePhone(to), from, body });
    return true;
  } catch (error) {
    console.error("Twilio SMS error:", error);
    return false;
  }
}

const escapeXml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Phone call that reads `message` aloud twice, via Twilio */
export async function makeCall(to: string, message: string): Promise<boolean> {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_PHONE_NUMBER;

  if (!accountSid || !authToken || !from) {
    console.warn("Twilio credentials not configured; call skipped");
    return false;
  }

  try {
    const client = twilio(accountSid, authToken);
    const say = `<Say voice="Polly.Joanna">${escapeXml(message)}</Say>`;
    await client.calls.create({
      to: normalizePhone(to),
      from,
      twiml: `<Response><Pause length="1"/>${say}<Pause length="1"/>${say}</Response>`,
    });
    return true;
  } catch (error) {
    console.error("Twilio call error:", error);
    return false;
  }
}
