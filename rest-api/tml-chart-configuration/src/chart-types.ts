export type AxisRequirement = "required" | "optional" | "not_used";

export interface AxisSpec {
  x: AxisRequirement;
  y: AxisRequirement;
  color: AxisRequirement;
  size?: AxisRequirement;
}

export interface ChartTypeInfo {
  displayName: string;
  description: string;
  axes: AxisSpec;
  xLabel?: string;
  yLabel?: string;
  colorLabel?: string;
  sizeLabel?: string;
}

export const CHART_TYPES: Record<string, ChartTypeInfo> = {
  COLUMN: {
    displayName: "Column",
    description: "Vertical bars comparing values across categories",
    axes: { x: "required", y: "required", color: "optional" },
    xLabel: "Category (attribute)",
    yLabel: "Value (measure)",
    colorLabel: "Color-by (attribute)",
  },
  BAR: {
    displayName: "Bar",
    description: "Horizontal bars comparing values across categories",
    axes: { x: "required", y: "required", color: "optional" },
    xLabel: "Category (attribute)",
    yLabel: "Value (measure)",
    colorLabel: "Color-by (attribute)",
  },
  LINE: {
    displayName: "Line",
    description: "Lines showing trends over a continuous axis",
    axes: { x: "required", y: "required", color: "optional" },
    xLabel: "X-axis (attribute, often date)",
    yLabel: "Value (measure)",
    colorLabel: "Color-by / series (attribute)",
  },
  AREA: {
    displayName: "Area",
    description: "Filled area chart showing magnitude over time",
    axes: { x: "required", y: "required", color: "optional" },
    xLabel: "X-axis (attribute, often date)",
    yLabel: "Value (measure)",
    colorLabel: "Color-by / series (attribute)",
  },
  STACKED_COLUMN: {
    displayName: "Stacked Column",
    description: "Stacked vertical bars showing part-to-whole by category",
    axes: { x: "required", y: "required", color: "required" },
    xLabel: "Category (attribute)",
    yLabel: "Value (measure)",
    colorLabel: "Stack-by (attribute)",
  },
  STACKED_AREA: {
    displayName: "Stacked Area",
    description: "Stacked area chart showing part-to-whole over time",
    axes: { x: "required", y: "required", color: "required" },
    xLabel: "X-axis (attribute, often date)",
    yLabel: "Value (measure)",
    colorLabel: "Stack-by (attribute)",
  },
  PIE: {
    displayName: "Pie",
    description: "Circular chart showing proportional slices",
    axes: { x: "not_used", y: "required", color: "required" },
    yLabel: "Slice size (measure)",
    colorLabel: "Slices (attribute)",
  },
  DONUT: {
    displayName: "Donut",
    description: "Pie chart with center cutout, showing proportions",
    axes: { x: "not_used", y: "required", color: "required" },
    yLabel: "Slice size (measure)",
    colorLabel: "Slices (attribute)",
  },
  SCATTER: {
    displayName: "Scatter",
    description: "Points plotted on x/y axes showing correlation",
    axes: { x: "required", y: "required", color: "optional", size: "optional" },
    xLabel: "X-axis (measure or attribute)",
    yLabel: "Y-axis (measure)",
    colorLabel: "Color-by (attribute)",
    sizeLabel: "Bubble size (measure)",
  },
  BUBBLE: {
    displayName: "Bubble",
    description: "Scatter chart with sized bubbles for a third measure",
    axes: { x: "required", y: "required", color: "optional", size: "required" },
    xLabel: "X-axis (measure or attribute)",
    yLabel: "Y-axis (measure)",
    colorLabel: "Color-by (attribute)",
    sizeLabel: "Bubble size (measure)",
  },
  GEO_AREA: {
    displayName: "Geo Area (Choropleth)",
    description: "Geographic map with colored regions (requires a geo column)",
    axes: { x: "not_used", y: "required", color: "required" },
    yLabel: "Color intensity (measure)",
    colorLabel: "Geographic region (geo-configured attribute)",
  },
  GEO_BUBBLE: {
    displayName: "Geo Bubble",
    description: "Geographic map with sized bubbles at locations",
    axes: { x: "not_used", y: "required", color: "required", size: "optional" },
    yLabel: "Value (measure)",
    colorLabel: "Location (geo-configured attribute)",
    sizeLabel: "Bubble size (measure)",
  },
  FUNNEL: {
    displayName: "Funnel",
    description: "Funnel chart showing sequential stage drop-off",
    axes: { x: "not_used", y: "required", color: "required" },
    yLabel: "Stage value (measure)",
    colorLabel: "Stage name (attribute)",
  },
  WATERFALL: {
    displayName: "Waterfall",
    description: "Shows cumulative effect of sequential positive/negative values",
    axes: { x: "required", y: "required", color: "not_used" },
    xLabel: "Category (attribute)",
    yLabel: "Value (measure)",
  },
  TREEMAP: {
    displayName: "Treemap",
    description: "Nested rectangles showing hierarchical proportions",
    axes: { x: "not_used", y: "required", color: "required" },
    yLabel: "Rectangle size (measure)",
    colorLabel: "Categories (attribute)",
  },
  PIVOT_TABLE: {
    displayName: "Pivot Table",
    description: "Cross-tabulation with row and column groupings",
    axes: { x: "required", y: "required", color: "optional" },
    xLabel: "Column grouping (attribute)",
    yLabel: "Values (measure)",
    colorLabel: "Conditional formatting column",
  },
  SANKEY: {
    displayName: "Sankey",
    description: "Flow diagram showing quantities between stages",
    axes: { x: "required", y: "required", color: "not_used" },
    xLabel: "Stages (2+ attributes)",
    yLabel: "Flow size (measure)",
  },
  LINE_COLUMN: {
    displayName: "Line + Column (Combo / Dual-Axis)",
    description: "Combination chart with columns on primary y-axis and lines on secondary y-axis",
    axes: { x: "required", y: "required", color: "optional" },
    xLabel: "Category (attribute)",
    yLabel: "Primary + secondary values (2 measures)",
    colorLabel: "Color-by (attribute)",
  },
  LINE_STACKED_COLUMN: {
    displayName: "Line + Stacked Column",
    description: "Stacked columns with an overlaid line series",
    axes: { x: "required", y: "required", color: "required" },
    xLabel: "Category (attribute)",
    yLabel: "Values (2+ measures)",
    colorLabel: "Stack-by (attribute)",
  },
};

export const TILE_SIZES = [
  "EXTRA_SMALL",
  "SMALL",
  "MEDIUM_SMALL",
  "MEDIUM",
  "LARGE",
  "EXTRA_LARGE",
  "FULL_WIDTH",
] as const;

export type TileSize = (typeof TILE_SIZES)[number];
