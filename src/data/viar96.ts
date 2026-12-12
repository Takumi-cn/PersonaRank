import type { Instrument, Question } from "./types";

type StrengthDef = {
  key: string;
  label: string;
  blurb: string;
  plus: [string, string];
  minus: [string, string];
};

const DEFS: StrengthDef[] = [
  {
    key: "APP",
    label: "审美与卓越",
    blurb: "你能被音乐、文字、自然或某个瞬间打动，并从中获得力量。",
    plus: ["对我来说，生活在一个充满美的世界里很重要。", "看到美的事物时，我会有很深的感触。"],
    minus: ["我很少留意周围环境里的自然之美。", "直到别人提起，我才会注意到美。"],
  },
  {
    key: "LOV",
    label: "爱与依恋",
    blurb: "你与他人之间有深厚的联结，也愿意把这种联结表达出来。",
    plus: ["我知道生活里有人像关心自己那样关心我。", "我能够把爱表达给某个人。"],
    minus: ["我不太愿意向别人分享自己的感受。", "我很难接受任何人的爱。"],
  },
  {
    key: "TEA",
    label: "团队与忠诚",
    blurb: "你把集体放在心上，愿意为共同的目标承担责任。",
    plus: ["我是一个非常忠诚的人。", "我会支持我的队友或小组成员。"],
    minus: ["我不擅长和别人一起合作。", "我更愿意什么事都自己一个人做。"],
  },
  {
    key: "CUR",
    label: "好奇心",
    blurb: "你对世界保持追问，很多事情都能引起你的兴趣。",
    plus: ["很多不同的活动都能让我兴奋。", "我几乎在任何情境里都能找到兴趣点。"],
    minus: ["我对这个世界并没有那么好奇。", "我的兴趣很少。"],
  },
  {
    key: "EQU",
    label: "公平",
    blurb: "你重视规则与平等，不愿用双重标准对待他人。",
    plus: ["我平等地对待所有人。", "我认为每个人的权利同等重要。"],
    minus: ["我会利用别人。", "如果我不喜欢某人，我会对他区别对待。"],
  },
  {
    key: "FOR",
    label: "宽恕",
    blurb: "你倾向于给人第二次机会，不让怨恨长期占据自己。",
    plus: ["别人对我不好时，我会试着以理解回应。", "我愿意给别人重新开始的机会。"],
    minus: ["我会记仇。", "我很难原谅别人。"],
  },
  {
    key: "GRA",
    label: "感恩",
    blurb: "你留意并珍惜已经拥有的东西，也愿意把它说出来。",
    plus: ["我会向关心我的人表达感谢。", "我是一个非常懂得感恩的人。"],
    minus: ["我对别人没有感激之情。", "我的生活里很少有值得感恩的事。"],
  },
  {
    key: "HOP",
    label: "希望",
    blurb: "你在困难中仍能看到可能性，并相信事情会变好。",
    plus: ["在别人看来消极的事情里，我能找到积极的一面。", "即使面对挑战，我依然抱有希望。"],
    minus: ["我总是预想最坏的结果。", "我常想到那些其实不太可能发生的负面结果。"],
  },
  {
    key: "HUM",
    label: "幽默",
    blurb: "你能用轻松的方式化解紧张，也让他人感到愉快。",
    plus: ["我用笑声点亮别人的一天。", "即使气氛沉闷，我也能保持幽默感。"],
    minus: ["我并不是一个有幽默感的人。", "和我相处没什么趣味。"],
  },
  {
    key: "PEV",
    label: "勤勉",
    blurb: "你愿意把一件事做完，即使过程比预想中更漫长。",
    plus: ["事情没做完，我不会放弃。", "即使遇到阻碍，我也会把事情完成。"],
    minus: ["我常常半途而废。", "我很容易放弃。"],
  },
  {
    key: "INT",
    label: "诚实",
    blurb: "你重视真实与可信，不愿意用谎言换取方便。",
    plus: ["别人信任我能守住秘密。", "我会信守承诺。"],
    minus: ["为了摆脱麻烦，我会说谎。", "我会欺骗信任我的人。"],
  },
  {
    key: "JUD",
    label: "判断力",
    blurb: "你做决定时会退一步思考，权衡证据与后果。",
    plus: ["做决定时我会权衡利弊。", "朋友们看重我的判断力。"],
    minus: ["我不太会批判性地思考事情。", "做决定时我很少考虑不同的可能性。"],
  },
  {
    key: "KIN",
    label: "善良",
    blurb: "你对他人的处境敏感，并愿意实际地提供帮助。",
    plus: ["我总能抽出时间帮助朋友。", "我会特意去安慰情绪低落的人。"],
    minus: ["别人跟我讲自己的问题时，我会不耐烦。", "我只对对我好的人友善。"],
  },
  {
    key: "LEA",
    label: "领导力",
    blurb: "你能让一群人朝同一个方向前进，并让人感到被尊重。",
    plus: ["我擅长帮助大家协同工作。", "别人说我是一个坚定而公正的领导者。"],
    minus: ["我很难让别人一起合作。", "我不擅长带领一个团队。"],
  },
  {
    key: "LER",
    label: "好学",
    blurb: "你享受掌握新知识的过程，学习本身就是回报。",
    plus: ["我是一个终身学习者。", "学到新东西时我会很兴奋。"],
    minus: ["我不喜欢学习新事物。", "我不会为了兴趣去读非虚构类的书。"],
  },
  {
    key: "MOD",
    label: "谦逊",
    blurb: "你不急于把自己放在中心，让成就由事实说话。",
    plus: ["我不会吹嘘自己的成就。", "没有人会用「傲慢」来形容我。"],
    minus: ["我喜欢在人群中引人注目。", "我喜欢谈论自己。"],
  },
  {
    key: "ORI",
    label: "创造力",
    blurb: "你习惯用新的角度重组问题，产出属于自己的答案。",
    plus: ["我总能想出新的做事方式。", "我是一个有原创想法的人。"],
    minus: ["别人不觉得我有什么新颖的想法。", "我没有什么做原创之事的冲动。"],
  },
  {
    key: "PER",
    label: "洞察力",
    blurb: "你能从经验里提炼出对他人有用的看法。",
    plus: ["我对人生有成熟的看法。", "别人认为我是一个有智慧的人。"],
    minus: ["我不太擅长判断什么才是真正重要的。", "很少有人来向我寻求建议。"],
  },
  {
    key: "PRU",
    label: "审慎",
    blurb: "你在行动前会评估风险，很少被一时冲动带走。",
    plus: ["我认为稳妥总比后悔好。", "我做选择很谨慎。"],
    minus: ["我常常没想清楚后果就行动。", "我喜欢冒险。"],
  },
  {
    key: "REG",
    label: "自律",
    blurb: "你能管理自己的欲望与节奏，为长期目标让路。",
    plus: [
      "我是一个高度自律的人。",
      "即使某件事当下让我舒服，只要长期对我不好，我也会放弃它。",
    ],
    minus: ["我会被过度消费或进食的冲动支配。", "我会向自己的冲动妥协。"],
  },
  {
    key: "SIQ",
    label: "社交智慧",
    blurb: "你能读懂言外之意，也知道在什么时刻说什么话。",
    plus: ["我善于察觉别人的感受。", "我知道该说什么能让人感觉好一些。"],
    minus: ["在陌生的社交场合里，我不知道该怎么应对。", "我很难猜到别人会有什么反应。"],
  },
  {
    key: "SPI",
    label: "灵性",
    blurb: "你相信生活有超出日常层面的意义，并据此安放自己。",
    plus: ["我是一个有精神追求的人。", "我相信每个人都有自己存在的意义。"],
    minus: ["我觉得人生没有意义。", "我不相信存在某种超越性的力量。"],
  },
  {
    key: "VAL",
    label: "勇气",
    blurb: "即使代价明确，你也愿意为认为正确的事站出来。",
    plus: ["面对强烈的反对，我也常常表明立场。", "我不犹豫表达不受欢迎的观点。"],
    minus: ["我不会为自己的信念挺身而出。", "如果可能带来负面后果，我就不会坦率说出想法。"],
  },
  {
    key: "ZES",
    label: "热忱",
    blurb: "你对生活有饱满的能量，事情在你手里容易被点燃。",
    plus: ["我醒来时会为新一天的可能性感到兴奋。", "我期待每一个新的一天。"],
    minus: ["别人会形容我脾气不好。", "我没什么精力。"],
  },
];

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 交错排列：让相邻题目尽量来自不同优势项，避免作答时产生规律。 */
function interleave(items: Question[]): Question[] {
  const rand = mulberry32(20260101);
  const pool = [...items];
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool;
}

const raw: Question[] = [];
for (const def of DEFS) {
  const all: Array<[string, boolean]> = [
    [def.plus[0], false],
    [def.plus[1], false],
    [def.minus[0], true],
    [def.minus[1], true],
  ];
  for (const [text, reverse] of all) {
    raw.push({ id: `v${raw.length + 1}`, text, dim: def.key, reverse });
  }
}

export const viar96: Instrument = {
  id: "viar96",
  index: "02",
  name: "性格优势",
  english: "IPIP-VIA-R-96",
  tagline: "二十四项优势，找出你最自然的用力方式",
  description:
    "取材于公有领域的 IPIP-VIA-R 简短量表，96 道题平均分布在 24 项性格优势上，用于识别你的标志性优势。",
  meta: "96 题 · 约 15 分钟",
  scaleMax: 5,
  scale: [
    { value: 1, label: "非常不符合" },
    { value: 2, label: "比较不符合" },
    { value: 3, label: "说不清" },
    { value: 4, label: "比较符合" },
    { value: 5, label: "非常符合" },
  ],
  instruction: "请按你平时大多数时候的样子作答。有些题目听起来很像，那是在从不同角度确认同一件事。",
  dimensions: DEFS.map((d) => ({ key: d.key, label: d.label, blurb: d.blurb })),
  questions: interleave(raw),
};

export const VIAR_NOTES: Record<string, string> = Object.fromEntries(
  DEFS.map((d) => [d.key, d.blurb]),
);
