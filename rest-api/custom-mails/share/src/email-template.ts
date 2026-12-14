// Your branded "shared with you" and "access revoked" emails. Change the colors, logo and wording here.

const BRAND_NAME = process.env.BRAND_NAME || "Acme Analytics";
const BRAND_COLOR = process.env.BRAND_COLOR || "#4f46e5";

// Everything that comes from ThoughtSpot is escaped before it goes into the HTML
const escape = (value: string = "") =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** e.g. 'the Liveboard "Sales"', or 'a Liveboard' / 'an Answer' when the name is unknown. */
function describeObject(objectLabel: string, objectName?: string | null) {
  const article = /^[aeiou]/i.test(objectLabel) ? "an" : "a";
  const objectDescription = objectName ? `the ${objectLabel} "${objectName}"` : `${article} ${objectLabel}`;
  return { objectLabel, objectDescription };
}

const layout = (body: string) => `
  <div style="background:#f4f4f7;padding:24px;font-family:Arial,sans-serif;color:#1f2937">
    <div style="max-width:600px;margin:auto;background:#ffffff;border-radius:8px;overflow:hidden">
      <div style="background:${BRAND_COLOR};color:#ffffff;padding:20px 24px;font-size:20px;font-weight:bold">${escape(BRAND_NAME)}</div>
      <div style="padding:24px">${body}</div>
      <div style="background:#f9fafb;color:#6b7280;font-size:12px;padding:16px 24px">Sent by ${escape(BRAND_NAME)}</div>
    </div>
  </div>`;

interface EmailFields {
  recipientName: string;
  sharerName: string;
  sharerEmail?: string;
  objectLabel: string; // "Liveboard", "Answer", "Collection", "Model", "Table", ...
  objectName?: string | null;
}

/** "X shared the Liveboard "Y" with you. You can view/edit it." + link */
export function buildSharedEmail({
  recipientName,
  sharerName,
  objectLabel: label,
  objectName,
  accessLevel,
  objectLink,
}: EmailFields & { accessLevel: "view" | "edit"; objectLink?: string | null }) {
  const { objectLabel, objectDescription } = describeObject(label, objectName);
  const subject = `${sharerName} shared ${objectDescription} with you`;
  const html = layout(`
        <p>Hi ${escape(recipientName) || "there"},</p>
        <p><strong>${escape(sharerName)}</strong> shared ${escape(objectDescription)} with you. You can <strong>${accessLevel}</strong> it.</p>
        ${
          objectLink
            ? `<p style="margin:24px 0">
          <a href="${escape(objectLink)}" style="background:${BRAND_COLOR};color:#ffffff;padding:12px 20px;border-radius:6px;text-decoration:none">Open ${escape(objectLabel)}</a>
        </p>`
            : ""
        }`);
  return { subject, html };
}

/** "Your access to the Liveboard "Y" has been revoked" (no link: they can't open it) */
export function buildRevokedEmail({ recipientName, sharerName, sharerEmail, objectLabel, objectName }: EmailFields) {
  const { objectDescription } = describeObject(objectLabel, objectName);
  const subject = `Your access to ${objectDescription} has been revoked`;
  const html = layout(`
        <p>Hi ${escape(recipientName) || "there"},</p>
        <p><strong>${escape(sharerName)}</strong> revoked your access to ${escape(objectDescription)}.</p>
        <p>If you still need it, contact ${escape(sharerName)}${sharerEmail ? ` (${escape(sharerEmail)})` : ""}.</p>`);
  return { subject, html };
}
