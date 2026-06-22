export const verificationTemplate = (link: string): string => `
  <div style="font-family:Arial,sans-serif;max-width:480px;margin:auto">
    <h2>Verify your email</h2>
    <p>Follow this link to verify your email address for City Needs.</p>
    <p>
      <a href="${link}" style="display:inline-block;padding:12px 20px;
         background:#0C2A63;color:#fff;text-decoration:none;border-radius:8px">
         Verify email
      </a>
    </p>
    <p>If you didn't request this, you can ignore this email.</p>
    <p>— The City Needs team</p>
  </div>`;

export const passwordResetTemplate = (link: string): string => `
  <div style="font-family:Arial,sans-serif;max-width:480px;margin:auto">
    <h2>Reset your password</h2>
    <p>Follow this link to reset your City Needs password.</p>
    <p>
      <a href="${link}" style="display:inline-block;padding:12px 20px;
         background:#0C2A63;color:#fff;text-decoration:none;border-radius:8px">
         Reset password
      </a>
    </p>
    <p>If you didn't request this, you can ignore this email.</p>
    <p>— The City Needs team</p>
  </div>`;
