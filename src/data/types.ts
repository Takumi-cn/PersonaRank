export type ScalePoint = { value: number; label: string };
export type Question = { id: string; text: string; dim: string; reverse: boolean };
export type DimensionMeta = { key: string; label: string; blurb: string };
export type InstrumentId = "bffm50" | "viar96" | "dass21";

export type Instrument = {
  id: InstrumentId;
  index: string;
  name: string;
  english: string;
  tagline: string;
  description: string;
  meta: string;
  scaleMax: number;
  scale: ScalePoint[];
  instruction: string;
  dimensions: DimensionMeta[];
  questions: Question[];
};

export type DimScore = { key: string; raw: number; score: number; count: number };
export type ScoreReport = { id: string; dims: DimScore[] };
