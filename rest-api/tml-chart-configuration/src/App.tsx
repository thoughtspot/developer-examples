import { useEffect, useMemo, useState } from "react";
import { ApiError, Column, DataSource, importTml, listDataSources, loadColumns, post } from "./api";
import { CHART_TYPES, TILE_SIZES, type TileSize } from "./chart-types";
import { buildAnswerTml, buildChartSection, toSearchQuery, type AxisMapping } from "./tml-builder";
import { buildLiveboardTml, buildVisualization } from "./liveboard-tml";
import "./App.css";

const errorText = (err: unknown) =>
  err instanceof ApiError ? `${err.message}\n${JSON.stringify(err.body, null, 2)}` : String(err);

type Mode = "answer" | "liveboard";

interface VisualizationEntry {
  key: number;
  name: string;
  chartType: string;
  xColumns: string[];
  yColumns: string[];
  colorColumns: string[];
  tileSize: TileSize;
}

let nextKey = 0;

export function App() {
  const [dataSources, setDataSources] = useState<DataSource[]>([]);
  const [dataSource, setDataSource] = useState<DataSource>();
  const [columns, setColumns] = useState<Column[]>([]);
  const [columnsLoading, setColumnsLoading] = useState(false);

  const [mode, setMode] = useState<Mode>("answer");
  const [answerName, setAnswerName] = useState("Chart TML Demo");
  const [chartType, setChartType] = useState("COLUMN");
  const [xColumns, setXColumns] = useState<string[]>([]);
  const [yColumns, setYColumns] = useState<string[]>([]);
  const [colorColumns, setColorColumns] = useState<string[]>([]);

  const [liveboardName, setLiveboardName] = useState("My Liveboard");
  const [visualizations, setVisualizations] = useState<VisualizationEntry[]>([]);

  const [result, setResult] = useState<{ tml: string; response?: string; error?: string }>();

  useEffect(() => {
    listDataSources()
      .then(setDataSources)
      .catch((err) => setResult({ tml: "", error: errorText(err) }));
  }, []);

  useEffect(() => {
    setColumns([]);
    setXColumns([]);
    setYColumns([]);
    setColorColumns([]);
    if (!dataSource) return;
    let stale = false;
    setColumnsLoading(true);
    loadColumns(dataSource.id)
      .then((cols) => !stale && setColumns(cols))
      .catch((err) => !stale && setResult({ tml: "", error: errorText(err) }))
      .finally(() => !stale && setColumnsLoading(false));
    return () => { stale = true; };
  }, [dataSource]);

  const attributes = columns.filter((c) => !c.measure);
  const measures = columns.filter((c) => c.measure);

  const answerTml = useMemo(() => {
    if (!dataSource || (!xColumns.length && !yColumns.length)) return null;
    const allCols = [...xColumns, ...yColumns, ...colorColumns];
    const mapping: AxisMapping = { x: xColumns, y: yColumns, color: colorColumns.length ? colorColumns : undefined };
    return buildAnswerTml({
      name: answerName,
      dataSource: { id: dataSource.name, name: dataSource.name, fqn: dataSource.id },
      searchQuery: toSearchQuery(allCols),
      chartType,
      chartColumns: allCols,
      axisMapping: mapping,
      displayMode: "CHART_MODE",
    });
  }, [dataSource, answerName, chartType, xColumns, yColumns, colorColumns]);

  const liveboardTml = useMemo(() => {
    if (!dataSource || !visualizations.length) return null;
    const vizTmls = visualizations.map((v, idx) => {
      const allCols = [...v.xColumns, ...v.yColumns, ...v.colorColumns];
      const mapping: AxisMapping = { x: v.xColumns, y: v.yColumns, color: v.colorColumns.length ? v.colorColumns : undefined };
      const answerBody = {
        name: v.name,
        tables: [{ id: dataSource.name, name: dataSource.name, fqn: dataSource.id }],
        search_query: toSearchQuery(allCols),
        answer_columns: allCols.map((name) => ({ name })),
        table: {
          table_columns: allCols.map((id) => ({ column_id: id })),
          ordered_column_ids: allCols,
        },
        chart: buildChartSection(v.chartType, allCols, mapping),
        display_mode: "CHART_MODE" as const,
      };
      return buildVisualization(`Viz_${idx}`, answerBody);
    });
    const tileSizes = visualizations.map((v) => v.tileSize);
    return buildLiveboardTml(liveboardName, vizTmls, tileSizes);
  }, [dataSource, liveboardName, visualizations]);

  const currentTml = mode === "answer" ? answerTml : liveboardTml;
  const tmlJson = currentTml ? JSON.stringify(currentTml, null, 2) : "";

  async function handleImport() {
    if (!currentTml) return;
    setResult({ tml: tmlJson, response: "Importing…" });
    try {
      const resp = await importTml(currentTml);
      setResult({ tml: tmlJson, response: JSON.stringify(resp, null, 2) });
    } catch (err) {
      setResult({ tml: tmlJson, error: errorText(err) });
    }
  }

  async function handleExportExample() {
    if (!dataSource) return;
    setResult({ tml: "", response: "Exporting sample…" });
    try {
      const rows = await post<Record<string, unknown>[]>("/metadata/search", {
        metadata: [{ type: "ANSWER" }],
        record_size: 5,
        sort_options: { field_name: "MODIFIED", order: "DESC" },
      });
      if (!rows.length) {
        setResult({ tml: "", error: "No saved answers found to export." });
        return;
      }
      const id = rows[0].metadata_id as string;
      const [{ edoc }] = await post<{ edoc: string }[]>("/metadata/tml/export", {
        metadata: [{ identifier: id }],
        edoc_format: "JSON",
      });
      setResult({ tml: JSON.stringify(JSON.parse(edoc), null, 2) });
    } catch (err) {
      setResult({ tml: "", error: errorText(err) });
    }
  }

  const addVisualization = () => {
    setVisualizations([
      ...visualizations,
      { key: nextKey++, name: `Visualization ${visualizations.length + 1}`, chartType: "COLUMN", xColumns: [], yColumns: [], colorColumns: [], tileSize: "MEDIUM_SMALL" },
    ]);
  };

  const updateVisualization = (idx: number, patch: Partial<VisualizationEntry>) => {
    setVisualizations(visualizations.map((v, i) => (i === idx ? { ...v, ...patch } : v)));
  };

  const removeVisualization = (idx: number) => {
    setVisualizations(visualizations.filter((_, i) => i !== idx));
  };

  const chartInfo = CHART_TYPES[chartType];

  return (
    <>
      <header className="appbar">
        <h1>TML Chart Configuration</h1>
        <span>Build Answer & Liveboard TML with chart settings, then import via REST API</span>
      </header>

      <div className="tabs">
        <button className={mode === "answer" ? "active" : ""} onClick={() => setMode("answer")}>
          Answer TML
        </button>
        <button className={mode === "liveboard" ? "active" : ""} onClick={() => setMode("liveboard")}>
          Liveboard TML
        </button>
      </div>

      <div className="layout">
        <div className="card">
          <section>
            <h4>1. Data source</h4>
            <select
              value={dataSource?.id ?? ""}
              onChange={(e) => setDataSource(dataSources.find((d) => d.id === e.target.value))}
            >
              <option value="">Select a data source</option>
              {dataSources.map((d) => (
                <option key={d.id} value={d.id}>{d.name} ({d.type})</option>
              ))}
            </select>
          </section>

          {columnsLoading && <span className="muted">Loading columns…</span>}

          {mode === "answer" && columns.length > 0 && (
            <>
              <section>
                <h4>2. Chart type</h4>
                <select value={chartType} onChange={(e) => setChartType(e.target.value)}>
                  {Object.entries(CHART_TYPES).map(([key, info]) => (
                    <option key={key} value={key}>{info.displayName}</option>
                  ))}
                </select>
                {chartInfo && <p className="hint">{chartInfo.description}</p>}
              </section>

              <section>
                <h4>3. Answer name</h4>
                <input value={answerName} onChange={(e) => setAnswerName(e.target.value)} />
              </section>

              <section>
                <h4>4. Axis mapping</h4>
                {chartInfo?.axes.x !== "not_used" && (
                  <ColumnSelect
                    label={chartInfo?.xLabel ?? "X-axis"}
                    columns={attributes}
                    selected={xColumns}
                    onChange={setXColumns}
                    required={chartInfo?.axes.x === "required"}
                  />
                )}
                <ColumnSelect
                  label={chartInfo?.yLabel ?? "Y-axis"}
                  columns={measures}
                  selected={yColumns}
                  onChange={setYColumns}
                  required={chartInfo?.axes.y === "required"}
                />
                {chartInfo?.axes.color !== "not_used" && (
                  <ColumnSelect
                    label={chartInfo?.colorLabel ?? "Color"}
                    columns={attributes}
                    selected={colorColumns}
                    onChange={setColorColumns}
                    required={chartInfo?.axes.color === "required"}
                  />
                )}
              </section>
            </>
          )}

          {mode === "liveboard" && columns.length > 0 && (
            <>
              <section>
                <h4>2. Liveboard name</h4>
                <input value={liveboardName} onChange={(e) => setLiveboardName(e.target.value)} />
              </section>

              <section>
                <h4>3. Visualizations</h4>
                {visualizations.map((v, idx) => (
                  <div key={v.key} className="viz-card">
                    <div className="row">
                      <input
                        value={v.name}
                        onChange={(e) => updateVisualization(idx, { name: e.target.value })}
                        placeholder="Visualization name"
                      />
                      <button className="icon-btn" onClick={() => removeVisualization(idx)}>✕</button>
                    </div>
                    <div className="row">
                      <select value={v.chartType} onChange={(e) => updateVisualization(idx, { chartType: e.target.value })}>
                        {Object.entries(CHART_TYPES).map(([key, info]) => (
                          <option key={key} value={key}>{info.displayName}</option>
                        ))}
                      </select>
                      <select value={v.tileSize} onChange={(e) => updateVisualization(idx, { tileSize: e.target.value as TileSize })}>
                        {TILE_SIZES.map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    </div>
                    <ColumnSelect label="X" columns={attributes} selected={v.xColumns} onChange={(c) => updateVisualization(idx, { xColumns: c })} />
                    <ColumnSelect label="Y" columns={measures} selected={v.yColumns} onChange={(c) => updateVisualization(idx, { yColumns: c })} />
                    <ColumnSelect label="Color" columns={attributes} selected={v.colorColumns} onChange={(c) => updateVisualization(idx, { colorColumns: c })} />
                  </div>
                ))}
                <button className="btn-text" onClick={addVisualization}>+ Add visualization</button>
              </section>
            </>
          )}
        </div>

        <div>
          <div className="card">
            <div className="result-head">
              <h4>{mode === "answer" ? "Answer" : "Liveboard"} TML</h4>
              <button className="btn-text" onClick={() => navigator.clipboard.writeText(tmlJson)}>Copy</button>
            </div>
            <pre className="tml">{tmlJson || "Configure the chart above to preview TML"}</pre>
          </div>

          <div className="actions">
            <button className="btn-filled" onClick={handleImport} disabled={!currentTml}>
              Import TML
            </button>
            <button onClick={handleExportExample}>
              Export a saved answer (example)
            </button>
          </div>

          {result && (
            <div className="card result">
              {result.response && <pre>{result.response}</pre>}
              {result.error && <pre className="error">{result.error}</pre>}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function ColumnSelect({
  label,
  columns,
  selected,
  onChange,
  required,
}: {
  label: string;
  columns: Column[];
  selected: string[];
  onChange: (cols: string[]) => void;
  required?: boolean;
}) {
  return (
    <div className="col-select">
      <label>
        {label} {required && <span className="required">*</span>}
      </label>
      <div className="col-list">
        {columns.map((c) => (
          <label key={c.name}>
            <input
              type="checkbox"
              checked={selected.includes(c.name)}
              onChange={(e) =>
                onChange(e.target.checked ? [...selected, c.name] : selected.filter((n) => n !== c.name))
              }
            />
            {c.name}
          </label>
        ))}
        {!columns.length && <span className="muted">No columns available</span>}
      </div>
    </div>
  );
}
