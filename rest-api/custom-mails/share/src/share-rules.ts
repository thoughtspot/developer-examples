// Decides WHO gets an email. No HTTP here, only the rules.
//
// The rule (same idea ThoughtSpot uses for its own share emails):
//   permission same as before the share  -> no email
//   new / upgraded / downgraded access   -> "shared with you" email
//   access removed (now NO_ACCESS)       -> "access revoked" email,
//                                           unless they still have access another way
import {
  fetchEffectivePermissions,
  fetchGroupMemberIds,
  fetchUser,
  fetchObjectInfo,
  OrgId,
  Permission,
} from "./thoughtspot-api";

const NO_ACCESS = "NO_ACCESS";
const MODIFY = "MODIFY";
const USER_PRINCIPAL_TYPE = "USER";
// The Share event sends groups as "GROUP" (USER_GROUP accepted just in case).
const GROUP_PRINCIPAL_TYPES = new Set(["GROUP", "USER_GROUP"]);

export interface SharedObject {
  id: string;
  type: string;
}
export interface ShareRecipient {
  id: string;
  type: string;
  name?: string;
  permission: Permission;
}
export type PermissionsBefore = Record<string, Permission> | null;

/**
 * STEP 1 — runs while the Share request is held, so these are the OLD permissions.
 * Returns { principalId: "READ_ONLY" | "MODIFY" | "NO_ACCESS" }, or null on failure.
 */
export async function fetchPermissionsBeforeShare({
  objectId,
  principalIds,
  orgId,
}: {
  objectId: string;
  principalIds: string[];
  orgId: OrgId;
}): Promise<PermissionsBefore> {
  const permissionByPrincipalId = await fetchEffectivePermissions({ objectId, principalIds, orgId });
  if (!permissionByPrincipalId) return null;
  return Object.fromEntries(
    principalIds.map((principalId) => [principalId, permissionByPrincipalId.get(principalId) || NO_ACCESS]),
  );
}

/**
 * STEP 2 — runs after the share was saved (EmbedEvent.Share "end").
 *
 * Input:  the Share event payload (sharedObject, actor, recipients) + permissionsBefore from step 1.
 * Output: sharedRecipients  [{ email, name, permission }]  -> "shared with you"
 *         revokedRecipients [{ email, name }]              -> "access revoked"
 *         sharer, objectName                               -> used in the email text
 */
export async function resolveEmailRecipients({
  sharedObject,
  actor,
  recipients,
  orgId,
  permissionsBefore,
  verifyAfterShare = false,
}: {
  sharedObject: SharedObject;
  actor?: { userId?: string; userName?: string };
  recipients: ShareRecipient[];
  orgId: OrgId;
  permissionsBefore: PermissionsBefore;
  // true when there was no EmbedEvent.Share: read the real access after the share
  verifyAfterShare?: boolean;
}) {
  const sharerId = actor?.userId;
  if (verifyAfterShare) {
    recipients = await withPermissionsAfterShare(recipients, sharedObject, orgId, permissionsBefore);
  }

  // a) keep only recipients whose permission changed (never the sharer)
  const { grantedRecipients, revokedPrincipals } = splitChangedRecipients(recipients, sharerId, permissionsBefore);

  // b) groups -> their users; each user gets one permission (MODIFY wins)
  const grantedPermissionByUserId = new Map<string, Permission>();
  for (const recipient of grantedRecipients) {
    for (const userId of await resolveUserIds(recipient, orgId)) {
      if (grantedPermissionByUserId.get(userId) !== MODIFY) {
        grantedPermissionByUserId.set(userId, recipient.permission);
      }
    }
  }
  const revokedUserIds = new Set<string>();
  for (const recipient of revokedPrincipals) {
    for (const userId of await resolveUserIds(recipient, orgId)) {
      // still granted in this same share -> not revoked
      if (!grantedPermissionByUserId.has(userId)) revokedUserIds.add(userId);
    }
  }
  if (sharerId) {
    grantedPermissionByUserId.delete(sharerId);
    revokedUserIds.delete(sharerId);
  }

  // c) no "revoked" email for anyone who still has access another way
  await removeUsersWhoStillHaveAccess(revokedUserIds, sharedObject, orgId);

  // d) look up emails, the sharer and the object name
  const [grantedUsers, revokedUsers, sharer, objectInfo] = await Promise.all([
    Promise.all([...grantedPermissionByUserId.keys()].map((userId) => fetchUser(userId, orgId))),
    Promise.all([...revokedUserIds].map((userId) => fetchUser(userId, orgId))),
    sharerId ? fetchUser(sharerId, orgId) : undefined,
    fetchObjectInfo(sharedObject, orgId),
  ]);

  const sharedRecipients = grantedUsers.filter(hasEmail).map((user) => ({
    email: user.email!,
    name: getDisplayName(user),
    permission: grantedPermissionByUserId.get(user.id)!,
  }));
  const revokedRecipients = revokedUsers.filter(hasEmail).map((user) => ({
    email: user.email!,
    name: getDisplayName(user),
  }));

  return { sharedRecipients, revokedRecipients, sharer, objectName: objectInfo.name, objectLabel: objectInfo.label };
}

// ---- helpers ----------------------------------------------------------------

const AFTER_SHARE_CHECKS = 3;
const AFTER_SHARE_CHECK_INTERVAL_MS = 2000;

/**
 * For shares without EmbedEvent.Share we don't know if the share was saved, so instead of
 * the permission the user picked, use the access each recipient really has now. If the
 * share failed, nothing changed and no one is emailed. The share may still be saving, so
 * check again a few times until some access differs from before.
 */
async function withPermissionsAfterShare(
  recipients: ShareRecipient[],
  sharedObject: SharedObject,
  orgId: OrgId,
  permissionsBefore: PermissionsBefore,
): Promise<ShareRecipient[]> {
  let checked = recipients;
  for (let attempt = 1; attempt <= AFTER_SHARE_CHECKS; attempt++) {
    const permissionsAfter = await fetchEffectivePermissions({
      objectId: sharedObject.id,
      principalIds: recipients.map((recipient) => recipient.id),
      orgId,
    });
    if (!permissionsAfter) return recipients; // check failed: trust what the user picked
    checked = recipients.map((recipient) => ({
      ...recipient,
      permission: permissionsAfter.get(recipient.id) || NO_ACCESS,
    }));
    const anyChanged =
      !permissionsBefore ||
      checked.some((recipient) => (permissionsBefore[recipient.id] || NO_ACCESS) !== recipient.permission);
    if (anyChanged || attempt === AFTER_SHARE_CHECKS) break;
    await new Promise((resolve) => setTimeout(resolve, AFTER_SHARE_CHECK_INTERVAL_MS));
  }
  return checked;
}

/**
 * Compares each recipient's permission now (from the Share event) with
 * before (from step 1). Returns the changed ones, split into granted / revoked.
 * If `permissionsBefore` is missing (step 1 failed), every recipient counts as changed.
 */
function splitChangedRecipients(
  recipients: ShareRecipient[],
  sharerId: string | undefined,
  permissionsBefore: PermissionsBefore,
) {
  const grantedRecipients: ShareRecipient[] = [];
  const revokedPrincipals: ShareRecipient[] = [];
  for (const recipient of recipients || []) {
    if (recipient.id === sharerId) continue;
    const permissionAfter = recipient.permission;
    const isChanged = !permissionsBefore || (permissionsBefore[recipient.id] || NO_ACCESS) !== permissionAfter;
    if (!isChanged) continue;
    (permissionAfter === NO_ACCESS ? revokedPrincipals : grantedRecipients).push(recipient);
  }
  return { grantedRecipients, revokedPrincipals };
}

/** A USER recipient is itself; a GROUP recipient becomes its member ids. */
async function resolveUserIds(recipient: ShareRecipient, orgId: OrgId): Promise<string[]> {
  if (recipient.type === USER_PRINCIPAL_TYPE) return [recipient.id];
  // For a group, everyone in it gets the email
  if (GROUP_PRINCIPAL_TYPES.has(recipient.type)) return fetchGroupMemberIds(recipient.id, orgId);
  // No type (shares without EmbedEvent.Share): a user if one has this id, otherwise a group
  if (!recipient.type) {
    if (await fetchUser(recipient.id, orgId).catch(() => undefined)) return [recipient.id];
    return fetchGroupMemberIds(recipient.id, orgId).catch(() => []);
  }
  console.warn("[share] unknown recipient type, skipping:", recipient.type);
  return [];
}

/** Checks access AFTER the share and drops users who can still open the object. */
async function removeUsersWhoStillHaveAccess(userIds: Set<string>, sharedObject: SharedObject, orgId: OrgId) {
  if (userIds.size === 0) return;
  const permissionsAfter = await fetchEffectivePermissions({
    objectId: sharedObject.id,
    principalIds: [...userIds],
    orgId,
  });
  if (!permissionsAfter) return; // check failed: send the revoked emails anyway
  for (const userId of [...userIds]) {
    const permissionAfter = permissionsAfter.get(userId);
    if (permissionAfter && permissionAfter !== NO_ACCESS) userIds.delete(userId);
  }
}

/** Users without an email address cannot be notified. */
function hasEmail<T extends { email?: string | null; name?: string }>(user: T | undefined): user is T {
  if (!user) return false;
  if (!user.email) console.warn("[share] no email, skipping:", user.name);
  return Boolean(user.email);
}

function getDisplayName(user: { display_name?: string | null; name?: string }) {
  return user.display_name || user.name || "";
}
