import { AdminNeedMailData } from './mail.types';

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

export const passwordChangedTemplate = (changedAt: string, link?: string): string => `
  <div style="font-family:Arial,sans-serif;max-width:480px;margin:auto">
    <h2>Your password was changed</h2>
    <p>The password for your City Needs account was changed on ${changedAt}.</p>
    <p>If this was you, no further action is needed.</p>
    <p>If it wasn't you, restore access to your account right away${
      link ? ':' : ' by requesting a password reset from the sign-in screen of the City Needs app.'
    }</p>
    ${
      link
        ? `<p>
      <a href="${link}" style="display:inline-block;padding:12px 20px;
         background:#0C2A63;color:#fff;text-decoration:none;border-radius:8px">
         Reset password
      </a>
    </p>`
        : ''
    }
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

// Need description, username and city are user-supplied and land in an admin inbox as HTML.
const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const adminNeedRow = (label: string, value: string, monospace = false): string => `
    <tr>
      <td style="padding:8px 12px;border-bottom:1px solid #E5E7EB;color:#6B7280;
                 white-space:nowrap;vertical-align:top">${label}</td>
      <td style="padding:8px 12px;border-bottom:1px solid #E5E7EB;color:#111827${
        monospace ? ';font-family:Menlo,Consolas,monospace;font-size:13px' : ''
      }">${escapeHtml(value)}</td>
    </tr>`;

export const adminNewNeedTemplate = (need: AdminNeedMailData, link?: string): string => `
  <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto">
    <h2>New Need created</h2>
    <table style="width:100%;border-collapse:collapse;font-size:14px">
      ${adminNeedRow('Need ID', need.id, true)}
      ${adminNeedRow('Title', need.title)}
      ${adminNeedRow('Category', need.category)}
      ${adminNeedRow('City', need.city)}
      ${adminNeedRow('Date/time', need.createdAt)}
      ${adminNeedRow('User', need.user)}
      ${adminNeedRow('Matched businesses', need.matchedBusinesses)}
      ${adminNeedRow('Status', need.status)}
    </table>
    ${
      link
        ? `<p style="margin-top:24px">
      <a href="${link}" style="display:inline-block;padding:12px 20px;
         background:#0C2A63;color:#fff;text-decoration:none;border-radius:8px">
         Open in admin panel
      </a>
    </p>`
        : ''
    }
    <p style="color:#6B7280;font-size:12px">City Needs admin notification</p>
  </div>`;
