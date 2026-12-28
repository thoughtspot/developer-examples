import { CHART_TYPES } from "./chart-types";

export interface DataSourceRef {
  id: string;
  name: string;
  fqn: string;
}

export interface AxisMapping {
  x: string[];
  y: string[];
  color?: string[];
  size?: string[];
}

export interface SeriesColor {
  columnName: string;
  value: string;
  color: string;
}

export interface AxisPropertyOverride {
  axisIndex: number;
  numberFormat?: string;
  label?: string;
  min?: number;
  max?: number;
}

export interface ClientStateOptions {
  seriesColors?: SeriesColor[];
  axisProperties?: AxisPropertyOverride[];
  chartProperties?: Record<string, unknown>;
}

export interface AnswerTmlOptions {
  name: string;
  dataSource: DataSourceRef;
  searchQuery: string;
  chartType: string;
  chartColumns: string[];
  axisMapping: AxisMapping;
  displayMode?: "CHART_MODE" | "TABLE_MODE";
  clientState?: ClientStateOptions;
}

const col = (name: string) => `[${name.replace(/[[\]]/g, "\\$&")}]`;

export function toSearchQuery(columns: string[]): string {
  return columns.map(col).join(" ");
}

export function buildAxisConfigs(mapping: AxisMapping): object[] {
  const config: Record<string, string[]> = {};
  if (mapping.x.length) config.x = mapping.x;
  if (mapping.y.length) config.y = mapping.y;
  if (mapping.color?.length) config.color = mapping.color;
  if (mapping.size?.length) config.size = mapping.size;
  return [config];
}

export function buildClientStateV2(opts: ClientStateOptions): string {
  const state: Record<string, unknown> = { version: "V4DOT2" };

  if (opts.axisProperties?.length) {
    state.axisProperties = opts.axisProperties.map((ap) => {
      const properties: Record<string, unknown> = {};
      if (ap.numberFormat) {
        properties.formattingV2 = {
          category: ap.numberFormat,
          numberFormat: { style: "DECIMAL", decimalPlaces: 0, negativeValueFormat: "MINUS_SIGN" },
        };
      }
      if (ap.label) {
        properties.axisTitle = ap.label;
      }
      if (ap.min !== undefined || ap.max !== undefined) {
        properties.axisRange = {
          ...(ap.min !== undefined && { min: ap.min }),
          ...(ap.max !== undefined && { max: ap.max }),
        };
      }
      return { axisIndex: ap.axisIndex, properties };
    });
  }

  if (opts.seriesColors?.length) {
    state.systemSeriesColors = opts.seriesColors.map((sc) => ({
      serieName: sc.value,
      color: sc.color,
    }));
  }

  if (opts.chartProperties && Object.keys(opts.chartProperties).length) {
    state.chartProperties = opts.chartProperties;
  }

  return JSON.stringify(state);
}

export function buildChartSection(
  chartType: string,
  chartColumns: string[],
  axisMapping: AxisMapping,
  clientState?: ClientStateOptions,
): object {
  const chart: Record<string, unknown> = {
    type: chartType,
    chart_columns: chartColumns.map((id) => ({ column_id: id })),
    axis_configs: buildAxisConfigs(axisMapping),
  };

  if (clientState) {
    chart.client_state_v2 = buildClientStateV2(clientState);
  }

  return chart;
}

export function buildAnswerTml(opts: AnswerTmlOptions): object {
  const answer: Record<string, unknown> = {
    name: opts.name,
    tables: [
      {
        id: opts.dataSource.name,
        name: opts.dataSource.name,
        fqn: opts.dataSource.fqn,
      },
    ],
    search_query: opts.searchQuery,
    answer_columns: opts.chartColumns.map((name) => ({ name })),
    table: {
      table_columns: opts.chartColumns.map((id) => ({ column_id: id })),
      ordered_column_ids: opts.chartColumns,
    },
    chart: buildChartSection(
      opts.chartType,
      opts.chartColumns,
      opts.axisMapping,
      opts.clientState,
    ),
    display_mode: opts.displayMode ?? "CHART_MODE",
  };

  return { answer };
}

export function getRequiredAxes(chartType: string): string[] {
  const info = CHART_TYPES[chartType];
  if (!info) return ["x", "y"];
  const required: string[] = [];
  if (info.axes.x === "required") required.push("x");
  if (info.axes.y === "required") required.push("y");
  if (info.axes.color === "required") required.push("color");
  if (info.axes.size === "required") required.push("size");
  return required;
}
