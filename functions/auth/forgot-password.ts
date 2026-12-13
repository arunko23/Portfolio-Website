import {
  AuthEnv,
  errorResponse,
  generateSixDigitCode,
  hashSecret,
  jsonResponse,
  normalizeEmail,
  UserRow,
  verifySecret,
} from "../_shared/auth";
import { ensureAppTables } from "../_shared/db";

const RESET_CODE_TTL_MS = 30 * 60 * 1000; // 30 minutes

async function sendResetEmailIfConfigured(
  env: AuthEnv,
  toEmail: string,
  userName: string,
  code: string
): Promise<boolean> {
  const apiKey = env.RESEND_API_KEY?.trim();
  const fromEmail = env.RESEND_FROM_EMAIL?.trim() || "MapLocate <onboarding@resend.dev>";
  if (!apiKey) return false;

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [toEmail],
        subject: "MapLocate Password Reset Code",
        text: `Hello ${userName},\n\nYour MapLocate password reset code is: ${code}\n\nThis code expires in 30 minutes.`,
      }),
    });
    return res.ok;
  } catch (err) {
    console.error("Resend email failed:", err);
    return false;
  }
}

export const onRequestPost: PagesFunction<AuthEnv> = async (context) => {
  const { request, env } = context;

  try {
    await ensureAppTables(env.DB);
    const body = (await request.json()) as {
      action?: "lookup" | "verify-question" | "request-reset" | "reset-with-code";
      email?: string;
      security_answer?: string;
      reset_code?: string;
      new_password?: string;
    };

    const action = body.action || "lookup";
    const email = normalizeEmail(body.email || "");
    if (!email || !email.includes("@")) {
      return errorResponse("Please enter a valid email address", 400);
    }

    const user = await env.DB.prepare("SELECT * FROM users WHERE email = ?")
      .bind(email)
      .first<UserRow>();

    if (action === "lookup") {
      if (!user) {
        return errorResponse("No account found for that email", 404);
      }
      return jsonResponse({
        exists: true,
        hasSecurityQuestion: Boolean(user.security_question && user.security_answer_hash),
        securityQuestion: user.security_question || null,
        canEmailReset: Boolean(env.RESEND_API_KEY?.trim()),
      });
    }

    if (!user) {
      return errorResponse("No account found for that email", 404);
    }

    if (action === "request-reset") {
      const hasEmailService = Boolean(env.RESEND_API_KEY?.trim());
      if (hasEmailService) {
        const code = generateSixDigitCode();
        const expiresAt = new Date(Date.now() + RESET_CODE_TTL_MS).toISOString();
        await env.DB.prepare(
          "UPDATE users SET reset_token = ?, reset_token_expires_at = ?, reset_requested = 1 WHERE id = ?"
        )
          .bind(code, expiresAt, user.id)
          .run();

        const sent = await sendResetEmailIfConfigured(env, user.email, user.name, code);
        if (sent) {
          return jsonResponse({
            success: true,
            emailed: true,
            message: "A 6-digit reset code was sent to your email.",
          });
        }
      }

      // Mark reset_requested so the Authorizer can issue a 6-digit reset code from the Authorizer panel
      await env.DB.prepare("UPDATE users SET reset_requested = 1 WHERE id = ?")
        .bind(user.id)
        .run();

      return jsonResponse({
        success: true,
        emailed: false,
        message: "Reset request sent to the Authorizer. Ask the Authorizer for your 6-digit reset code, or use your security question.",
      });
    }

    const newPassword = String(body.new_password || "");
    if (newPassword.length < 6) {
      return errorResponse("New password must be at least 6 characters", 400);
    }

    if (action === "verify-question") {
      const answer = String(body.security_answer || "").trim().toLowerCase();
      if (!answer || !user.security_answer_hash || !user.security_answer_salt) {
        return errorResponse("Security question is not configured for this account", 400);
      }
      const ok = await verifySecret(answer, user.security_answer_hash, user.security_answer_salt);
      if (!ok) {
        return errorResponse("Incorrect security answer", 403);
      }
    } else if (action === "reset-with-code") {
      const code = String(body.reset_code || "").trim();
      if (!code || !user.reset_token || user.reset_token !== code) {
        return errorResponse("Invalid reset code", 403);
      }
      if (!user.reset_token_expires_at || Date.parse(user.reset_token_expires_at) <= Date.now()) {
        return errorResponse("Reset code has expired. Request a new code.", 403);
      }
    } else {
      return errorResponse("Invalid action", 400);
    }

    const updatedPass = await hashSecret(newPassword);
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE users
         SET password_hash = ?, password_salt = ?, reset_token = NULL, reset_token_expires_at = NULL, reset_requested = 0
         WHERE id = ?`
      ).bind(updatedPass.hash, updatedPass.salt, user.id),
      // Invalidate active sessions after password reset
      env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id),
    ]);

    return jsonResponse({
      success: true,
      message: "Password updated successfully. You can now sign in with your new password.",
    });
  } catch (error) {
    console.error("forgot-password error:", error);
    return errorResponse("Failed to process password reset", 500);
  }
};
