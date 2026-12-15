import { RequestHandler } from "express";
import nodemailer from "nodemailer";
import { writeFileSync } from "fs";
import { THOUGHTSPOT_HOST } from "../constants";
import { buildSharedEmail, buildRevokedEmail, SharedEmailObject } from "../email-template";
import { fetchPermissionsBeforeShare, PermissionsBefore, resolveEmailRecipients, ShareRecipient } from "../share-rules";
import { normalizeObjectType } from "../thoughtspot-api";

// Your own mail server, e.g. smtps://user:password@smtp.example.com:465
const mailer = process.env.SMTP_URL ? nodemailer.createTransport(process.env.SMTP_URL) : null;
const MAIL_FROM = process.env.MAIL_FROM || "Your Company <share@example.com>";

// Link in the "shared with you" email, per object type
const OBJECT_LINK_PATHS: Record<string, (objectId: string) => string> = {
  LIVEBOARD: (objectId) => `/#/pinboard/${objectId}`,
  ANSWER: (objectId) => `/#/saved-answer/${objectId}`,
  FOLDER: (objectId) => `/#/collections/${objectId}`, // FOLDER = Collection
};

interface ShareEventData {
  object: { id: string; type: string };
  actor?: { userId?: string; userName?: string };
  recipients: ShareRecipient[];
  permissionsBefore: PermissionsBefore;
}

interface RecipientEmail {
  email: string;
  name: string;
  objects: SharedEmailObject[];
  sharerName: string;
  sharerEmail?: string;
}

/**
 * STEP 1 — POST /api/share-precheck
 * Called by the page while the Share request is held, so ThoughtSpot hasn't saved it yet.
 * Body:     the Share request's variables { objects, permissions } + orgId
 * Response: { permissionsBeforeByObjectId: { [objectId]: { principalId: permission } } }
 */
export const sharePrecheck: RequestHandler = async (req, res) => {
  const { objects, permissions, orgId } = req.body || {};
  if (!Array.isArray(objects) || objects.length === 0 || !Array.isArray(permissions)) {
    return res.status(400).json({ error: "objects and permissions must be non-empty arrays" });
  }

  try {
    const principalIds = permissions
      .map((permission: { entityId?: string }) => permission.entityId)
      .filter((entityId: string | undefined): entityId is string => Boolean(entityId));
    const entries: [string, PermissionsBefore][] = [];
    for (const sharedObject of objects as { id?: string }[]) {
      if (!sharedObject?.id) throw new Error("Every shared object must have an id");
      const permissionsBefore = await fetchPermissionsBeforeShare({
        objectId: sharedObject.id,
        principalIds,
        orgId,
      });
      entries.push([sharedObject.id, permissionsBefore]);
    }
    res.json({ permissionsBeforeByObjectId: Object.fromEntries(entries) });
  } catch (error: any) {
    console.error("[share] precheck failed:", error.message);
    res.status(500).json({ error: "Could not read permissions before sharing" });
  }
};

/**
 * STEP 2 — POST /api/share-notify
 * Called by the page on EmbedEvent.Share "end", after ThoughtSpot saved the share.
 * Body:     { shares: ShareEventData[], orgId }
 * Response: { sharedEmails: [emails], revokedEmails: [emails] }
 */
export const shareNotify: RequestHandler = async (req, res) => {
  const { shares, orgId } = req.body || {};
  if (!Array.isArray(shares) || shares.length === 0) {
    return res.status(400).json({ error: "shares must be a non-empty array" });
  }

  try {
    const sharedByEmail = new Map<string, RecipientEmail>();
    const revokedByEmail = new Map<string, RecipientEmail>();

    for (const share of shares as ShareEventData[]) {
      if (!share?.object?.id || !Array.isArray(share.recipients)) {
        return res.status(400).json({ error: "Each share must include an object and recipients array" });
      }
      if (!share.permissionsBefore) {
        console.warn(`[share] skipping ${share.object.id}: before-share permissions are unavailable`);
        continue;
      }

      const sharedObject = { id: share.object.id, type: normalizeObjectType(share.object.type) };
      const { sharedRecipients, revokedRecipients, sharer, objectName, objectLabel } = await resolveEmailRecipients({
        sharedObject,
        actor: share.actor,
        recipients: share.recipients,
        orgId,
        permissionsBefore: share.permissionsBefore,
      });
      const objectLinkPath = OBJECT_LINK_PATHS[sharedObject.type]?.(sharedObject.id);
      const objectLink = objectLinkPath ? `${THOUGHTSPOT_HOST}${objectLinkPath}` : null;
      const sharerName = sharer?.display_name || share.actor?.userName || "Someone";
      const sharerEmail = sharer?.email ?? undefined;
      const emailObject = (access: SharedEmailObject["access"]): SharedEmailObject => ({
        id: sharedObject.id,
        objectLabel,
        objectName,
        access,
        objectLink: access === "revoked" ? null : objectLink,
      });

      for (const recipient of sharedRecipients) {
        addObjectToEmail(sharedByEmail, recipient.email, recipient.name, sharerName, sharerEmail, emailObject(
          recipient.permission === "MODIFY" ? "edit" : "view",
        ));
      }
      for (const recipient of revokedRecipients) {
        addObjectToEmail(revokedByEmail, recipient.email, recipient.name, sharerName, sharerEmail, emailObject("revoked"));
      }
    }

    // Send one grouped email per recipient; one failure does not stop the others.
    const sharedEmails = await sendEmailToEach([...sharedByEmail.values()], buildSharedEmail);
    const revokedEmails = await sendEmailToEach([...revokedByEmail.values()], buildRevokedEmail);

    res.json({ sharedEmails, revokedEmails });
  } catch (error: any) {
    console.error("[share] notify failed:", error);
    res.status(500).json({ error: error.message });
  }
};

function addObjectToEmail(
  recipients: Map<string, RecipientEmail>,
  email: string,
  name: string,
  sharerName: string,
  sharerEmail: string | undefined,
  object: SharedEmailObject,
) {
  const key = email.toLowerCase();
  let recipient = recipients.get(key);
  if (!recipient) {
    recipient = { email, name, objects: [], sharerName, sharerEmail };
    recipients.set(key, recipient);
  }
  const existingObject = recipient.objects.find((item) => item.id === object.id);
  if (existingObject) {
    Object.assign(existingObject, object);
  } else {
    recipient.objects.push(object);
  }
}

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
