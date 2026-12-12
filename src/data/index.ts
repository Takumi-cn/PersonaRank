import { bffm50 } from "./bffm50";
import { viar96 } from "./viar96";
import { dass21 } from "./dass21";
import type { Instrument, InstrumentId } from "./types";

export const INSTRUMENTS: Instrument[] = [bffm50, viar96, dass21];

export function instrumentById(id: string): Instrument | undefined {
  return INSTRUMENTS.find((i) => i.id === (id as InstrumentId));
}

export type { Instrument, InstrumentId };
