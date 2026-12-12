import "./styles.css";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import { INSTRUMENTS } from "./data";
import type { DimScore, Instrument, ScoreReport } from "./data/types";
import { BFFM_NOTES } from "./data/bffm50";
import { VIAR_NOTES } from "./data/viar96";
import { DASS_BANDS } from "./data/dass21";
import { scoreInstrument } from "./lib/score";

const root = document.querySelector<HTMLDivElement>("#app");
if (!root) throw new Error("#app missing");

const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const RUN_KEY = "prk.run.v5";
const CLASS_KEY = "prk.classes.v1";
const TOTAL = INSTRUMENTS.reduce((sum, i) => sum + i.questions.length, 0);
const ESTIMATED_MINUTES = 26;
const MAX_PEOPLE = 4;

type Answers = Array<number | null>;
type Phase = "ready" | "test" | "result";
type ResultEntry = { instrument: Instrument; report: ScoreReport };

type Pane = {
  answers: Answers;
  cursor: number;
  phase: Phase;
  studentId: string;
  error: string;
  entries: ResultEntry[] | null;
};

type Group = { seed: number; classId: string; count: number; panes: Pane[] };
type SequenceItem = { inst: number; qi: number };

type ClassRecord = {
  studentId: string;
  finishedAt: string;
  bffm: Record<string, number>;
  dass: Record<string, number>;
  strengths: Record<string, number>;
};

type ClassFile = {
  id: string;
  name: string;
  count: number;
  createdAt: string;
  exportedAt: string | null;
  records: ClassRecord[];
};

type Modal = { title: string; lines: string[]; path?: string } | null;

let classes: ClassFile[] = loadClasses();
let current: ClassFile | null = null;
let group: Group | null = null;
let mode: "home" | "group" | "locked" = "home";
let selectedCount = 1;
let modal: Modal = null;

const busy = new Set<number>();
const computing = new Set<number>();
const covered = new Set<number>();
const seqCache = new Map<number, SequenceItem[]>();

/* ----------------------------------- auth --------------------------------- */

const AUTH_KEY = "prk.auth.v1";
const PBKDF2_ITERATIONS = 150000;
const IDLE_LOCK_MS = 8 * 60 * 1000;

type Auth = {
  salt: string;
  hash: string;
  iterations: number;
  recoverySalt: string;
  recoveryHash: string;
  createdAt: string;
};

let auth: Auth | null = loadAuth();
let unlocked = auth === null;
let lockView: "setup" | "unlock" | "recovery" | "reset" | "code" = auth ? "unlock" : "setup";
let lockError = "";
let pendingRecovery = "";
let authFailures = 0;
let exportAuth: { error: string } | null = null;
let idleTimer = 0;

/* ---------------------------------- utils --------------------------------- */

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const fmt = (n: number, digits = 1) => (Number.isInteger(n) ? String(n) : n.toFixed(digits));

function hashSeed(seed: number, personIndex: number, order: number): number {
  let h = (seed ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (personIndex + 1), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (order + 1), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 15)) >>> 0;
}

function shuffle<T>(items: T[], seed: number): T[] {
  const out = items.slice();
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const pad = (n: number) => String(n).padStart(2, "0");

function stamp(d: Date) {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

function readable(d: Date) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function defaultClassName() {
  const now = new Date();
  return `班级 ${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
}

function remainingText(cursor: number) {
  const left = Math.max(0, TOTAL - cursor);
  const minutes = Math.max(1, Math.round((left * ESTIMATED_MINUTES) / TOTAL));
  return `还剩 ${left} 题 · 约 ${minutes} 分钟`;
}

/* ---------------------------------- crypto -------------------------------- */

function loadAuth(): Auth | null {
  try {
    const raw = localStorage.getItem(AUTH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Auth;
    if (!parsed.salt || !parsed.hash || !parsed.iterations) return null;
    if (!parsed.recoverySalt || !parsed.recoveryHash) return null;
    return parsed;
  } catch {
    return null;
  }
}

function randomBytes(n: number): Uint8Array {
  const arr = new Uint8Array(n);
  crypto.getRandomValues(arr);
  return arr;
}

function toB64(bytes: Uint8Array): string {
  let text = "";
  bytes.forEach((b) => {
    text += String.fromCharCode(b);
  });
  return btoa(text);
}

function fromB64(text: string): Uint8Array {
  const raw = atob(text);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

async function derive(secret: string, saltB64: string, iterations: number): Promise<string> {
  if (!crypto?.subtle) throw new Error("当前系统不支持密码加密");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: fromB64(saltB64) as unknown as BufferSource, iterations, hash: "SHA-256" },
    key,
    256,
  );
  return toB64(new Uint8Array(bits));
}

function makeRecoveryCode(): string {
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  const bytes = randomBytes(8);
  let out = "";
  for (let i = 0; i < 8; i += 1) out += alphabet[bytes[i] % alphabet.length];
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

function passwordProblem(password: string, confirm: string): string {
  if (password.length < 6) return "至少 6 位";
  if (password !== confirm) return "两次输入不一致";
  const weak = [
    "123456",
    "654321",
    "111111",
    "000000",
    "888888",
    "666666",
    "999999",
    "123123",
    "520520",
    "abc123",
    "password",
    "admin123",
    "qwerty",
    "iloveyou",
    "1234567",
    "12345678",
    "123456789",
    "abc123456",
  ];
  if (weak.includes(password.toLowerCase())) return "这个密码学生很容易猜到，请换一个";
  if (/^(.)\1+$/.test(password)) return "不要使用重复的同一位字符";
  if (/^(012345|123456|234567|345678|456789|567890)/.test(password)) return "不要使用连续数字";
  return "";
}

function normalizeRecovery(code: string): string {
  return code.replace(/[\s-]/g, "").toUpperCase();
}

async function savePassword(password: string) {
  const iterations = PBKDF2_ITERATIONS;
  const salt = toB64(randomBytes(16));
  const hash = await derive(password, salt, iterations);
  const recovery = makeRecoveryCode();
  const recoverySalt = toB64(randomBytes(16));
  const recoveryHash = await derive(normalizeRecovery(recovery), recoverySalt, iterations);

  auth = { salt, hash, iterations, recoverySalt, recoveryHash, createdAt: new Date().toISOString() };
  try {
    localStorage.setItem(AUTH_KEY, JSON.stringify(auth));
  } catch {
    /* ignore */
  }
  pendingRecovery = recovery;
  lockView = "code";
  lockError = "";
  unlocked = false;
  render();
}

async function verifyPassword(password: string): Promise<boolean> {
  if (!auth) return false;
  const hash = await derive(password, auth.salt, auth.iterations);
  return hash === auth.hash;
}

async function verifyRecovery(code: string): Promise<boolean> {
  if (!auth) return false;
  const normalized = normalizeRecovery(code);
  if (normalized.length !== 8) return false;
  const hash = await derive(normalized, auth.recoverySalt, auth.iterations);
  return hash === auth.recoveryHash;
}

async function guardDelay() {
  if (authFailures <= 0) return;
  const wait = Math.min(1500, 250 * authFailures);
  await new Promise((resolve) => window.setTimeout(resolve, wait));
}

/* ------------------------------ class storage ----------------------------- */

function loadClasses(): ClassFile[] {
  try {
    const raw = localStorage.getItem(CLASS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ClassFile[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((c) => c && typeof c.id === "string" && Array.isArray(c.records));
  } catch {
    return [];
  }
}

function saveClasses() {
  try {
    localStorage.setItem(CLASS_KEY, JSON.stringify(classes));
  } catch {
    /* ignore */
  }
}

function createClass(name: string, count: number): ClassFile {
  const now = new Date();
  const cls: ClassFile = {
    id: `${now.getTime()}`,
    name,
    count,
    createdAt: now.toISOString(),
    exportedAt: null,
    records: [],
  };
  classes.unshift(cls);
  saveClasses();
  return cls;
}

function upsertRecord(record: ClassRecord) {
  if (!current) return;
  current.records = [...current.records.filter((r) => r.studentId !== record.studentId), record].sort((a, b) =>
    a.studentId.localeCompare(b.studentId, "zh-CN", { numeric: true }),
  );
  current.exportedAt = null;
  saveClasses();
}

function pendingClass(): ClassFile | null {
  return classes.find((c) => !c.exportedAt && c.records.length > 0) ?? null;
}

/* -------------------------------- sequences ------------------------------- */

function instrumentOrder(personIndex: number, instIndex: number): number[] {
  const inst = INSTRUMENTS[instIndex];
  return shuffle(
    inst.questions.map((_, i) => i),
    hashSeed(group!.seed, personIndex, instIndex),
  );
}

function buildSequence(personIndex: number): SequenceItem[] {
  const items: SequenceItem[] = [];
  INSTRUMENTS.forEach((_, ii) => {
    for (const qi of instrumentOrder(personIndex, ii)) items.push({ inst: ii, qi });
  });
  return shuffle(items, hashSeed(group!.seed, personIndex, 9));
}

function seqFor(personIndex: number): SequenceItem[] {
  let seq = seqCache.get(personIndex);
  if (!seq) {
    seq = buildSequence(personIndex);
    seqCache.set(personIndex, seq);
  }
  return seq;
}

function answersFor(personIndex: number, instIndex: number): Answers {
  const seq = seqFor(personIndex);
  const inst = INSTRUMENTS[instIndex];
  const arr: Answers = new Array(inst.questions.length).fill(null);
  const pane = group!.panes[personIndex];
  seq.forEach((item, pos) => {
    if (item.inst === instIndex) arr[item.qi] = pane.answers[pos];
  });
  return arr;
}

/* ---------------------------------- draft --------------------------------- */

function readDraft(): Group | null {
  try {
    const raw = localStorage.getItem(RUN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Group;
    if (!parsed || typeof parsed.seed !== "number") return null;
    if (typeof parsed.classId !== "string") return null;
    if (!classes.some((c) => c.id === parsed.classId)) return null;
    if (parsed.count < 1 || parsed.count > MAX_PEOPLE) return null;
    if (!Array.isArray(parsed.panes) || parsed.panes.length !== parsed.count) return null;
    for (const pane of parsed.panes) {
      if (!Array.isArray(pane.answers) || pane.answers.length !== TOTAL) return null;
      if (pane.cursor < 0 || pane.cursor >= TOTAL) return null;
      if (pane.phase !== "ready" && pane.phase !== "test" && pane.phase !== "result") return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function saveDraft() {
  if (!group) return;
  try {
    const payload = {
      ...group,
      panes: group.panes.map((p) => ({
        answers: p.answers,
        cursor: p.cursor,
        phase: p.phase,
        studentId: p.studentId,
        error: "",
        entries: null,
      })),
    };
    localStorage.setItem(RUN_KEY, JSON.stringify(payload));
  } catch {
    /* ignore */
  }
}

function clearDraft() {
  try {
    localStorage.removeItem(RUN_KEY);
  } catch {
    /* ignore */
  }
}

/* ---------------------------------- shell --------------------------------- */

function header(): string {
  return `
    <header class="topbar" data-tauri-drag-region>
      <button class="wordmark" data-act="home" aria-label="回到首页">
        <span class="wordmark-name">PersonaRank</span>
        <span class="wordmark-badge">PRK</span>
      </button>
      <span class="topbar-note" data-tauri-drag-region>本地运行 · 数据不离开这台电脑</span>
      <div class="win-controls">
        ${
          auth && unlocked
            ? `<button class="win-btn" data-act="lock" aria-label="锁定" title="锁定">
                 <svg viewBox="0 0 12 12" aria-hidden="true"><rect x="2.6" y="5.4" width="6.8" height="5.2" rx="1"/><path d="M4.2 5.4V3.9a1.8 1.8 0 0 1 3.6 0v1.5"/></svg>
               </button>`
            : ""
        }
        <button class="win-btn" data-win="min" aria-label="最小化" title="最小化">
          <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M1 5h8" /></svg>
        </button>
        <button class="win-btn" data-win="max" aria-label="最大化" title="最大化">
          <svg viewBox="0 0 10 10" aria-hidden="true"><rect x="1.5" y="1.5" width="7" height="7" /></svg>
        </button>
        <button class="win-btn win-close" data-win="close" aria-label="关闭" title="关闭">
          <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M1.8 1.8l6.4 6.4M8.2 1.8l-6.4 6.4" /></svg>
        </button>
      </div>
    </header>
  `;
}

function footer(): string {
  return `
    <footer class="foot">
      <p>条目来自公有领域的 IPIP 与 DASS-21；结果仅供自我了解，不构成诊断或医疗建议。</p>
    </footer>
  `;
}

function modalHTML(): string {
  if (!modal) return "";
  return `
    <div class="modal-backdrop" data-act="modal-close">
      <div class="modal" data-stop="1" role="dialog" aria-modal="true" aria-label="${esc(modal.title)}">
        <p class="eyebrow">${esc(modal.title)}</p>
        ${modal.lines.map((line) => `<p class="modal-line">${esc(line)}</p>`).join("")}
        ${modal.path ? `<p class="modal-path">${esc(modal.path)}</p>` : ""}
        <div class="modal-actions">
          ${modal.path ? `<button class="btn primary" data-act="reveal">打开文件夹</button>` : ""}
          <button class="btn ghost" data-act="modal-close">关闭</button>
        </div>
      </div>
    </div>`;
}

function paint(inner: string, withFooter = true) {
  root!.innerHTML = `${header()}<div class="stage">${inner}</div>${withFooter ? footer() : ""}${modalHTML()}${exportAuthHTML()}`;
}

function exportAuthHTML(): string {
  if (!exportAuth) return "";
  const line = current ? `${current.name} · ${current.records.length} 人` : "";
  return `
    <div class="modal-backdrop">
      <div class="modal" data-stop="1" role="dialog" aria-modal="true" aria-label="导出前确认">
        <p class="eyebrow">导出前确认</p>
        <p class="modal-line">${esc(line)}</p>
        <p class="modal-line">请输入管理密码。文件会保存到桌面「PersonaRank 导出」。</p>
        <input class="field" id="exportPw" type="password" placeholder="管理密码" autocomplete="off" />
        ${exportAuth.error ? `<p class="field-error">${esc(exportAuth.error)}</p>` : ""}
        <div class="modal-actions">
          <button class="btn primary" type="button" data-act="export-confirm">确认导出</button>
          <button class="btn ghost" type="button" data-act="export-cancel">取消</button>
        </div>
      </div>
    </div>`;
}

/* ---------------------------------- home ---------------------------------- */

function renderHome() {
  mode = "home";
  group = null;
  current = null;
  covered.clear();
  document.body.classList.remove("board-mode");
  document.title = "PersonaRank";

  const draft = readDraft();
  const draftClass = draft ? classes.find((c) => c.id === draft.classId) : null;
  const pending = pendingClass();

  let resume = "";
  if (draft && draftClass) {
    const done = draft.panes.filter((p) => p.phase === "result").length;
    resume = `
      <div class="resume" role="status">
        <button class="resume-main" data-act="resume-run">
          <span class="resume-dot"></span>
          <span>继续作答 · ${esc(draftClass.name)} <span class="resume-count">${done} / ${draft.count}</span></span>
        </button>
        <button class="resume-clear" data-act="discard-run" aria-label="丢弃本轮作答">丢弃</button>
      </div>`;
  } else if (pending) {
    resume = `
      <div class="resume" role="status">
        <button class="resume-main" data-act="resume-class" data-id="${pending.id}">
          <span class="resume-dot"></span>
          <span>继续本班 · ${esc(pending.name)} <span class="resume-count">已存 ${pending.records.length} 人</span></span>
        </button>
      </div>`;
  }

  const counts = Array.from({ length: MAX_PEOPLE }, (_, i) => i + 1)
    .map(
      (n) => `
        <button class="count ${n === selectedCount ? "is-on" : ""}" role="radio"
          aria-checked="${n === selectedCount}" data-count="${n}">${n} 人</button>`,
    )
    .join("");

  paint(`
    <main class="view home">
      <section class="hero">
        <p class="eyebrow">PersonaRank · 班级测评</p>
        <h1>先看清自己，<br />再决定往哪里走。</h1>
        <p class="lede">三份量表混成一套题，约 ${ESTIMATED_MINUTES} 分钟；数据留在本机，按班级分别导出。</p>
      </section>

      ${resume}

      <section class="setup">
        <div class="setup-head">
          <span class="setup-label">班级名称</span>
          <span class="setup-note">导出只包含这个班</span>
        </div>
        <input id="className" class="field" maxlength="30" placeholder="例如 高一(3)班" />

        <div class="setup-head setup-gap">
          <span class="setup-label">一起做的人数</span>
          <span class="setup-note">多人并行，各自独立</span>
        </div>
        <div class="count-row" role="radiogroup" aria-label="一起做的人数">
          ${counts}
        </div>
        <button class="btn primary start-btn" data-act="start-new">开始新一批</button>
      </section>
    </main>
  `);
}

/* --------------------------------- group ---------------------------------- */

function startRun(cls: ClassFile, count: number, draft?: Group) {
  current = cls;
  if (draft) {
    group = draft;
  } else {
    const panes: Pane[] = Array.from({ length: count }, () => ({
      answers: new Array(TOTAL).fill(null),
      cursor: 0,
      phase: "ready" as Phase,
      studentId: "",
      error: "",
      entries: null,
    }));
    group = {
      seed: Math.floor(Math.random() * 0xffffffff) >>> 0,
      classId: cls.id,
      count,
      panes,
    };
  }
  selectedCount = group.count;
  mode = "group";
  seqCache.clear();
  covered.clear();
  document.body.classList.toggle("board-mode", group.count > 1);
  renderApp();
}

function startNewClass() {
  const nameEl = root!.querySelector<HTMLInputElement>("#className");
  const name = (nameEl?.value ?? "").trim() || defaultClassName();
  const cls = createClass(name, selectedCount);
  clearDraft();
  startRun(cls, selectedCount);
}

function renderApp() {
  if (!group || !current) return;
  if (group.count === 1) renderSingle();
  else renderBoard();
}

function isDuplicateId(studentId: string, index: number): boolean {
  if (!group || !current) return false;
  if (current.records.some((r) => r.studentId === studentId)) return true;
  return group.panes.some((p, i) => i !== index && p.studentId.trim() === studentId && p.phase !== "ready");
}

/* -------------------------------- single ---------------------------------- */

function renderSingle() {
  const pane = group!.panes[0];
  const cls = current!;

  if (pane.phase === "ready") {
    paint(`
      <main class="view ready">
        <p class="eyebrow">${esc(cls.name)}</p>
        <h1>输入学号，开始作答。</h1>
        <p class="lede">三份量表混成一套 ${TOTAL} 题，约 ${ESTIMATED_MINUTES} 分钟。</p>
        <div class="single-id">
          <input class="field field-lg" data-i="0" inputmode="numeric" maxlength="20"
            placeholder="学号" value="${esc(pane.studentId)}" aria-label="学号" />
          ${pane.error ? `<p class="field-error">${esc(pane.error)}</p>` : ""}
          <button class="btn primary" data-act="begin" data-i="0">开始</button>
        </div>
      </main>
    `);
    requestAnimationFrame(() => root!.querySelector<HTMLInputElement>(".field-lg")?.focus());
    return;
  }

  if (pane.phase === "result") {
    if (!pane.entries) {
      paint(`<main class="view result"><p class="lede">正在计算…</p></main>`);
      void computeEntries(0);
      return;
    }
    renderSingleResult(pane);
    return;
  }

  const item = seqFor(0)[pane.cursor];
  const inst = INSTRUMENTS[item.inst];
  const q = inst.questions[item.qi];
  const percent = (pane.cursor / TOTAL) * 100;

  paint(`
    <main class="view test">
      <div class="test-bar">
        <button class="text-btn" data-act="quit">← 退出</button>
        <div class="test-caption">
          <span>${esc(pane.studentId)}</span>
          <span class="sep"></span>
          <span class="test-counter">${pane.cursor + 1} / ${TOTAL}</span>
        </div>
        <button class="text-btn" data-act="prev" data-i="0" ${pane.cursor === 0 ? "disabled" : ""}>上一题</button>
      </div>

      <div class="progress" role="progressbar" aria-label="总进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(percent)}">
        <span class="progress-fill" style="width:${percent}%"></span>
      </div>

      <section class="panel question-panel">
        <p class="q-kicker">${remainingText(pane.cursor)}</p>
        <h2 class="q-text">${esc(q.text)}</h2>
        <div class="options" role="radiogroup" aria-label="选择最符合的程度">
          ${inst.scale
            .map(
              (s) => `
            <button class="option ${pane.answers[pane.cursor] === s.value ? "is-selected" : ""}"
              type="button" role="radio" aria-checked="${pane.answers[pane.cursor] === s.value}"
              data-act="answer" data-i="0" data-v="${s.value}">
              <span class="option-key">${s.value}</span>
              <span class="option-label">${esc(s.label)}</span>
            </button>`,
            )
            .join("")}
        </div>
        <p class="q-hint">按数字键选择；中途退出不会丢数据</p>
      </section>
    </main>
  `);
}

function renderSingleResult(pane: Pane) {
  const entries = pane.entries!;
  const titles: Record<string, string> = {
    bffm50: "人格倾向",
    viar96: "标志性优势",
    dass21: "最近一周的状态",
  };

  const sections = entries
    .map((entry, i) => {
      const body =
        entry.instrument.id === "bffm50"
          ? bffmBody(entry.instrument, entry.report)
          : entry.instrument.id === "viar96"
            ? viaBody(entry.instrument, entry.report)
            : dassBody(entry.instrument, entry.report);
      return `
        <section class="result-section">
          <header class="section-head">
            <span class="section-index">${String(i + 1).padStart(2, "0")}</span>
            <h2>${esc(titles[entry.instrument.id])}</h2>
            <span class="section-meta">${esc(entry.instrument.english)}</span>
          </header>
          ${body}
        </section>`;
    })
    .join("");

  paint(`
    <main class="view result">
      <section class="result-head">
        <p class="eyebrow">${esc(current!.name)} · 已完成</p>
        <h1>学号 ${esc(pane.studentId)} 的结果</h1>
        <p class="lede">已保存到本班数据，导出时一并写入 Excel。</p>
      </section>

      <div class="result-sections">${sections}</div>

      <div class="scale-notes">
        <p><strong>大五</strong> 位置得分把该维度原始总分（10–50）映射到 0–100，不是人群百分位。</p>
        <p><strong>优势</strong> 每项 1.00–5.00，由 4 道题平均得出，其中 2 道为反向计分。</p>
        <p><strong>状态</strong> 分数为分量表 7 题之和 ×2，范围 0–42，描述最近一周。</p>
      </div>

      <div class="actions">
        <button class="btn primary" data-act="export">导出本班 Excel</button>
        <button class="btn ghost" data-act="next-student" data-i="0">下一位</button>
        <button class="btn ghost" data-act="home">回到首页</button>
      </div>
    </main>
  `);

  requestAnimationFrame(() => {
    for (const fill of Array.from(root!.querySelectorAll<HTMLElement>(".fill"))) {
      fill.style.width = `${fill.dataset.w ?? "0"}%`;
    }
  });
}

/* --------------------------------- board ---------------------------------- */

function renderBoard() {
  const g = group!;
  const cls = current!;

  paint(
    `
    <main class="board" data-count="${g.count}" style="--count:${g.count}">
      <div class="board-bar">
        <span class="board-label">${esc(cls.name)} · ${g.count} 人并行</span>
        <span class="board-meta">已存 ${cls.records.length} 人</span>
        <span class="board-spacer"></span>
        <button class="text-btn" data-act="export" ${cls.records.length === 0 ? "disabled" : ""}>导出 Excel</button>
        <button class="text-btn" data-act="switch-class">换班</button>
      </div>
      ${g.panes.map((_, i) => `<section class="pane" data-i="${i}">${paneBody(i)}</section>`).join("")}
    </main>
  `,
    false,
  );

  requestAnimationFrame(() => {
    for (const fill of Array.from(root!.querySelectorAll<HTMLElement>(".pane-fill[data-w]"))) {
      fill.style.width = `${fill.dataset.w ?? "0"}%`;
    }
  });
}

function paneBody(i: number): string {
  const g = group!;
  const pane = g.panes[i];
  const percent = pane.phase === "result" ? 100 : (pane.cursor / TOTAL) * 100;
  const status =
    pane.phase === "result" ? "已完成" : pane.phase === "ready" ? "待开始" : `${pane.cursor + 1} / ${TOTAL}`;

  const head = `
    <header class="pane-head">
      <span class="pane-no">${i + 1}</span>
      <span class="pane-name">${pane.studentId ? esc(pane.studentId) : `参与者 ${i + 1}`}</span>
      <span class="pane-meta">${status}</span>
    </header>
    <div class="pane-progress"><span class="pane-fill" style="width:${percent.toFixed(1)}%"></span></div>
  `;

  if (covered.has(i)) {
    return `${head}
      <div class="pane-body">
        <button class="veil" data-act="toggle-cover" data-i="${i}">
          <span class="veil-mark"></span>
          <span class="veil-title">已遮住</span>
          <span class="veil-hint">轻点显示</span>
        </button>
      </div>`;
  }

  if (pane.phase === "ready") {
    return `${head}
      <div class="pane-body">
        <div class="pane-center">
          <p class="pane-kicker">参与者 ${i + 1}</p>
          <h3 class="pane-q">输入学号，开始作答。</h3>
          <input class="field" data-i="${i}" inputmode="numeric" maxlength="20"
            placeholder="学号" value="${esc(pane.studentId)}" aria-label="学号" />
          ${pane.error ? `<p class="field-error">${esc(pane.error)}</p>` : ""}
          <button class="mini-primary" data-act="begin" data-i="${i}">开始</button>
        </div>
      </div>`;
  }

  if (pane.phase === "result") {
    if (!pane.entries) {
      void computeEntries(i);
      return `${head}<div class="pane-body"><p class="pane-desc">正在计算…</p></div>`;
    }
    return `${head}<div class="pane-body">${paneResult(i, pane.entries)}</div>`;
  }

  const item = seqFor(i)[pane.cursor];
  const inst = INSTRUMENTS[item.inst];
  const q = inst.questions[item.qi];

  return `${head}
    <div class="pane-body">
      <div class="pane-test">
        <div class="pane-question">
          <p class="pane-kicker">${remainingText(pane.cursor)}</p>
          <h3 class="pane-q">${esc(q.text)}</h3>
        </div>
        <div class="pane-options" role="radiogroup" aria-label="选择最符合的程度">
          ${inst.scale
            .map(
              (s) => `
            <button class="pane-option ${pane.answers[pane.cursor] === s.value ? "is-selected" : ""}"
              type="button" role="radio" aria-checked="${pane.answers[pane.cursor] === s.value}"
              data-act="answer" data-i="${i}" data-v="${s.value}">
              <span class="k">${s.value}</span>
              <span class="l">${esc(s.label)}</span>
            </button>`,
            )
            .join("")}
        </div>
        <div class="pane-nav">
          <button class="mini-btn" data-act="prev" data-i="${i}" ${pane.cursor === 0 ? "disabled" : ""}>上一题</button>
          <button class="mini-btn" data-act="toggle-cover" data-i="${i}">遮住</button>
        </div>
      </div>
    </div>`;
}

function paneResult(i: number, entries: ResultEntry[]): string {
  const pane = group!.panes[i];
  const bffm = entries.find((e) => e.instrument.id === "bffm50")!;
  const viar = entries.find((e) => e.instrument.id === "viar96")!;
  const dass = entries.find((e) => e.instrument.id === "dass21")!;

  const bffmRows = bffm.instrument.dimensions
    .map((dim) => {
      const d = bffm.report.dims.find((x) => x.key === dim.key);
      if (!d) return "";
      return `
        <div class="pane-row">
          <span class="pane-row-label">${esc(dim.label)}</span>
          <span class="pane-row-value">${fmt(d.score)}</span>
        </div>
        <div class="pane-track"><span class="pane-fill" data-w="${d.score}"></span></div>`;
    })
    .join("");

  const viarSorted = [...viar.report.dims].sort((a, b) => b.raw - a.raw).slice(0, 5);
  const viarRows = viarSorted
    .map((d, n) => {
      const label = viar.instrument.dimensions.find((x) => x.key === d.key)?.label ?? d.key;
      return `
        <div class="pane-list">
          <span class="pane-list-rank">${String(n + 1).padStart(2, "0")}</span>
          <span class="pane-list-label">${esc(label)}</span>
          <span class="pane-list-value">${d.raw.toFixed(2)}</span>
        </div>`;
    })
    .join("");

  const dassRows = dass.instrument.dimensions
    .map((dim) => {
      const d = dass.report.dims.find((x) => x.key === dim.key);
      if (!d) return "";
      const bands = DASS_BANDS[dim.key];
      const band = bands.find((b) => d.raw <= b.upTo) ?? bands[bands.length - 1];
      const percent = Math.min(100, (d.raw / 42) * 100);
      return `
        <div class="pane-row">
          <span class="pane-row-label">${esc(dim.label)}</span>
          <span class="pane-row-value">${d.raw}<span class="pane-unit">/42</span></span>
        </div>
        <div class="pane-track"><span class="pane-fill" data-w="${percent}"></span></div>
        <div class="pane-chip">${esc(band.label)}</div>`;
    })
    .join("");

  return `
    <p class="pane-kicker">已保存 · ${esc(pane.studentId)}</p>
    <section class="pane-section">
      <h4>人格倾向</h4>
      ${bffmRows}
    </section>
    <section class="pane-section">
      <h4>标志性优势</h4>
      ${viarRows}
    </section>
    <section class="pane-section">
      <h4>最近一周</h4>
      ${dassRows}
    </section>
    <div class="pane-foot">
      <button class="mini-btn" data-act="next-student" data-i="${i}">下一位</button>
      <button class="mini-btn" data-act="toggle-cover" data-i="${i}">遮住</button>
    </div>`;
}

/* --------------------------------- scoring -------------------------------- */

async function computeEntries(i: number) {
  const g = group;
  if (!g || computing.has(i)) return;
  computing.add(i);
  const pane = g.panes[i];
  const entries = await Promise.all(
    INSTRUMENTS.map(async (inst, ii) => ({
      instrument: inst,
      report: await scoreInstrument(inst, answersFor(i, ii)),
    })),
  );
  computing.delete(i);
  if (!group || group !== g) return;

  pane.entries = entries;
  pane.phase = "result";
  upsertRecord(buildRecord(pane.studentId, entries));
  saveDraft();
  renderApp();
}

function buildRecord(studentId: string, entries: ResultEntry[]): ClassRecord {
  const bffm = entries.find((e) => e.instrument.id === "bffm50")!;
  const viar = entries.find((e) => e.instrument.id === "viar96")!;
  const dass = entries.find((e) => e.instrument.id === "dass21")!;

  const bffmScores: Record<string, number> = {};
  for (const d of bffm.report.dims) bffmScores[d.key] = d.score;

  const strengths: Record<string, number> = {};
  for (const d of viar.report.dims) strengths[d.key] = d.raw;

  const dassScores: Record<string, number> = {};
  for (const d of dass.report.dims) dassScores[d.key] = d.raw;

  return {
    studentId,
    finishedAt: new Date().toISOString(),
    bffm: bffmScores,
    dass: dassScores,
    strengths,
  };
}

/* ---------------------------------- flow ---------------------------------- */

function startPane(i: number) {
  if (!group || !current) return;
  const pane = group.panes[i];
  const studentId = pane.studentId.trim();
  const fail = (message: string) => {
    pane.error = message;
    renderApp();
    requestAnimationFrame(() => {
      const input = root!.querySelector<HTMLInputElement>(`.field[data-i="${i}"]`);
      input?.focus();
    });
  };

  if (!studentId) return fail("请先输入学号");
  if (isDuplicateId(studentId, i)) return fail("本班已有这个学号");

  pane.studentId = studentId;
  pane.error = "";
  pane.phase = "test";
  pane.cursor = 0;
  pane.answers = new Array(TOTAL).fill(null);
  pane.entries = null;
  saveDraft();
  renderApp();
}

function resetPane(i: number) {
  if (!group) return;
  group.panes[i] = {
    answers: new Array(TOTAL).fill(null),
    cursor: 0,
    phase: "ready",
    studentId: "",
    error: "",
    entries: null,
  };
  covered.delete(i);
  saveDraft();
  renderApp();
}

function choose(i: number, value: number) {
  if (!group || busy.has(i)) return;
  const pane = group.panes[i];
  pane.answers[pane.cursor] = value;
  saveDraft();

  const selected = root!.querySelector<HTMLElement>(`[data-act="answer"][data-i="${i}"][data-v="${value}"]`);
  if (selected) {
    for (const btn of Array.from(root!.querySelectorAll<HTMLElement>(`[data-act="answer"][data-i="${i}"]`))) {
      btn.classList.toggle("is-selected", btn === selected);
      btn.setAttribute("aria-checked", String(btn === selected));
    }
  }

  busy.add(i);
  window.setTimeout(() => {
    advance(i);
    // 触屏上容易连点：作答后短暂冻结输入，避免第二次点击落到下一题
    window.setTimeout(() => busy.delete(i), 320);
  }, 120);
}

function advance(i: number) {
  if (!group) return;
  const pane = group.panes[i];
  if (pane.cursor < TOTAL - 1) {
    pane.cursor += 1;
    saveDraft();
    renderApp();
    return;
  }
  pane.phase = "result";
  pane.entries = null;
  saveDraft();
  renderApp();
}

function goPrevPane(i: number) {
  if (!group || busy.has(i)) return;
  const pane = group.panes[i];
  if (pane.cursor === 0) return;
  pane.cursor -= 1;
  saveDraft();
  renderApp();
}

/* --------------------------------- export --------------------------------- */

function buildSheets(records: ClassRecord[]) {
  const bffmDims = INSTRUMENTS[0].dimensions;
  const viaDims = INSTRUMENTS[1].dimensions;
  const dassDims = INSTRUMENTS[2].dimensions;

  const summaryHeaders = [
    "学号",
    "完成时间",
    ...bffmDims.map((d) => d.label),
    ...dassDims.map((d) => d.label),
    ...Array.from({ length: 5 }, (_, i) => `优势${i + 1}`),
    ...Array.from({ length: 5 }, (_, i) => `优势${i + 1}分`),
  ];

  const rows = records.map((r) => {
    const top = viaDims
      .map((d) => ({ label: d.label, score: r.strengths[d.key] ?? 0 }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);
    return [
      r.studentId,
      readable(new Date(r.finishedAt)),
      ...bffmDims.map((d) => r.bffm[d.key] ?? 0),
      ...dassDims.map((d) => r.dass[d.key] ?? 0),
      ...top.map((t) => t.label),
      ...top.map((t) => t.score),
    ];
  });

  const detailRows = records.map((r) => [r.studentId, ...viaDims.map((d) => r.strengths[d.key] ?? 0)]);

  return [
    {
      name: "汇总",
      headers: summaryHeaders,
      rows,
      widths: [14, 18, 10, 10, 10, 10, 12, 10, 10, 10, 12, 12, 12, 12, 12, 11, 11, 11, 11, 11],
    },
    {
      name: "24项优势",
      headers: ["学号", ...viaDims.map((d) => d.label)],
      rows: detailRows,
      widths: [14, ...viaDims.map(() => 12)],
    },
  ];
}

function requestExport() {
  if (!current || current.records.length === 0) return;
  exportAuth = { error: "" };
  render();
}

async function confirmExport() {
  if (!exportAuth) return;
  const input = root!.querySelector<HTMLInputElement>("#exportPw");
  const password = input?.value ?? "";
  if (!password) {
    exportAuth.error = "请输入密码";
    render();
    return;
  }
  await guardDelay();
  if (!(await verifyPassword(password))) {
    authFailures += 1;
    exportAuth.error = "密码不对";
    render();
    return;
  }
  authFailures = 0;
  exportAuth = null;
  await performExport();
}

async function performExport() {
  if (!current || current.records.length === 0) return;
  const cls = current;
  const fileName = `${cls.name}_${stamp(new Date())}.xlsx`;
  const sheets = buildSheets(cls.records);

  try {
    let path: string;
    if (inTauri) {
      path = await invoke<string>("export_xlsx", { fileName, sheets });
    } else {
      const csv = [
        sheets[0].headers.join(","),
        ...sheets[0].rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")),
      ].join("\n");
      const blob = new Blob([`\ufeff${csv}`], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName.replace(/\.xlsx$/, ".csv");
      a.click();
      URL.revokeObjectURL(url);
      path = "浏览器预览：已下载 CSV";
    }

    cls.exportedAt = new Date().toISOString();
    saveClasses();
    modal = {
      title: "导出完成",
      lines: [`${cls.name} · ${cls.records.length} 人`],
      path,
    };
  } catch (error) {
    modal = { title: "导出失败", lines: [String(error)] };
  }
  render();
}

function render() {
  if (!auth || !unlocked) {
    renderLock(lockView);
    return;
  }
  if (group && current) renderApp();
  else renderHome();
}

function renderLock(view: typeof lockView) {
  lockView = view;
  mode = "locked";
  document.body.classList.remove("board-mode");
  document.title = view === "unlock" ? "PersonaRank · 已锁定" : "PersonaRank";

  let inner = "";

  if (view === "setup" || view === "reset") {
    const isReset = view === "reset";
    inner = `
      <main class="view lock-view">
        <div class="lock-card">
          <p class="eyebrow">${isReset ? "重设密码" : "首次使用"}</p>
          <h1>${isReset ? "设置新密码" : "设置管理密码"}</h1>
          <p class="lede">这个密码用于打开软件和导出数据，请设置一串在座学生猜不到的密码。</p>
          <input class="field" id="pw1" type="password" placeholder="至少 6 位" autocomplete="new-password" />
          <input class="field" id="pw2" type="password" placeholder="再输入一次" autocomplete="new-password" />
          ${lockError ? `<p class="field-error">${esc(lockError)}</p>` : ""}
          <div class="lock-actions">
            <button class="btn primary" data-act="${isReset ? "reset-save" : "setup-save"}">保存</button>
          </div>
          <p class="lock-hint">忘记密码需要用恢复码重设；两者都丢失将无法查看数据。</p>
        </div>
      </main>`;
  } else if (view === "unlock") {
    inner = `
      <main class="view lock-view">
        <div class="lock-card">
          <p class="eyebrow">PersonaRank · 已锁定</p>
          <h1>输入管理密码</h1>
          <p class="lede">数据只在本机，需要密码才能查看或导出。</p>
          <input class="field" id="pw" type="password" placeholder="管理密码" autocomplete="current-password" />
          ${lockError ? `<p class="field-error">${esc(lockError)}</p>` : ""}
          <div class="lock-actions">
            <button class="btn primary" data-act="unlock">解锁</button>
            <button class="link-btn" data-act="forgot">忘记密码？</button>
          </div>
        </div>
      </main>`;
  } else if (view === "recovery") {
    inner = `
      <main class="view lock-view">
        <div class="lock-card">
          <p class="eyebrow">找回访问</p>
          <h1>输入恢复码</h1>
          <p class="lede">设置密码时显示的 8 位恢复码，形如 AB3F-9K2M。</p>
          <input class="field" id="rc" placeholder="XXXX-XXXX" autocomplete="off" />
          ${lockError ? `<p class="field-error">${esc(lockError)}</p>` : ""}
          <div class="lock-actions">
            <button class="btn primary" data-act="recovery-verify">验证</button>
            <button class="link-btn" data-act="forgot-cancel">返回</button>
          </div>
        </div>
      </main>`;
  } else {
    inner = `
      <main class="view lock-view">
        <div class="lock-card">
          <p class="eyebrow">只显示这一次</p>
          <h1>记下恢复码</h1>
          <p class="code-show">${esc(pendingRecovery)}</p>
          <p class="lede">忘记密码时用它重设。请抄在只有你能看到的地方，不要留在这台电脑上。</p>
          <div class="lock-actions">
            <button class="btn primary" data-act="code-ack">我已记下，进入软件</button>
          </div>
        </div>
      </main>`;
  }

  paint(inner, false);
}

async function handleLockAction(act: string) {
  if (act === "setup-save" || act === "reset-save") {
    const pw1 = root!.querySelector<HTMLInputElement>("#pw1")?.value ?? "";
    const pw2 = root!.querySelector<HTMLInputElement>("#pw2")?.value ?? "";
    const problem = passwordProblem(pw1, pw2);
    if (problem) {
      lockError = problem;
      render();
      return;
    }
    try {
      await savePassword(pw1);
    } catch (error) {
      lockError = String(error);
      render();
    }
    return;
  }

  if (act === "unlock") {
    const pw = root!.querySelector<HTMLInputElement>("#pw")?.value ?? "";
    if (!pw) {
      lockError = "请输入密码";
      render();
      return;
    }
    try {
      await guardDelay();
      if (await verifyPassword(pw)) {
        authFailures = 0;
        unlocked = true;
        lockError = "";
        resetIdle();
        render();
      } else {
        authFailures += 1;
        lockError = "密码不对";
        render();
      }
    } catch (error) {
      lockError = String(error);
      render();
    }
    return;
  }

  if (act === "forgot") {
    lockView = "recovery";
    lockError = "";
    render();
    return;
  }

  if (act === "forgot-cancel") {
    lockView = "unlock";
    lockError = "";
    render();
    return;
  }

  if (act === "recovery-verify") {
    const code = root!.querySelector<HTMLInputElement>("#rc")?.value ?? "";
    try {
      await guardDelay();
      if (await verifyRecovery(code)) {
        authFailures = 0;
        lockView = "reset";
        lockError = "";
        render();
      } else {
        authFailures += 1;
        lockError = "恢复码不对";
        render();
      }
    } catch (error) {
      lockError = String(error);
      render();
    }
    return;
  }

  if (act === "code-ack") {
    pendingRecovery = "";
    unlocked = true;
    lockError = "";
    resetIdle();
    render();
  }
}

function resetIdle() {
  if (idleTimer) window.clearTimeout(idleTimer);
  if (!auth || !unlocked) return;
  idleTimer = window.setTimeout(() => {
    if (!unlocked || modal || exportAuth) return;
    unlocked = false;
    lockView = "unlock";
    lockError = "";
    render();
  }, IDLE_LOCK_MS);
}

/* --------------------------------- result --------------------------------- */

function bffmBody(instrument: Instrument, report: ScoreReport): string {
  const byKey = new Map(report.dims.map((d) => [d.key, d]));
  return `<div class="rows">${instrument.dimensions
    .map((dim) => {
      const d = byKey.get(dim.key);
      if (!d) return "";
      const notes = BFFM_NOTES[dim.key as keyof typeof BFFM_NOTES];
      const level = d.score < 35 ? 0 : d.score < 65 ? 1 : 2;
      return `
        <div class="row">
          <div class="row-head">
            <span class="row-label">${esc(dim.label)}</span>
            <span class="row-value">${fmt(d.score)}<span class="row-unit">/100</span></span>
          </div>
          <div class="track"><span class="fill" data-w="${d.score}"></span></div>
          <p class="row-note">${esc(notes[level])}</p>
        </div>`;
    })
    .join("")}</div>`;
}

function viaBody(instrument: Instrument, report: ScoreReport): string {
  const labelOf = (key: string) => instrument.dimensions.find((d) => d.key === key)?.label ?? key;
  const sorted: DimScore[] = [...report.dims].sort((a, b) => b.raw - a.raw);
  const top = sorted.slice(0, 5);

  return `
    <div class="top5">
      ${top
        .map(
          (d, i) => `
        <div class="top5-item">
          <span class="top5-rank">${String(i + 1).padStart(2, "0")}</span>
          <div class="top5-body">
            <div class="row-head">
              <span class="row-label">${esc(labelOf(d.key))}</span>
              <span class="row-value">${d.raw.toFixed(2)}<span class="row-unit">/5</span></span>
            </div>
            <div class="track"><span class="fill" data-w="${d.score}"></span></div>
            <p class="row-note">${esc(VIAR_NOTES[d.key] ?? "")}</p>
          </div>
        </div>`,
        )
        .join("")}
    </div>
    <details class="more">
      <summary>查看全部 24 项优势</summary>
      <div class="more-body">
        ${sorted
          .map(
            (d, i) => `
          <div class="more-row">
            <span class="more-rank">${String(i + 1).padStart(2, "0")}</span>
            <span class="more-label">${esc(labelOf(d.key))}</span>
            <span class="more-value">${d.raw.toFixed(2)}</span>
          </div>`,
          )
          .join("")}
      </div>
    </details>`;
}

function dassBody(instrument: Instrument, report: ScoreReport): string {
  const byKey = new Map(report.dims.map((d) => [d.key, d]));
  return `<div class="rows">${instrument.dimensions
    .map((dim) => {
      const d = byKey.get(dim.key);
      if (!d) return "";
      const bands = DASS_BANDS[dim.key];
      const band = bands.find((b) => d.raw <= b.upTo) ?? bands[bands.length - 1];
      const percent = Math.min(100, (d.raw / 42) * 100);
      return `
        <div class="row">
          <div class="row-head">
            <span class="row-label">${esc(dim.label)}</span>
            <span class="row-value">${d.raw}<span class="row-unit">/42</span></span>
          </div>
          <div class="track"><span class="fill" data-w="${percent}"></span></div>
          <p class="row-note"><span class="chip">${esc(band.label)}</span>${esc(band.note)}</p>
        </div>`;
    })
    .join("")}</div>`;
}

/* ---------------------------------- events -------------------------------- */

root.addEventListener("click", (event) => {
  const control = (event.target as HTMLElement).closest<HTMLElement>("[data-win]");
  if (!control || !inTauri) return;
  const appWindow = getCurrentWindow();
  switch (control.dataset.win) {
    case "min":
      void appWindow.minimize();
      break;
    case "max":
      void appWindow.toggleMaximize();
      break;
    case "close":
      void appWindow.close();
      break;
    default:
      break;
  }
});

root.addEventListener("click", (event) => {
  const chip = (event.target as HTMLElement).closest<HTMLElement>(".count");
  if (!chip?.dataset.count) return;
  selectedCount = Number(chip.dataset.count);
  for (const btn of Array.from(root!.querySelectorAll<HTMLElement>(".count"))) {
    const on = Number(btn.dataset.count) === selectedCount;
    btn.classList.toggle("is-on", on);
    btn.setAttribute("aria-checked", String(on));
  }
  const start = root!.querySelector<HTMLElement>('[data-act="start-new"]');
  if (start) start.textContent = selectedCount > 1 ? `开始新一批 · 共 ${selectedCount} 人` : "开始新一批";
});

root.addEventListener("input", (event) => {
  const input = event.target as HTMLInputElement;
  if (!input.classList.contains("field")) return;
  const i = Number(input.dataset.i ?? "0");
  if (!group || !group.panes[i]) return;
  group.panes[i].studentId = input.value;
});

root.addEventListener("click", (event) => {
  const target = (event.target as HTMLElement).closest<HTMLElement>("[data-act]");
  if (!target) return;
  const act = target.dataset.act;
  if (!act) return;
  const index = target.dataset.i !== undefined ? Number(target.dataset.i) : -1;
  const stop = (event.target as HTMLElement).closest<HTMLElement>("[data-stop]");

  if (mode === "locked") {
    void handleLockAction(act);
    return;
  }

  switch (act) {
    case "modal-close":
      if (stop) return;
      modal = null;
      render();
      break;
    case "reveal":
      if (modal?.path && inTauri) void invoke("reveal_path", { path: modal.path });
      break;
    case "home":
      saveDraft();
      renderHome();
      break;
    case "quit":
      saveDraft();
      renderHome();
      break;
    case "switch-class":
      saveDraft();
      renderHome();
      break;
    case "lock":
      saveDraft();
      unlocked = false;
      lockView = "unlock";
      lockError = "";
      render();
      break;
    case "export":
      requestExport();
      break;
    case "export-confirm":
      void confirmExport();
      break;
    case "export-cancel":
      exportAuth = null;
      render();
      break;
    case "start-new":
      startNewClass();
      break;
    case "resume-run": {
      const draft = readDraft();
      const cls = draft ? classes.find((c) => c.id === draft.classId) : null;
      if (draft && cls) startRun(cls, draft.count, draft);
      break;
    }
    case "resume-class": {
      const cls = classes.find((c) => c.id === target.dataset.id);
      if (cls) {
        clearDraft();
        startRun(cls, cls.count);
      }
      break;
    }
    case "discard-run":
      clearDraft();
      renderHome();
      break;
    case "begin":
      if (index >= 0) startPane(index);
      break;
    case "prev":
      if (index >= 0) goPrevPane(index);
      break;
    case "next-student":
      if (index >= 0) resetPane(index);
      break;
    case "toggle-cover":
      if (index >= 0) {
        if (covered.has(index)) covered.delete(index);
        else covered.add(index);
        renderApp();
      }
      break;
    case "answer":
      if (index >= 0 && target.dataset.v) choose(index, Number(target.dataset.v));
      break;
    default:
      break;
  }
});

document.addEventListener("keydown", (event) => {
  if (mode === "locked" && event.key === "Enter") {
    const act =
      lockView === "setup"
        ? "setup-save"
        : lockView === "reset"
          ? "reset-save"
          : lockView === "recovery"
            ? "recovery-verify"
            : lockView === "unlock"
              ? "unlock"
              : "code-ack";
    event.preventDefault();
    void handleLockAction(act);
    return;
  }

  if (exportAuth && event.key === "Enter") {
    event.preventDefault();
    void confirmExport();
    return;
  }

  if (mode !== "group" || !group || group.count !== 1) return;
  const pane = group.panes[0];
  if (pane.phase !== "test") return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;

  const seq = seqFor(0);
  const inst = INSTRUMENTS[seq[pane.cursor].inst];
  const idx = Number(event.key) - 1;
  if (!Number.isNaN(idx) && idx >= 0 && idx < inst.scale.length) {
    event.preventDefault();
    choose(0, inst.scale[idx].value);
    return;
  }
  if (event.key === "ArrowLeft" || event.key === "Backspace") {
    event.preventDefault();
    goPrevPane(0);
  }
});

document.addEventListener("click", resetIdle);
document.addEventListener("keydown", resetIdle);

resetIdle();
render();

