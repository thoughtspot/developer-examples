// The 4 ThoughtSpot REST APIs this example uses, one function each.
//
//   fetchEffectivePermissions  POST /security/metadata/fetch-permissions
//   fetchGroupMemberIds        POST /groups/search
//   fetchUser                  POST /users/search
//   fetchObjectName            POST /metadata/search
//
// Every call runs as the service user from .env (THOUGHTSPOT_USERNAME), in the org the
// sharer is signed in to.
import { THOUGHTSPOT_USERNAME } from "./constants";
import { getAuthenticatedClient } from "./thoughtspot-clients/authenticated-client";

export type OrgId = number | null | undefined;
export type Permission = "READ_ONLY" | "MODIFY" | "NO_ACCESS";

const client = (orgId: OrgId) => getAuthenticatedClient(THOUGHTSPOT_USERNAME, orgId);
const orgFilter = (orgId: OrgId) => (orgId != null ? { org_identifiers: [String(orgId)] } : {});

// Share object type -> metadata/search type
const METADATA_SEARCH_TYPES: Record<string, string> = {
  LIVEBOARD: "LIVEBOARD",
  ANSWER: "ANSWER",
  FOLDER: "COLLECTION",
  LOGICAL_TABLE: "LOGICAL_TABLE", // Models and tables
};

/**
 * The Share request names objects PINBOARD_ANSWER_BOOK / QUESTION_ANSWER_BOOK, while
 * EmbedEvent.Share names them LIVEBOARD / ANSWER. Other types (FOLDER, LOGICAL_TABLE)
 * are the same in both. This turns either name into the EmbedEvent.Share one.
 */
export function normalizeObjectType(type: string) {
  return ({ PINBOARD_ANSWER_BOOK: "LIVEBOARD", QUESTION_ANSWER_BOOK: "ANSWER" } as Record<string, string>)[type] ?? type;
}

// How each object type is called in the email
const OBJECT_TYPE_LABELS: Record<string, string> = { LIVEBOARD: "Liveboard", ANSWER: "Answer", FOLDER: "Collection" };

/**
 * Who has access to an object right now.
 * "Effective" = access from any source (shared directly, through a group, ...).
 *
 * Returns Map(principalId -> "READ_ONLY" | "MODIFY"); ids with no access are
 * missing from the map. Returns null if the API call failed.
 */
export async function fetchEffectivePermissions({
  objectId,
  principalIds,
  orgId,
}: {
  objectId: string;
  principalIds: string[];
  orgId: OrgId;
}): Promise<Map<string, Permission> | null> {
  if (!principalIds?.length) return new Map();
  try {
    // Only the id: ThoughtSpot works out the type itself, for every kind of object
    const response: any = await client(orgId).fetchPermissionsOnMetadata({
      metadata: [{ identifier: objectId }],
      principals: principalIds.map((principalId) => ({ identifier: principalId })),
      permission_type: "EFFECTIVE",
    });
    // response: metadata_permission_details[].principal_permission_info[].principal_permissions[]
    const permissionByPrincipalId = new Map<string, Permission>();
    for (const objectDetail of response?.metadata_permission_details ?? []) {
      for (const principalTypeGroup of objectDetail.principal_permission_info ?? []) {
        for (const principalPermission of principalTypeGroup.principal_permissions ?? []) {
          permissionByPrincipalId.set(principalPermission.principal_id, principalPermission.permission);
        }
      }
    }
    return permissionByPrincipalId;
  } catch (error: any) {
    console.warn("[share] fetch-permissions failed:", error.message);
    return null;
  }
}

/**
 * The user ids in a group.
 * groups/search returns only DIRECT members; members of nested groups come
 * through sub_groups, which stays empty while include_sub_groups is false.
 */
export async function fetchGroupMemberIds(
  groupId: string,
  orgId: OrgId,
  visitedGroupIds = new Set<string>(),
): Promise<string[]> {
  if (visitedGroupIds.has(groupId)) return []; // stops loops between groups
  visitedGroupIds.add(groupId);

  const [group] = await client(orgId).searchUserGroups({
    group_identifier: groupId,
    include_users: true,
    include_sub_groups: false,
    ...orgFilter(orgId),
  });
  if (!group) {
    console.warn("[share] group not found:", groupId);
    return [];
  }
  const memberUserIds = (group.users ?? []).map((user) => user.id!).filter(Boolean);
  if (memberUserIds.length === 0) {
    console.warn(`[share] group "${group.name}" has no users (empty, or THOUGHTSPOT_USERNAME is not an admin)`);
  }
  for (const subGroup of group.sub_groups ?? []) {
    memberUserIds.push(...(await fetchGroupMemberIds(subGroup.id!, orgId, visitedGroupIds)));
  }
  return memberUserIds;
}

/** One user's details (email, display_name, ...), or undefined if not found. */
export async function fetchUser(userId: string, orgId: OrgId) {
  const [user] = await client(orgId).searchUsers({ user_identifier: userId, ...orgFilter(orgId) });
  return user;
}

/**
 * The object's name and what to call it in the email, e.g.
 * { name: "(Sample) Sales Performance", label: "Liveboard" }. name is null if unknown.
 * A LOGICAL_TABLE is a "Model" when it is one (subtype WORKSHEET), otherwise a "Table".
 */
export async function fetchObjectInfo(sharedObject: { id: string; type: string }, orgId: OrgId) {
  const type = normalizeObjectType(sharedObject.type);
  let label = OBJECT_TYPE_LABELS[type] ?? (type === "LOGICAL_TABLE" ? "Table" : "object");
  const metadataType = METADATA_SEARCH_TYPES[type];
  if (!metadataType) return { name: null, label };
  try {
    const [result] = await client(orgId).searchMetadata({
      metadata: [{ identifier: sharedObject.id, type: metadataType as any }],
    });
    if (type === "LOGICAL_TABLE" && result?.metadata_header?.type === "WORKSHEET") label = "Model";
    return { name: (result?.metadata_name as string | undefined) ?? null, label };
  } catch (error: any) {
    console.warn("[share] object name lookup failed:", error.message);
    return { name: null, label };
  }
}
