import { getAppUrl } from "@/lib/app-url";
import { buildBrandedEmailHtml } from "@/lib/email/template";
import { HR_APP_NAME } from "@/lib/branding";

export type SendEmailResult =
  | { ok: true }
  | { ok: false; reason: string };

function getInstantlySenderAccount(): string | null {
  return process.env.INSTANTLY_EACCOUNT ?? process.env.INSTANTLY_FROM_EMAIL ?? null;
}

function parseInstantlyError(status: number, errorBody: string): string {
  let detail = "";
  try {
    const json = JSON.parse(errorBody) as { message?: string; error?: string };
    detail = json.message ?? json.error ?? "";
  } catch {
    detail = errorBody.trim();
  }

  if (status === 401) {
    return "Instantly API key is invalid. Generate an API v2 key in Instantly → Settings → Integrations → API.";
  }
  if (status === 404 && detail.toLowerCase().includes("email account not found")) {
    const account = getInstantlySenderAccount() ?? "(not set)";
    return `Sender ${account} is not connected in Instantly. Set INSTANTLY_FROM_EMAIL to a connected inbox (e.g. team@bazaarprinting.co).`;
  }
  if (status === 402) {
    return "Instantly workspace does not have an active paid plan.";
  }

  return detail
    ? `Email provider rejected the request (${status}): ${detail}`
    : `Email provider rejected the request (${status}). Check Instantly API key and sender settings.`;
}

/** Send a transactional email via Instantly API */
export async function sendEmail(
  to: string,
  subject: string,
  htmlBody: string
): Promise<boolean> {
  const result = await sendEmailDetailed(to, subject, htmlBody);
  return result.ok;
}

/** Send email and return a specific failure reason for UI/logging */
export async function sendEmailDetailed(
  to: string,
  subject: string,
  htmlBody: string
): Promise<SendEmailResult> {
  const apiKey = process.env.INSTANTLY_API_KEY;
  const eaccount = getInstantlySenderAccount();

  if (!apiKey) {
    console.warn("Instantly API key not configured; email skipped");
    return {
      ok: false,
      reason:
        "Email service is not configured. Add INSTANTLY_API_KEY to your environment variables.",
    };
  }

  if (!eaccount) {
    return {
      ok: false,
      reason:
        "Email sender is not configured. Set INSTANTLY_FROM_EMAIL to a connected Instantly inbox.",
    };
  }

  try {
    const response = await fetch("https://api.instantly.ai/api/v2/emails/test", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        eaccount,
        to_address_email_list: to,
        subject,
        body: { html: htmlBody },
      }),
    });

    if (response.ok) {
      return { ok: true };
    }

    const errorBody = await response.text().catch(() => "");
    console.error("Instantly email failed:", response.status, errorBody);
    return { ok: false, reason: parseInstantlyError(response.status, errorBody) };
  } catch (error) {
    console.error("Instantly email error:", error);
    return { ok: false, reason: "Email provider request failed. Try again later." };
  }
}

/** Send welcome email to a new employee with login credentials */
export async function sendWelcomeEmail(
  email: string,
  name: string,
  tempPassword: string
): Promise<boolean> {
  const appUrl = getAppUrl();
  const loginUrl = `${appUrl}/login`;

  const html = buildBrandedEmailHtml({
    preheader: `Your ${HR_APP_NAME} portal account is ready`,
    greeting: name,
    bodyHtml: `
      <p style="margin:0 0 14px;font-size:16px;line-height:1.6;color:#3f3f46;">
        Your HR portal account has been created. Use the credentials below to sign in and set a new password.
      </p>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 20px;border:1px solid #e4e4e7;border-radius:8px;overflow:hidden;border-collapse:separate;">
        <tr>
          <td style="padding:12px 16px;background:#f8fafc;border-bottom:1px solid #e4e4e7;font-size:13px;font-weight:600;color:#71717a;text-transform:uppercase;letter-spacing:0.05em;width:40%;">Login URL</td>
          <td style="padding:12px 16px;border-bottom:1px solid #e4e4e7;font-size:14px;color:#18181b;">
            <a href="${loginUrl}" style="color:#2563eb;text-decoration:underline;">${loginUrl}</a>
          </td>
        </tr>
        <tr>
          <td style="padding:12px 16px;background:#f8fafc;border-bottom:1px solid #e4e4e7;font-size:13px;font-weight:600;color:#71717a;text-transform:uppercase;letter-spacing:0.05em;">Email</td>
          <td style="padding:12px 16px;border-bottom:1px solid #e4e4e7;font-size:14px;color:#18181b;">${email}</td>
        </tr>
        <tr>
          <td style="padding:12px 16px;background:#f8fafc;font-size:13px;font-weight:600;color:#71717a;text-transform:uppercase;letter-spacing:0.05em;">Temporary Password</td>
          <td style="padding:12px 16px;font-size:14px;font-family:monospace;letter-spacing:0.05em;color:#18181b;">${tempPassword}</td>
        </tr>
      </table>
      <p style="margin:0;font-size:14px;color:#71717a;">Please log in and change your password immediately.</p>
    `,
    ctaLabel: "Log In Now",
    ctaUrl: loginUrl,
    footerNote: `This email was sent by ${HR_APP_NAME}. If you did not expect this, please contact your HR administrator.`,
  });

  return sendEmail(email, `Welcome to ${HR_APP_NAME}`, html);
}
