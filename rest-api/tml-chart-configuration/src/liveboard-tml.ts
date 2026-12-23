import type { TileSize } from "./chart-types";

export interface VisualizationTml {
  id: string;
  answer: object;
}

export interface TileConfig {
  visualization_id: string;
  size: TileSize;
}

export function buildLiveboardTml(
  name: string,
  visualizations: VisualizationTml[],
  tileSizes?: TileSize[],
): object {
  const tiles: TileConfig[] = visualizations.map((viz, idx) => ({
    visualization_id: viz.id,
    size: tileSizes?.[idx] ?? "MEDIUM_SMALL",
  }));

  return {
    liveboard: {
      name,
      visualizations,
      layout: { tiles },
    },
  };
}

export function buildVisualization(
  id: string,
  answerTml: object,
): VisualizationTml {
  const answer = "answer" in answerTml
    ? (answerTml as { answer: object }).answer
    : answerTml;
  return { id, answer };
}
