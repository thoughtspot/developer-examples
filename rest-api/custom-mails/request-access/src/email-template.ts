// Your branded "request access" email. Change the colors, logo and wording here.

const BRAND_NAME = process.env.BRAND_NAME || "Acme Analytics";
const BRAND_COLOR = process.env.BRAND_COLOR || "#4f46e5";

// Everything that comes from a request is escaped before it goes into the HTML
const escape = (value: string = "") =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export interface AccessRequest {
  requesterName: string;
  requesterEmail?: string;
  level: "view" | "edit";
  ownerName: string;
  objectName: string;
  objectUrl: string;
  message?: string;
}

export function buildRequestAccessEmail({ requesterName, requesterEmail, level, ownerName, objectName, objectUrl, message }: AccessRequest) {
  const subject = `${BRAND_NAME}: ${requesterName} requested ${level} access to ${objectName}`;

  const html = `
  <div style="background:#f4f4f7;padding:24px;font-family:Arial,sans-serif;color:#1f2937">
    <div style="max-width:600px;margin:auto;background:#ffffff;border-radius:8px;overflow:hidden">
      <div style="background:${BRAND_COLOR};color:#ffffff;padding:20px 24px;font-size:20px;font-weight:bold">${escape(BRAND_NAME)}</div>
      <div style="padding:24px">
        <p>Hi ${escape(ownerName) || "there"},</p>
        <p><strong>${escape(requesterName)}</strong>${requesterEmail ? ` (${escape(requesterEmail)})` : ""} is asking for <strong>${level}</strong> access to <strong>${escape(objectName)}</strong>.</p>
        ${message ? `<div style="border-left:4px solid ${BRAND_COLOR};background:#f9fafb;padding:12px 16px">${escape(message)}</div>` : ""}
        <p style="margin:24px 0">
          <a href="${escape(objectUrl)}" style="background:${BRAND_COLOR};color:#ffffff;padding:12px 20px;border-radius:6px;text-decoration:none">Review and share</a>
        </p>
      </div>
      <div style="background:#f9fafb;color:#6b7280;font-size:12px;padding:16px 24px">Sent by ${escape(BRAND_NAME)}</div>
    </div>
  </div>`;

  return { subject, html };
}
