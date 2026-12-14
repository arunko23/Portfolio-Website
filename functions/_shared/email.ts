import { AuthEnv } from "./auth";

export interface EmailMessage {
  to: string;
  toName?: string;
  subject: string;
  text: string;
  html: string;
  extraPayload?: Record<string, unknown>;
}

export interface EmailSendResult {
  sent: boolean;
  provider?: string;
  errorDetail?: string;
}

/**
 * Returns true if any outgoing email provider secret is configured in Cloudflare Pages env.
 */
export function hasEmailProvider(env: AuthEnv): boolean {
  return Boolean(
    env.GMAIL_WEBHOOK_URL?.trim() ||
      env.BREVO_API_KEY?.trim() ||
      env.RESEND_API_KEY?.trim()
  );
}

/**
 * Sends a transactional email using the configured provider chain:
 * 1. Google Apps Script Gmail webhook (`GMAIL_WEBHOOK_URL`)
 * 2. Brevo SMTP/API (`BREVO_API_KEY`)
 * 3. Resend API (`RESEND_API_KEY`)
 */
export async function sendEmail(env: AuthEnv, msg: EmailMessage): Promise<EmailSendResult> {
  // 1. Google Apps Script Gmail Webhook
  const gmailWebhook = env.GMAIL_WEBHOOK_URL?.trim();
  if (gmailWebhook) {
    try {
      const payload = {
        to: msg.to,
        subject: msg.subject,
        text: msg.text,
        html: msg.html,
        ...(msg.extraPayload || {}),
      };

      const initialRes = await fetch(gmailWebhook, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Mozilla/5.0 (compatible; MapLocate/1.0)",
        },
        body: JSON.stringify(payload),
        redirect: "manual",
      });

      if (initialRes.status >= 300 && initialRes.status < 400) {
        const location = initialRes.headers.get("Location") || "";
        if (location.includes("accounts.google.com")) {
          return {
            sent: false,
            provider: "gmail",
            errorDetail:
              "Apps Script redirected to Google Sign-In. Ensure URL ends in /exec and 'Who has access' is set to 'Anyone'.",
          };
        }
        if (location) {
          const followRes = await fetch(location, {
            method: "GET",
            headers: { "User-Agent": "Mozilla/5.0 (compatible; MapLocate/1.0)" },
          });
          if (followRes.ok || location.includes("script.googleusercontent.com")) {
            return { sent: true, provider: "gmail" };
          }
          const followTxt = (await followRes.text())
            .replace(/<[^>]*>/g, " ")
            .replace(/\s+/g, " ")
            .trim();
          return {
            sent: false,
            provider: "gmail",
            errorDetail: `Gmail redirect HTTP ${followRes.status}: ${followTxt.slice(0, 80)}`,
          };
        }
      }

      if (initialRes.ok) return { sent: true, provider: "gmail" };
      const errTxt = await initialRes.text();
      const cleanErr = errTxt.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
      return {
        sent: false,
        provider: "gmail",
        errorDetail: `Gmail webhook HTTP ${initialRes.status}: ${cleanErr.slice(0, 80)}`,
      };
    } catch (err) {
      return {
        sent: false,
        provider: "gmail",
        errorDetail: err instanceof Error ? err.message : String(err),
      };
    }
  }

  // 2. Brevo API
  const brevoKey = env.BREVO_API_KEY?.trim();
  if (brevoKey) {
    try {
      const fromEmail = env.BREVO_FROM_EMAIL?.trim() || env.AUTHORIZER_EMAIL?.trim() || msg.to;
      const res = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          "api-key": brevoKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          sender: { name: "MapLocate", email: fromEmail },
          to: [{ email: msg.to, name: msg.toName || msg.to }],
          subject: msg.subject,
          htmlContent: msg.html,
          textContent: msg.text,
        }),
      });
      if (res.ok) return { sent: true, provider: "brevo" };
      const errTxt = await res.text();
      return {
        sent: false,
        provider: "brevo",
        errorDetail: `Brevo ${res.status}: ${errTxt.slice(0, 120)}`,
      };
    } catch (err) {
      return {
        sent: false,
        provider: "brevo",
        errorDetail: err instanceof Error ? err.message : String(err),
      };
    }
  }

  // 3. Resend API
  const resendKey = env.RESEND_API_KEY?.trim();
  if (resendKey) {
    try {
      const fromEmail = env.RESEND_FROM_EMAIL?.trim() || "MapLocate <onboarding@resend.dev>";
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [msg.to],
          subject: msg.subject,
          text: msg.text,
          html: msg.html,
        }),
      });
      if (res.ok) return { sent: true, provider: "resend" };
      const errTxt = await res.text();
      return {
        sent: false,
        provider: "resend",
        errorDetail: `Resend ${res.status}: ${errTxt.slice(0, 120)}`,
      };
    } catch (err) {
      return {
        sent: false,
        provider: "resend",
        errorDetail: err instanceof Error ? err.message : String(err),
      };
    }
  }

  return { sent: false };
}
