import { RequestHandler } from "express";
import nodemailer from "nodemailer";
import { writeFileSync } from "fs";
import { THOUGHTSPOT_HOST, THOUGHTSPOT_USERNAME } from "../constants";
import { buildRequestAccessEmail } from "../email-template";
import { getAuthenticatedClient } from "../thoughtspot-clients/authenticated-client";

// Your own mail server, e.g. smtps://user:password@smtp.yourcompany.com:465
const mailer = process.env.SMTP_URL ? nodemailer.createTransport(process.env.SMTP_URL) : null;
const MAIL_FROM = process.env.MAIL_FROM || "Acme Analytics <access@example.com>";

// The object type in the Request access call, mapped to the REST API metadata type
const TYPE_MAP: Record<string, "LIVEBOARD" | "ANSWER"> = {
  PINBOARD_ANSWER_BOOK: "LIVEBOARD",
  QUESTION_ANSWER_BOOK: "ANSWER",
};

/**
 * POST /api/request-access  { userId, objectId, objectType, accessType, message, orgId }
 *
 * The page calls this with the variables of the Request access call it intercepted.
 * We find the object's owner and the requester with the SDK, send our own email to
 * the owner, and return the addresses we emailed. The page shows them in
 * ThoughtSpot's confirmation dialog.
 */
export const requestAccess: RequestHandler = async (req, res) => {
  try {
    const { userId, objectId, objectType, accessType, message, orgId } = req.body || {};
    const type = TYPE_MAP[objectType];
    if (!objectId || !userId || !type) {
      res.status(400).json({ error: "userId, objectId and a supported objectType are required", emails: [] });
      return;
    }

    // The requester can't see the object, so look it up as the service user from .env,
    // in the org the requester is signed in to
    const client = getAuthenticatedClient(THOUGHTSPOT_USERNAME, orgId);
    const orgFilter = orgId != null ? { org_identifiers: [String(orgId)] } : {};

    // 1. Find the object and its owner (author)
    const [object] = await client.searchMetadata({ metadata: [{ identifier: objectId, type }] });
    const authorId = object?.metadata_header?.author;
    if (!authorId) {
      // Search only returns what the user can see. Use an admin, or a user that can see all content.
      throw new Error(
        `${type} ${objectId} not found as ${THOUGHTSPOT_USERNAME} in org ${orgId ?? "(default)"}. ` +
          `Set THOUGHTSPOT_USERNAME to a user that can see it, such as an admin.`,
      );
    }

    // 2. Find the owner's email, and who is asking
    const [[owner], [requester]] = await Promise.all([
      client.searchUsers({ user_identifier: authorId, ...orgFilter }),
      client.searchUsers({ user_identifier: userId, ...orgFilter }),
    ]);
    if (!owner?.email) {
      console.warn("The owner has no email:", owner?.name);
      res.json({ emails: [] });
      return;
    }

    // 3. Build and send our own branded email. The link opens the share dialog for Liveboards.
    const { subject, html } = buildRequestAccessEmail({
      requesterName: requester?.display_name || requester?.name || userId,
      requesterEmail: requester?.email ?? undefined,
      ownerName: owner.display_name,
      objectName: object.metadata_name ?? objectId,
      objectUrl:
        type === "LIVEBOARD"
          ? `${THOUGHTSPOT_HOST}/#/pinboard/${objectId}?openShareDialog=true`
          : `${THOUGHTSPOT_HOST}/#/saved-answer/${objectId}?openShareDialog=true`,
      level: accessType === "MODIFY" ? "edit" : "view",
      message,
    });

    if (mailer) {
      await mailer.sendMail({ from: MAIL_FROM, to: owner.email, replyTo: requester?.email ?? undefined, subject, html });
      console.log(`Sent "${subject}" to ${owner.email}`);
    } else {
      // No SMTP_URL set: save the email so you can open it in a browser
      writeFileSync("email-preview.html", html);
      console.log(`SMTP_URL not set: saved the email for ${owner.email} to email-preview.html`);
    }

    // Shown in ThoughtSpot's confirmation dialog
    res.json({ emails: [owner.email] });
  } catch (error: any) {
    console.error(error);
    // Still answer with a list, so the dialog in the page doesn't hang
    res.json({ emails: [] });
  }
};
