import { RequestHandler } from "express";
import nodemailer from "nodemailer";
import { writeFileSync } from "fs";
import { THOUGHTSPOT_HOST } from "../constants";
import { buildSharedEmail, buildRevokedEmail } from "../email-template";
import { fetchPermissionsBeforeShare, resolveEmailRecipients } from "../share-rules";
import { normalizeObjectType } from "../thoughtspot-api";

// Your own mail server, e.g. smtps://user:password@smtp.yourcompany.com:465
const mailer = process.env.SMTP_URL ? nodemailer.createTransport(process.env.SMTP_URL) : null;
const MAIL_FROM = process.env.MAIL_FROM || "Acme Analytics <share@example.com>";

// Link in the "shared with you" email, per object type
const OBJECT_LINK_PATHS: Record<string, (objectId: string) => string> = {
  LIVEBOARD: (objectId) => `/#/pinboard/${objectId}`,
  ANSWER: (objectId) => `/#/saved-answer/${objectId}`,
  FOLDER: (objectId) => `/#/collections/${objectId}`, // FOLDER = Collection
};

/**
 * STEP 1 — POST /api/share-precheck
 * Called by the page while the Share request is held, so ThoughtSpot hasn't saved it yet.
 * Body:     the Share request's variables { objects, permissions } + orgId
 * Response: { objectId, permissionsBefore: { principalId: permission } }
 *           (permissionsBefore = null if it failed; the share still goes through)
 */
export const sharePrecheck: RequestHandler = async (req, res) => {
  const { objects, permissions, orgId } = req.body || {};
  const sharedObject = objects?.[0];
  try {
    const permissionsBefore = await fetchPermissionsBeforeShare({
      objectId: sharedObject.id,
      principalIds: (permissions || []).map((permission: { entityId: string }) => permission.entityId),
      orgId,
    });
    res.json({ objectId: sharedObject.id, permissionsBefore });
  } catch (error: any) {
    console.error("[share] precheck failed:", error.message);
    res.json({ objectId: sharedObject?.id, permissionsBefore: null });
  }
};

/**
 * STEP 2 — POST /api/share-notify
 * Called by the page on EmbedEvent.Share "end", after ThoughtSpot saved the share.
 * Models and tables send no EmbedEvent.Share, so for them the page builds the same body
 * from the intercepted request and sets verifyAfterShare.
 * Body:     the Share event payload { object, actor, recipients } + orgId + permissionsBefore
 *           (+ verifyAfterShare)
 * Response: { sharedEmails: [emails], revokedEmails: [emails] }
 */
export const shareNotify: RequestHandler = async (req, res) => {
  const { object, actor, recipients, orgId, permissionsBefore, verifyAfterShare } = req.body || {};
  const sharedObject = object && { id: object.id, type: normalizeObjectType(object.type) };
  try {
    const { sharedRecipients, revokedRecipients, sharer, objectName, objectLabel } = await resolveEmailRecipients({
      sharedObject,
      actor,
      recipients,
      orgId,
      permissionsBefore,
      verifyAfterShare: Boolean(verifyAfterShare),
    });

    const commonEmailFields = {
      sharerName: sharer?.display_name || actor?.userName || "Someone",
      sharerEmail: sharer?.email ?? undefined,
      objectLabel,
      objectName,
    };
    const objectLinkPath = OBJECT_LINK_PATHS[sharedObject.type]?.(sharedObject.id);
    const objectLink = objectLinkPath ? `${THOUGHTSPOT_HOST}${objectLinkPath}` : null;

    // Send all emails; one failure does not stop the others
    const sharedEmails = await sendEmailToEach(sharedRecipients, (recipient) =>
      buildSharedEmail({
        ...commonEmailFields,
        recipientName: recipient.name,
        accessLevel: recipient.permission === "MODIFY" ? "edit" : "view",
        objectLink,
      }),
      commonEmailFields.sharerEmail,
    );
    const revokedEmails = await sendEmailToEach(revokedRecipients, (recipient) =>
      buildRevokedEmail({ ...commonEmailFields, recipientName: recipient.name }),
      commonEmailFields.sharerEmail,
    );

    res.json({ sharedEmails, revokedEmails });
  } catch (error: any) {
    console.error("[share] notify failed:", error);
    res.status(500).json({ error: error.message });
  }
};

/** Sends one email per recipient and returns the addresses that were sent. */
async function sendEmailToEach<T extends { email: string }>(
  recipients: T[],
  buildEmail: (recipient: T) => { subject: string; html: string },
  replyTo?: string,
) {
  const sendResults = await Promise.allSettled(
    recipients.map(async (recipient) => {
      const { subject, html } = buildEmail(recipient);
      if (!mailer) {
        // No SMTP_URL set: save the email so you can open it in a browser
        writeFileSync("email-preview.html", html);
        console.log(`SMTP_URL not set: saved the email for ${recipient.email} to email-preview.html`);
        return;
      }
      await mailer.sendMail({ from: MAIL_FROM, to: recipient.email, replyTo, subject, html });
    }),
  );
  return recipients
    .filter((recipient, index) => {
      const result = sendResults[index];
      if (result.status === "rejected") {
        console.error("[share] mail to", recipient.email, "failed:", result.reason);
        return false;
      }
      return true;
    })
    .map((recipient) => recipient.email);
}
