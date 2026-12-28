export class ApiError extends Error {
  constructor(
    public status: number,
    public body: unknown,
  ) {
    super(`HTTP ${status}`);
  }
}

let token: Promise<string> | undefined;

const getAuthToken = async (): Promise<string> => {
  const res = await fetch("/token");
  if (!res.ok) throw new ApiError(res.status, await res.text());
  return (await res.json()).token;
};

const bearer = () =>
  (token ??= getAuthToken().catch((err) => {
    token = undefined;
    throw err;
  }));

export async function post<T>(path: string, body: unknown, retry = true): Promise<T> {
  const res = await fetch(`/api/rest/2.0${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${await bearer()}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(body),
  });
  if (res.status === 401 && retry) {
    token = undefined;
    return post(path, body, false);
  }
  const text = await res.text();
  let json: unknown = text;
  try {
    json = text ? JSON.parse(text) : null;
  } catch { /* plain text response */ }
  if (!res.ok) throw new ApiError(res.status, json);
  return json as T;
}

export interface DataSource {
  id: string;
  name: string;
  type: string;
}

export async function listDataSources(): Promise<DataSource[]> {
  const rows = await post<Record<string, unknown>[]>("/metadata/search", {
    metadata: [{ type: "LOGICAL_TABLE" }],
    record_size: 500,
    sort_options: { field_name: "NAME", order: "ASC" },
  });
  return rows.map((r) => ({
    id: r.metadata_id as string,
    name: r.metadata_name as string,
    type: typeLabel(r.metadata_header as Record<string, string> ?? {}),
  }));
}

const TYPE_LABELS: Record<string, string> = {
  ONE_TO_ONE_LOGICAL: "Table",
  AGGR_WORKSHEET: "View",
  SQL_VIEW: "SQL view",
  USER_DEFINED: "Uploaded table",
};

const typeLabel = ({ type = "", worksheetVersion }: { type?: string; worksheetVersion?: string }) =>
  type === "WORKSHEET" ? (worksheetVersion === "V2" ? "Model" : "Worksheet") : (TYPE_LABELS[type] ?? type);

export interface Column {
  name: string;
  measure: boolean;
}

export async function loadColumns(id: string): Promise<Column[]> {
  const COLUMN_KEYS = ["columns", "worksheet_columns", "view_columns", "sql_view_columns"];
  const [{ edoc }] = await post<{ edoc: string }[]>("/metadata/tml/export", {
    metadata: [{ identifier: id }],
    edoc_format: "JSON",
  });
  const tml = JSON.parse(edoc);
  const root = Object.values(tml).find((v) => v && typeof v === "object") as Record<string, unknown>;
  const key = COLUMN_KEYS.find((k) => Array.isArray(root?.[k]));
  return (key ? (root[key] as Record<string, unknown>[]) : []).map((c) => ({
    name: c.name as string,
    measure: (c.properties as Record<string, string>)?.column_type === "MEASURE",
  }));
}

export async function importTml(tml: object): Promise<{ id: string; name: string; status: string }> {
  const resp = await post<Record<string, unknown>[]>("/metadata/tml/import", {
    metadata_tmls: [JSON.stringify(tml)],
    import_policy: "ALL_OR_NONE",
    create_new: true,
  });
  const header = (resp[0]?.response as Record<string, unknown>)?.header as Record<string, string>;
  return {
    id: header?.id_guid ?? "",
    name: header?.name ?? "",
    status: (resp[0]?.response as Record<string, unknown>)?.status as string ?? "",
  };
}

export async function exportTml(id: string): Promise<object> {
  const [{ edoc }] = await post<{ edoc: string }[]>("/metadata/tml/export", {
    metadata: [{ identifier: id }],
    edoc_format: "JSON",
  });
  return JSON.parse(edoc);
}
