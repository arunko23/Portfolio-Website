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
import { hasEmailProvider, sendEmail } from "../_shared/email";

const RESET_CODE_TTL_MS = 30 * 60 * 1000; // 30 minutes

async function sendResetEmail(
  env: AuthEnv,
  toEmail: string,
  userName: string,
  code: string
) {
  const subject = "MapLocate Password Reset Code";
  const text =
    `Hello ${userName},\n\nYour MapLocate password reset code is: ${code}\n\n` +
    `This code expires in 30 minutes. If you did not request this, you can ignore this email.`;
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:20px;border:1px solid #dadce0;border-radius:10px;">
      <h2 style="color:#1a73e8;margin:0 0 12px;">MapLocate Password Reset</h2>
      <p style="color:#3c4043;font-size:14px;">Hello ${userName},</p>
      <p style="color:#3c4043;font-size:14px;">Use this 6-digit code to reset your password (expires in 30 minutes):</p>
      <div style="background:#f1f3f4;border-radius:8px;padding:14px;text-align:center;font-size:28px;font-weight:700;letter-spacing:6px;color:#202124;margin:16px 0;">
        ${code}
      </div>
      <p style="color:#5f6368;font-size:12px;">If you did not request a password reset, you can safely ignore this message.</p>
    </div>
  `;
  return sendEmail(env, {
    to: toEmail,
    toName: userName,
    subject,
    text,
    html,
    extraPayload: { code },
  });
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
      const canEmailReset = hasEmailProvider(env);
      return jsonResponse({
        exists: true,
        hasSecurityQuestion: Boolean(user.security_question && user.security_answer_hash),
        securityQuestion: user.security_question || null,
        canEmailReset,
      });
    }

    if (!user) {
      return errorResponse("No account found for that email", 404);
    }

    if (action === "request-reset") {
      const code = generateSixDigitCode();
      const expiresAt = new Date(Date.now() + RESET_CODE_TTL_MS).toISOString();

      await env.DB.prepare(
        "UPDATE users SET reset_token = ?, reset_token_expires_at = ?, reset_requested = 1 WHERE id = ?"
      )
        .bind(code, expiresAt, user.id)
        .run();

      const emailResult = await sendResetEmail(env, user.email, user.name, code);
      if (emailResult.sent) {
        return jsonResponse({
          success: true,
          emailed: true,
          provider: emailResult.provider,
          message: `6-digit reset code sent to ${user.email}. Check your inbox (and spam folder).`,
        });
      }

      const detail = emailResult.errorDetail
        ? `Email provider failed (${emailResult.errorDetail}). `
        : "Email delivery is not configured on the server yet. ";

      return jsonResponse({
        success: true,
        emailed: false,
        message: `${detail}Your reset request has been queued at /fleet so the Approver can give you a 6-digit code, or you can reset immediately using your security question above.`,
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
