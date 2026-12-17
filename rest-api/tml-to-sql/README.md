<!-- search-meta
tags: [TML, SQL, REST-API, React, TypeScript, runtime-filters, runtime-parameters, answer-tml]
apis: [fetchSqlQuery, searchData, exportMetadataTML, searchMetadata, REST-API-v2]
questions:
  - How do I get the SQL that ThoughtSpot generates for a search?
  - How do I get SQL from Answer TML without saving the Answer?
  - How do I build Answer TML from dropdowns in my own UI?
  - How do I apply runtime filters and runtime parameters and get the SQL?
  - How do I get the SQL and the data from one searchdata call?
-->

# tml-to-sql

Get the SQL that ThoughtSpot generates for a selection in your own UI (data source, columns, filters, parameters), without saving an Answer. The example builds Answer TML from the selection and sends it to `POST /api/rest/2.0/metadata/sql/fetch`. The whole conversion is about 80 lines in [src/tml.ts](./src/tml.ts).

Requires ThoughtSpot 27.1.0.cl or later.

## Key usage

```typescript
const answerTml = {
  answer: {
    name: "TML to SQL demo",
    tables: [{ id: "Sales model", name: "Sales model", fqn: "<data source GUID>" }],
    search_query: "[Region] [Revenue] [Region] = 'east'",
    parameter_values: [{ key: "Discount", value: "0.1" }],
  },
};

const response = await fetch(`${THOUGHTSPOT_HOST}/api/rest/2.0/metadata/sql/fetch`, {
  method: "POST",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify({ metadata: { type: "ANSWER", tml: JSON.stringify(answerTml) } }),
});
const { sql_queries } = await response.json();
console.log(sql_queries[0].sql_query);
```

| UI selection | Answer TML |
| --- | --- |
| Data source | `tables[]`, with the GUID in `fqn` |
| Columns and filters | `search_query`, for example `[Region] [Revenue] [Region] = 'east'` |
| Parameters | `parameter_values[]` |
| Ad-hoc formulas | `formulas[]`, and the formula name in `search_query` |

The demo also sends the same selection to `/metadata/sql/fetch` with `LOGICAL_TABLE` and runtime overrides, and to `/searchdata` with `include_sql_query: true`, so you can compare the SQL. Only Answer TML supports ad-hoc formulas.

## Demo

Open in [StackBlitz](https://stackblitz.com/github/thoughtspot/developer-examples/tree/main/rest-api/tml-to-sql)

## Documentation

- [REST API v2 reference](https://developers.thoughtspot.com/docs/rest-apiv2-reference)
- [Answer TML](https://developers.thoughtspot.com/docs/tml#_answer)
- [Search query syntax](https://developers.thoughtspot.com/docs/rest-apiv2-search-data#_search_query_string)
- [Runtime filters](https://developers.thoughtspot.com/docs/runtime-filters) and [runtime parameters](https://developers.thoughtspot.com/docs/runtime-params)

## Run locally

```
$ git clone https://github.com/thoughtspot/developer-examples
$ cd rest-api/tml-to-sql
$ cp .env.example .env
```

Set `THOUGHTSPOT_HOST`, `THOUGHTSPOT_USERNAME` and `THOUGHTSPOT_PASSWORD` in `.env`. The user needs access to the data sources and permission to create Answers.

```
$ npm i
$ npm run dev
```

The dev server signs in with these credentials and gives the browser a short-lived token from `/token`. It also proxies `/api/rest`, so you do not need a CORS entry for `localhost`. In production, issue tokens from your own backend, for example with [trusted authentication](https://developers.thoughtspot.com/docs/trusted-auth).

### Technology labels

- Typescript
- React
- Web
