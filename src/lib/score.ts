import { invoke } from "@tauri-apps/api/core";
import type { DimScore, Instrument, ScoreReport } from "../data/types";

type AnswerIn = { dim: string; value: number; reverse: boolean };
type Payload = { id: string; scaleMax: number; answers: AnswerIn[] };

const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const round = (n: number, digits: number) => {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
};

/**
 * 与 Rust 端 `score` 命令保持完全一致的本地实现。
 * Tauri 环境走 Rust 计算；浏览器预览时用这里的结果兜底。
 */
function localScore(payload: Payload): ScoreReport {
  const groups = new Map<string, number[]>();
  for (const a of payload.answers) {
    const adjusted = a.reverse ? payload.scaleMax + 1 - a.value : a.value;
    const list = groups.get(a.dim);
    if (list) list.push(adjusted);
    else groups.set(a.dim, [adjusted]);
  }

  const dims: DimScore[] = [];
  for (const [key, values] of groups) {
    const count = values.length;
    const sum = values.reduce((a, b) => a + b, 0);

    if (payload.id === "dass21") {
      dims.push({ key, raw: sum * 2, score: sum * 2, count });
      continue;
    }

    if (payload.id === "viar96") {
      const mean = sum / count;
      dims.push({
        key,
        raw: round(mean, 2),
        score: round(((mean - 1) / (payload.scaleMax - 1)) * 100, 1),
        count,
      });
      continue;
    }

    const min = count;
    const max = count * payload.scaleMax;
    dims.push({ key, raw: sum, score: round(((sum - min) / (max - min)) * 100, 1), count });
  }

  return { id: payload.id, dims };
}

export async function scoreInstrument(
  instrument: Instrument,
  answers: Array<number | null>,
): Promise<ScoreReport> {
  const payload: Payload = {
    id: instrument.id,
    scaleMax: instrument.scaleMax,
    answers: instrument.questions.map((q, i) => ({
      dim: q.dim,
      value: answers[i] ?? 0,
      reverse: q.reverse,
    })),
  };

  if (inTauri) {
    try {
      return await invoke<ScoreReport>("score", { request: payload });
    } catch (error) {
      console.error("Rust scoring failed, falling back to local scorer:", error);
    }
  }

  return localScore(payload);
}
