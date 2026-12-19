/**
 * メニューの風刺文（docs/22 9章）。問題だらけの鉄道会社の掲示物を演じる固定の文面で、
 * 実際の接続状態・残り時間・担当会社を説明するものではない。表示は MenuSatire.tsx。
 */

/** official：会社の通達 / grumble：社員の愚痴 / correction：朱書きの訂正 / memo：私的な書き置き。 */
export type SatireKind = "official" | "grumble" | "correction" | "memo";

export type SatireRegionName = "top" | "left" | "right" | "bottom";

export interface SatireNote {
  id: string;
  text: string;
  kind: SatireKind;
  /** 訂正で打ち消される、元の建前。 */
  struck?: string;
}

export interface TitleSatireNote extends SatireNote {
  region: SatireRegionName;
  /** 1 は大きく組む主な文、2 は添え書き。 */
  priority: 1 | 2;
}

/** タイトル画面の掲示物。4つの領域に4件ずつ置く（並び順がそのまま表示順）。 */
export const TITLE_SATIRE: readonly TitleSatireNote[] = [
  { id: "plan", region: "top", priority: 1, kind: "official", text: "本日の運行計画は現実を考慮しておりません。" },
  { id: "timetable", region: "top", priority: 2, kind: "grumble", text: "時刻表だけは完璧なんだが。" },
  { id: "staffing", region: "top", priority: 2, kind: "correction", text: "「十分な人員」を「現有の人員」に訂正。" },
  { id: "home", region: "top", priority: 2, kind: "memo", text: "本日も帰宅時刻は未定です。" },

  { id: "shortage", region: "left", priority: 1, kind: "grumble", text: "人事が足りません。" },
  { id: "punctual", region: "left", priority: 2, kind: "official", text: "当社の定時運行は努力目標です。" },
  { id: "tea", region: "left", priority: 2, kind: "memo", text: "失礼、紅茶が職場に散乱しました。" },
  {
    id: "request",
    region: "left",
    priority: 2,
    kind: "correction",
    struck: "改善要望は歓迎します。",
    text: "改善要望は予算の都合により保留。",
  },

  { id: "report", region: "right", priority: 1, kind: "official", text: "事故の報告は簡潔に。責任の報告は詳細に。" },
  { id: "manager", region: "right", priority: 2, kind: "grumble", text: "局長に相談した結果、仕事が一つ増えた。" },
  {
    id: "cause",
    region: "right",
    priority: 2,
    kind: "correction",
    struck: "原因は究明しました。",
    text: "原因は調査中。責任者は異動済み。",
  },
  { id: "board", region: "right", priority: 2, kind: "memo", text: "この掲示板は愚痴を書く場所ではありません。" },

  { id: "vacancy", region: "bottom", priority: 1, kind: "official", text: "欠員は予定どおり発生しております。" },
  { id: "automation", region: "bottom", priority: 2, kind: "grumble", text: "鉄道の自動化の波はまだですか。" },
  { id: "meeting", region: "bottom", priority: 2, kind: "correction", text: "会議の議題：会議の削減について。" },
  { id: "snack", region: "bottom", priority: 2, kind: "memo", text: "おやつの重量制限だけは厳守。" },
];

/** タイトル以外の画面の状態。表示側が、確定した状態に応じて選ぶ。 */
export type SatireState =
  | "mode"
  | "stages"
  | "joining"
  | "joinError"
  | "matchingConnecting"
  | "matchingSearching"
  | "matchingWaiting"
  | "matchingMatched"
  | "matchingJoining"
  | "matchingError"
  | "matchingFull"
  | "matchingExpired"
  | "coopExpired"
  | "titleSettings";

export const SCREEN_SATIRE: Record<SatireState, readonly SatireNote[]> = {
  mode: [
    { id: "mode-wish", kind: "official", text: "人員不足につき、希望は参考程度に扱います。" },
    { id: "mode-assigned", kind: "grumble", text: "配属先は、選ぶ前に決まっていた気がします。" },
  ],
  stages: [
    { id: "stages-fact", kind: "official", text: "研修を受けたという事実が重要です。" },
    { id: "stages-pay", kind: "correction", struck: "研修は就業時間内に行います。", text: "研修は熱意の時間内に行います。" },
  ],
  joining: [{ id: "joining-wait", kind: "official", text: "手続きが済むまで手続きが終わるのをお待ちください。" }],
  joinError: [
    { id: "join-error-budget", kind: "correction", text: "設備更新は来年度の予算に計上されています。" },
    { id: "join-error-again", kind: "grumble", text: "去年の来年度にも聞きました。" },
  ],
  matchingConnecting: [{ id: "connecting-tea", kind: "memo", text: "電信係は紅茶休憩から戻りつつあります。" }],
  matchingSearching: [{ id: "searching-staff", kind: "official", text: "現在、もう一人の指令員を捜索しております。" }],
  matchingWaiting: [{ id: "waiting-duty", kind: "grumble", text: "返事を待つのも立派な業務だそうです。" }],
  matchingMatched: [{ id: "matched-blame", kind: "official", text: "これで責任を分散できます。" }],
  matchingJoining: [{ id: "joining-signature", kind: "memo", text: "署名欄は、出発してから探します。" }],
  matchingError: [{ id: "error-budget", kind: "correction", text: "設備更新は来年度の予算に計上されています。" }],
  matchingFull: [{ id: "full-seats", kind: "official", text: "空席の補充は、空席ができ次第検討します。" }],
  matchingExpired: [{ id: "expired-ontime", kind: "grumble", text: "期限だけは時間どおりに来ます。" }],
  coopExpired: [{ id: "coop-expired-home", kind: "official", text: "相手の帰宅が先に確定しました。" }],
  titleSettings: [{ id: "settings-boss", kind: "memo", text: "上司の怒鳴り声は調整できません。" }],
};
