// Your branded "shared with you" and "access revoked" emails. Change the colors, logo and wording here.

const BRAND_NAME = process.env.BRAND_NAME || "Your Company";
const BRAND_COLOR = process.env.BRAND_COLOR || "#4f46e5";

// Everything that comes from ThoughtSpot is escaped before it goes into the HTML
const escape = (value: string = "") =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const layout = (body: string) => `
  <div style="background:#f4f4f7;padding:24px;font-family:Arial,sans-serif;color:#1f2937">
    <div style="max-width:720px;margin:auto;background:#ffffff;border-radius:8px;overflow:hidden">
      <div style="background:${BRAND_COLOR};color:#ffffff;padding:20px 24px;font-size:20px;font-weight:bold">${escape(BRAND_NAME)}</div>
      <div style="padding:24px">${body}</div>
      <div style="background:#f9fafb;color:#6b7280;font-size:12px;padding:16px 24px">Sent by ${escape(BRAND_NAME)}</div>
    </div>
  </div>`;

export interface SharedEmailObject {
  id: string;
  objectLabel: string;
  objectName?: string | null;
  access: "view" | "edit" | "revoked";
  objectLink?: string | null;
}

interface EmailFields {
  recipientName: string;
  sharerName: string;
  sharerEmail?: string;
  objects: SharedEmailObject[];
}

function renderObjectsTable(objects: SharedEmailObject[]) {
  const rows = [...objects]
    .sort((a, b) => a.objectLabel.localeCompare(b.objectLabel) || (a.objectName ?? "").localeCompare(b.objectName ?? ""))
    .map((object) => {
      const objectName = escape(object.objectName || "Name unavailable");
      const linkedName = object.objectLink
        ? `<a href="${escape(object.objectLink)}">${objectName}</a>`
        : objectName;
      const access = object.access === "revoked" ? "Revoked" : object.access === "edit" ? "Can edit" : "Can view";
      return `<tr>
        <td style="padding:10px;border-bottom:1px solid #e5e7eb">${escape(object.objectLabel)}</td>
        <td style="padding:10px;border-bottom:1px solid #e5e7eb">${linkedName}</td>
        <td style="padding:10px;border-bottom:1px solid #e5e7eb">${access}</td>
      </tr>`;
    })
    .join("");

  return `<table style="width:100%;border-collapse:collapse;text-align:left">
    <thead><tr>
      <th style="padding:10px;background:#f9fafb">Type</th>
      <th style="padding:10px;background:#f9fafb">Object</th>
      <th style="padding:10px;background:#f9fafb">Access</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table>`;
}

/** Builds one table row per shared object, including its access level. */
export function buildSharedEmail({ recipientName, sharerName, objects }: EmailFields) {
  const subject =
    objects.length === 1
      ? `${sharerName} shared ${objects[0].objectLabel} with you`
      : `${sharerName} shared ${objects.length} objects with you`;
  const html = layout(`
    <p>Hi ${escape(recipientName) || "there"},</p>
    <p><strong>${escape(sharerName)}</strong> shared these items with you:</p>
    ${renderObjectsTable(objects)}`);
  return { subject, html };
}

/** Builds one table row per object whose access was revoked. */
export function buildRevokedEmail({ recipientName, sharerName, sharerEmail, objects }: EmailFields) {
  const subject =
    objects.length === 1
      ? `Your access to ${objects[0].objectLabel} has been revoked`
      : `Your access to ${objects.length} objects has been revoked`;
  const html = layout(`
    <p>Hi ${escape(recipientName) || "there"},</p>
    <p><strong>${escape(sharerName)}</strong> revoked your access to these items:</p>
    ${renderObjectsTable(objects)}
    <p>If you still need access, contact ${escape(sharerName)}${sharerEmail ? ` (${escape(sharerEmail)})` : ""}.</p>`);
  return { subject, html };
}
