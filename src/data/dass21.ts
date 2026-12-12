import type { Instrument, Question } from "./types";

const Q: Array<[string, string]> = [
  ["stress", "我很难让自己平静下来。"],
  ["anxiety", "我感到口干。"],
  ["depression", "我似乎完全体会不到任何积极的情绪。"],
  ["anxiety", "我感到呼吸困难，比如呼吸急促、在没有体力活动时喘不上气。"],
  ["depression", "我很难主动去做事情。"],
  ["stress", "我对事情容易反应过度。"],
  ["anxiety", "我感到手在发抖。"],
  ["stress", "我觉得自己消耗了很多紧张的能量。"],
  ["anxiety", "我担心自己会惊慌失措、当众出丑。"],
  ["depression", "我觉得没有什么可期待的。"],
  ["stress", "我发现自己变得烦躁不安。"],
  ["stress", "我很难放松下来。"],
  ["depression", "我感到情绪低落、沮丧。"],
  ["stress", "对于任何妨碍我手头事情的人和事，我都难以容忍。"],
  ["anxiety", "我觉得自己快要恐慌了。"],
  ["depression", "我对任何事情都提不起兴致。"],
  ["depression", "我觉得自己作为一个人的价值很低。"],
  ["stress", "我变得相当敏感易怒。"],
  ["anxiety", "在没有体力活动的情况下，我能感觉到心脏的活动，比如心跳加快、心跳漏拍。"],
  ["anxiety", "我会无缘无故地感到害怕。"],
  ["depression", "我觉得生活没有意义。"],
];

const questions: Question[] = Q.map(([dim, text], i) => ({
  id: `d${i + 1}`,
  text,
  dim,
  reverse: false,
}));

export type Band = { upTo: number; label: string; note: string };

export const DASS_BANDS: Record<string, Band[]> = {
  depression: [
    { upTo: 9, label: "平稳", note: "这一周里，低落感很少出现。" },
    { upTo: 13, label: "轻微波动", note: "偶尔会有提不起劲的时刻。" },
    { upTo: 20, label: "中等波动", note: "低落感较为持续，值得给自己一些关照。" },
    { upTo: 27, label: "明显波动", note: "这段时间的低落感比较重，不必独自扛着。" },
    { upTo: 42, label: "较强波动", note: "低落感占据了较多空间，和信任的人聊聊会有帮助。" },
  ],
  anxiety: [
    { upTo: 7, label: "平稳", note: "紧张与身体警觉都在日常范围内。" },
    { upTo: 9, label: "轻微波动", note: "偶尔会有不安或紧绷的瞬间。" },
    { upTo: 14, label: "中等波动", note: "紧张感出现的频率有所增加。" },
    { upTo: 19, label: "明显波动", note: "身体的警觉反应较频繁，需要主动放松。" },
    { upTo: 42, label: "较强波动", note: "紧张感持续较高，建议和可信任的人聊聊。" },
  ],
  stress: [
    { upTo: 14, label: "平稳", note: "负荷感在可承受的范围内。" },
    { upTo: 18, label: "轻微波动", note: "偶尔会感到急躁或难以放松。" },
    { upTo: 25, label: "中等波动", note: "压力在累积，休息的优先级需要提高。" },
    { upTo: 33, label: "明显波动", note: "负荷感偏重，容易一点就着。" },
    { upTo: 42, label: "较强波动", note: "长期紧绷，需要更完整的恢复与支持。" },
  ],
};

export const dass21: Instrument = {
  id: "dass21",
  index: "03",
  name: "状态自评",
  english: "DASS-21",
  tagline: "过去一周的情绪与压力负荷快照",
  description:
    "基于公有领域的 DASS-21 量表，21 道题从低落、紧张与压力负荷三个角度，描述你最近一周的状态。",
  meta: "21 题 · 约 3 分钟",
  scaleMax: 3,
  scale: [
    { value: 0, label: "不符合" },
    { value: 1, label: "有点符合" },
    { value: 2, label: "相当符合" },
    { value: 3, label: "非常符合" },
  ],
  instruction: "请回想过去一周。按实际发生的频率作答，而不是你希望的状态。",
  dimensions: [
    { key: "depression", label: "情绪低落", blurb: "动力、兴趣与自我价值感" },
    { key: "anxiety", label: "焦虑紧张", blurb: "身体警觉与不安" },
    { key: "stress", label: "压力负荷", blurb: "易怒、紧绷与难以放松" },
  ],
  questions,
};
