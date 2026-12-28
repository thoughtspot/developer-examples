<!-- search-meta
tags: [TML, Answer, Liveboard, chart, visualization, chart_type, axis_configs, client_state_v2, display_mode, geo, pie, scatter, funnel, stacked, dual-axis, number_formatting, series_colors, layout, tiles, REST API v2, React, TypeScript]
apis: [/api/rest/2.0/metadata/tml/import, /api/rest/2.0/metadata/tml/export, /api/rest/2.0/metadata/search]
questions:
  - How do I set the chart type in Answer TML?
  - What are all the valid chart type values in ThoughtSpot TML?
  - How do I create a geo chart (geographic map) in ThoughtSpot TML?
  - How do I configure axis mappings (x, y, color) in Answer TML?
  - How do I set series colors in Answer TML?
  - How do I create a pie chart or donut chart via TML?
  - How do I build a Liveboard TML with multiple visualizations?
  - How do I configure a dual-axis or combo chart in TML?
  - How do I set the chart display mode (CHART_MODE vs TABLE_MODE) in TML?
  - How do I configure the layout of visualizations on a Liveboard in TML?
  - How do I create a stacked bar or stacked column chart in TML?
  - How do I create a scatter chart or bubble chart in TML?
  - How do I set number formatting or axis labels in TML chart configuration?
  - How do I configure chart tooltips and axis properties in TML?
  - What is client_state_v2 in TML and how do I use it?
  - How do I create a funnel chart in TML?
  - How do I create an area chart or stacked area chart in TML?
  - How do I create a treemap chart in TML?
  - How do I create a waterfall chart in TML?
  - How do I set the tile size for visualizations on a Liveboard?
-->

# TML Chart Configuration

Build, customize, and import Answer and Liveboard TML with full chart configuration — chart types, axis mappings, series colors, number formatting, and layout — using the ThoughtSpot REST API v2.

## Why this example?

The `chart` section of Answer TML controls how data is visualized. It includes `type`, `chart_columns`, `axis_configs`, `client_state_v2`, and `display_mode`. This example documents every field, every valid chart type, and provides annotated examples for each chart category.

## Chart Type Reference

Every valid value for the `chart.type` field in Answer TML:

| Type | Description | Required axes |
|------|-------------|--------------|
| `COLUMN` | Vertical bars | x (attribute), y (measure) |
| `BAR` | Horizontal bars | x (attribute), y (measure) |
| `LINE` | Line chart for trends | x (attribute/date), y (measure) |
| `AREA` | Filled area chart | x (attribute/date), y (measure) |
| `STACKED_COLUMN` | Stacked vertical bars | x (attribute), y (measure), color (attribute) |
| `STACKED_AREA` | Stacked area chart | x (attribute/date), y (measure), color (attribute) |
| `PIE` | Circular slices | y (measure), color (attribute) |
| `ADVANCED_DONUT` | Pie with center cutout | y (measure), color (attribute) |
| `SCATTER` | Points on x/y | x (measure/attribute), y (measure) |
| `BUBBLE` | Scatter with sized bubbles | x (measure/attribute), y (measure), size (measure) |
| `GEO_AREA` | Choropleth map | y (measure), color (geo attribute) |
| `GEO_BUBBLE` | Map with sized bubbles | y (measure), color (geo attribute) |
| `FUNNEL` | Sequential stage drop-off | y (measure), color (attribute) |
| `WATERFALL` | Cumulative positive/negative | x (attribute), y (measure) |
| `TREEMAP` | Nested rectangles | y (measure), color (attribute) |
| `PIVOT_TABLE` | Cross-tabulation | x (attribute), y (measure) |
| `SANKEY` | Flow diagram | x (2+ attributes), y (measure) |
| `LINE_COLUMN` | Combo / dual-axis chart | x (attribute), y (2 measures) |
| `LINE_STACKED_COLUMN` | Line + stacked columns | x (attribute), y (2+ measures), color (attribute) |

## Answer TML Structure

A complete Answer TML with chart configuration:

```yaml
answer:
  name: "Revenue by Region"
  tables:
    - id: Sales
      name: Sales
      fqn: "a1b2c3d4-e5f6-..."
  search_query: "[Revenue] [Region]"
  answer_columns:
    - name: Total Revenue
    - name: Region
  table:
    table_columns:
      - column_id: Total Revenue
      - column_id: Region
    ordered_column_ids:
      - Region
      - Total Revenue
  chart:
    type: COLUMN
    chart_columns:
      - column_id: Total Revenue
      - column_id: Region
    axis_configs:
      - x:
          - Region
        y:
          - Total Revenue
  display_mode: CHART_MODE
```

### display_mode

- `CHART_MODE` — renders as a chart (default for answers with a chart section)
- `TABLE_MODE` — renders as a data table

## axis_configs

The `axis_configs` array maps columns to chart axes. Each entry is an object with keys: `x`, `y`, `color`, and optionally `size`. Values are arrays of column names.

### Standard chart (COLUMN, BAR, LINE, AREA)

```yaml
axis_configs:
  - x:
      - Region        # attribute on x-axis
    y:
      - Total Revenue  # measure on y-axis
```

### With color-by (creates series/groups)

```yaml
axis_configs:
  - x:
      - Quarter
    y:
      - Total Revenue
    color:
      - Product Category  # each category gets its own color/series
```

### PIE / ADVANCED_DONUT — no x-axis

```yaml
chart:
  type: PIE
  chart_columns:
    - column_id: Total Revenue
    - column_id: Region
  axis_configs:
    - y:
        - Total Revenue    # slice size
      color:
        - Region           # one slice per region
```

### SCATTER / BUBBLE

```yaml
chart:
  type: SCATTER
  chart_columns:
    - column_id: Profit
    - column_id: Revenue
    - column_id: Region
  axis_configs:
    - x:
        - Revenue      # x-axis (measure or attribute)
      y:
        - Profit       # y-axis (measure)
      color:
        - Region       # color each point by region
```

For BUBBLE, add `size`:

```yaml
axis_configs:
  - x:
      - Revenue
    y:
      - Profit
    color:
      - Region
    size:
      - Quantity       # bubble size (measure)
```

### GEO_AREA (Choropleth Map)

The color column must be a geo-configured attribute (a column with `geo_config` in its Table/Model TML):

```yaml
chart:
  type: GEO_AREA
  chart_columns:
    - column_id: Total Revenue
    - column_id: Country
  axis_configs:
    - y:
        - Total Revenue    # color intensity
      color:
        - Country          # must be a geo column (country, state, zip, lat/long)
```

### FUNNEL

```yaml
chart:
  type: FUNNEL
  chart_columns:
    - column_id: Count
    - column_id: Stage
  axis_configs:
    - y:
        - Count            # stage value (measure)
      color:
        - Stage            # stage name (attribute)
```

### STACKED_COLUMN / STACKED_AREA

The `color` axis is required — it determines what gets stacked:

```yaml
chart:
  type: STACKED_COLUMN
  chart_columns:
    - column_id: Revenue
    - column_id: Quarter
    - column_id: Product
  axis_configs:
    - x:
        - Quarter
      y:
        - Revenue
      color:
        - Product          # each product stacks within each quarter
```

### LINE_COLUMN (Dual-Axis / Combo Chart)

Place two measures on the y-axis. ThoughtSpot renders the first as columns and the second as a line on the secondary y-axis:

```yaml
chart:
  type: LINE_COLUMN
  chart_columns:
    - column_id: Revenue
    - column_id: Profit Margin
    - column_id: Quarter
  axis_configs:
    - x:
        - Quarter
      y:
        - Revenue          # primary y-axis (columns)
        - Profit Margin    # secondary y-axis (line)
```

### WATERFALL

```yaml
chart:
  type: WATERFALL
  chart_columns:
    - column_id: Amount
    - column_id: Category
  axis_configs:
    - x:
        - Category
      y:
        - Amount
```

### TREEMAP

```yaml
chart:
  type: TREEMAP
  chart_columns:
    - column_id: Revenue
    - column_id: Product
  axis_configs:
    - y:
        - Revenue          # rectangle size
      color:
        - Product          # categories
```

## client_state_v2

The `client_state_v2` field is a JSON string that controls advanced chart styling: series colors, axis formatting, labels, and chart-specific properties. It is optional — omit it and ThoughtSpot uses defaults.

### Structure

The `client_state_v2` JSON uses version `V4DOT2`. Axis formatting and min/max go inside `properties` within each axis entry. Series colors live at the top level. Here is the full structure from a real exported Answer:

```json
{
  "version": "V4DOT2",
  "chartProperties": {
    "chartSpecific": {}
  },
  "axisProperties": [
    {
      "id": "b0e4218e-5429-4ca2-8571-e1849e740391",
      "properties": {
        "formattingV2": {
          "category": "NUMBER",
          "numberFormat": {
            "style": "DECIMAL",
            "decimalPlaces": 0,
            "negativeValueFormat": "MINUS_SIGN"
          }
        },
        "axisTitle": "Revenue ($)",
        "axisRange": {
          "min": 0,
          "max": 1000000
        }
      }
    }
  ],
  "systemSeriesColors": [
    { "serieName": "Electronics", "color": "#1a73e8" },
    { "serieName": "Clothing", "color": "#e8710a" },
    { "serieName": "Food", "color": "#0d652d" }
  ],
  "systemMultiColorSeriesColors": [
    { "serieName": "Electronics", "color": "#1a73e8" }
  ]
}
```

### Setting series colors

To color specific data values, add `systemSeriesColors`. Each entry maps a `serieName` (the actual data value) to a hex `color`:

```yaml
chart:
  type: COLUMN
  chart_columns:
    - column_id: Revenue
    - column_id: Region
  axis_configs:
    - x:
        - Region
      y:
        - Revenue
  client_state_v2: '{"version":"V4DOT2","systemSeriesColors":[{"serieName":"West","color":"#1a73e8"},{"serieName":"East","color":"#e8710a"},{"serieName":"Central","color":"#0d652d"}]}'
```

For charts where every bar/segment can have its own color (single-series column charts), use `systemMultiColorSeriesColors` instead.

### Axis formatting

Control number format, axis labels, and min/max on each axis. All formatting goes inside `properties` for each axis entry. The `id` is a GUID from the exported TML — when creating new TML, you can omit it and ThoughtSpot assigns one:

```json
{
  "version": "V4DOT2",
  "axisProperties": [
    {
      "id": "00000000-0000-0000-0000-000000000001",
      "properties": {
        "formattingV2": {
          "category": "CURRENCY",
          "currencyFormat": {
            "currencyCode": "USD",
            "decimalPlaces": 0,
            "negativeValueFormat": "MINUS_SIGN"
          }
        },
        "axisTitle": "Revenue"
      }
    },
    {
      "id": "00000000-0000-0000-0000-000000000002",
      "properties": {
        "formattingV2": {
          "category": "PERCENTAGE",
          "percentageFormat": {
            "decimalPlaces": 1
          }
        },
        "axisTitle": "Margin %"
      }
    }
  ]
}
```

Supported `formattingV2.category` values: `NUMBER`, `CURRENCY`, `PERCENTAGE`.

### Geo map viewport (GEO_AREA / GEO_BUBBLE)

```json
{
  "version": "V4DOT2",
  "chartProperties": {
    "chartSpecific": {
      "mapViewport": {
        "center": { "lat": 39.8, "lng": -98.5 },
        "zoom": 4
      }
    }
  }
}
```

## Liveboard TML

A Liveboard contains multiple visualizations arranged in a layout. Each visualization wraps an Answer TML:

```yaml
liveboard:
  name: "Sales Dashboard"
  visualizations:
    - id: Viz_0
      answer:
        name: "Revenue by Region"
        tables:
          - id: Sales
            name: Sales
            fqn: "a1b2c3d4-..."
        search_query: "[Revenue] [Region]"
        answer_columns:
          - name: Total Revenue
          - name: Region
        table:
          table_columns:
            - column_id: Total Revenue
            - column_id: Region
          ordered_column_ids:
            - Region
            - Total Revenue
        chart:
          type: COLUMN
          chart_columns:
            - column_id: Total Revenue
            - column_id: Region
          axis_configs:
            - x:
                - Region
              y:
                - Total Revenue
        display_mode: CHART_MODE
    - id: Viz_1
      answer:
        name: "Revenue Trend"
        tables:
          - id: Sales
            name: Sales
            fqn: "a1b2c3d4-..."
        search_query: "[Revenue] [Date]"
        answer_columns:
          - name: Total Revenue
          - name: Date
        table:
          table_columns:
            - column_id: Total Revenue
            - column_id: Date
          ordered_column_ids:
            - Date
            - Total Revenue
        chart:
          type: LINE
          chart_columns:
            - column_id: Total Revenue
            - column_id: Date
          axis_configs:
            - x:
                - Date
              y:
                - Total Revenue
        display_mode: CHART_MODE
  layout:
    tiles:
      - visualization_id: Viz_0
        size: MEDIUM_SMALL
      - visualization_id: Viz_1
        size: MEDIUM_SMALL
```

### Tile sizes

Each tile in the `layout.tiles` array has a `size` controlling its width and height on the liveboard grid:

| Size | Description |
|------|-------------|
| `EXTRA_SMALL` | Smallest tile |
| `SMALL` | Small tile |
| `MEDIUM_SMALL` | Default size for most visualizations |
| `MEDIUM` | Medium tile |
| `LARGE` | Large tile |
| `EXTRA_LARGE` | Extra large tile |

## Importing TML via REST API

Use `POST /api/rest/2.0/metadata/tml/import` to create or update answers and liveboards from TML:

```typescript
const response = await fetch(`${host}/api/rest/2.0/metadata/tml/import`, {
  method: "POST",
  headers: {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    Accept: "application/json",
  },
  body: JSON.stringify({
    metadata_tmls: [JSON.stringify(answerTml)],
    import_policy: "ALL_OR_NONE",
    create_new: true,
  }),
});
```

- `import_policy`: `ALL_OR_NONE` (atomic) or `PARTIAL` (import what succeeds)
- `create_new: true` creates a new object; `false` updates an existing one (requires matching `guid` in TML)

### Exporting an existing answer's TML

To inspect a chart's TML (useful for reverse-engineering configurations):

```typescript
const response = await fetch(`${host}/api/rest/2.0/metadata/tml/export`, {
  method: "POST",
  headers: {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    metadata: [{ identifier: answerId }],
    edoc_format: "JSON",
  }),
});
const [{ edoc }] = await response.json();
const tml = JSON.parse(edoc);
// tml.answer.chart contains the full chart configuration
```

## Configure

Copy `.env.example` to `.env` and fill in your ThoughtSpot instance:

```
THOUGHTSPOT_HOST=https://your-instance.thoughtspot.cloud
THOUGHTSPOT_USERNAME=your-username
THOUGHTSPOT_PASSWORD=your-password
```

## Run

```bash
npm install
npm run dev
```

Open http://localhost:5173. Select a data source, pick a chart type, map columns to axes, and preview the generated TML. Click **Import TML** to create the answer or liveboard in ThoughtSpot.

## How it works

1. **Data source selection** loads available tables/models/worksheets via `POST /metadata/search`
2. **Column loading** exports the data source's TML to get column names and types (measure vs. attribute)
3. **Chart configuration** builds the `chart` section with `type`, `chart_columns`, and `axis_configs`
4. **TML preview** shows the complete JSON that will be sent to the import API
5. **Import** sends the TML to `POST /metadata/tml/import` with `create_new: true`

## Key source files

- **[`chart-types.ts`](src/chart-types.ts)** — Every valid chart type with axis requirements and descriptions
- **[`tml-builder.ts`](src/tml-builder.ts)** — Functions to build Answer TML with chart config, axis mappings, and client_state_v2
- **[`liveboard-tml.ts`](src/liveboard-tml.ts)** — Functions to build Liveboard TML with multiple visualizations and layout
- **[`api.ts`](src/api.ts)** — ThoughtSpot REST API v2 calls (import, export, search metadata)
