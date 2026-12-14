/**
 * Pure game rules for Aufgaben (XP, freshness, levels).
 *
 * The server is authoritative: `public.complete_chore` computes the real XP and
 * coins. `xpPreview` mirrors that formula only to show "+24 XP" on a row —
 * keep both in sync (see migration `chores_gamification_m1`).
 */
import { daysUntil } from './date';

export type Effort = 'mini' | 'small' | 'medium' | 'large';
export type AssignMode = 'fixed' | 'rotate' | 'fair' | 'open';
/** `on_demand` = „Bei Bedarf“: optional usual rhythm, „Ist dran“, never late or red. */
export type ChoreKind = 'recurring' | 'once' | 'on_demand';

export const EFFORT_XP: Record<Effort, number> = { mini: 5, small: 10, medium: 20, large: 40 };
export const EFFORT_LABEL: Record<Effort, string> = { mini: 'Mini', small: 'Klein', medium: 'Mittel', large: 'Groß' };
export const EFFORTS: Effort[] = ['mini', 'small', 'medium', 'large'];

export const ASSIGN_LABEL: Record<AssignMode, string> = {
  fixed: 'Fest',
  rotate: 'Abwechselnd',
  fair: 'Fair',
  open: 'Offen',
};
export const ASSIGN_HINT: Record<AssignMode, string> = {
  fixed: 'Immer dieselbe Person.',
  rotate: 'Nach jedem Erledigen ist die nächste Person dran.',
  fair: 'Dran ist, wer diese Woche am wenigsten XP hat.',
  open: 'Niemand zugeteilt – wer zuerst kommt, bekommt die XP.',
};

export const INTERVAL_PRESETS: { days: number; label: string }[] = [
  { days: 1, label: 'Täglich' },
  { days: 2, label: 'Alle 2 Tage' },
  { days: 3, label: 'Alle 3 Tage' },
  { days: 7, label: 'Wöchentlich' },
  { days: 14, label: 'Alle 2 Wochen' },
  { days: 30, label: 'Monatlich' },
  { days: 90, label: 'Vierteljährlich' },
];

/** „etwa alle 2 Tage“ for on-demand chores. */
export function rhythmLabel(days: number | null): string {
  if (!days) return 'Bei Bedarf';
  const l = intervalLabel(days);
  return `etwa ${l.charAt(0).toLowerCase()}${l.slice(1)}`;
}

export function intervalLabel(days: number): string {
  const preset = INTERVAL_PRESETS.find((p) => p.days === days);
  if (preset) return preset.label;
  if (days % 7 === 0) return `Alle ${days / 7} Wochen`;
  return `Alle ${days} Tage`;
}

/** Freshness state of a chore, from fresh to rotten. */
export type Freshness = 'fresh' | 'soon' | 'today' | 'due' | 'overdue';

export interface FreshnessInfo {
  state: Freshness;
  /** 0 = just done, 1 = due today, >1 = late. */
  ratio: number;
  /** Days until due (negative = late). */
  daysLeft: number;
}

/** Minimal chore shape the rules need. */
export interface ChoreLike {
  kind: ChoreKind;
  interval_days: number | null;
  next_due: string | null;
  due_date: string | null;
  effort: Effort;
  unpopular: boolean;
  current_assignee: string | null;
  needed_since?: string | null;
  last_done_at?: string | null;
  completed_at?: string | null;
}

/** On-demand chore that is "dran": flagged, or its usual rhythm ran out. */
export function onDemandDue(c: ChoreLike): boolean {
  if (c.kind !== 'on_demand') return false;
  if (c.needed_since) return true;
  return !!c.next_due && daysUntil(c.next_due) <= 0;
}

export function freshness(c: ChoreLike): FreshnessInfo | null {
  if (c.kind === 'recurring' && c.next_due && c.interval_days) {
    const daysLeft = daysUntil(c.next_due);
    const ratio = (c.interval_days - daysLeft) / c.interval_days;
    let state: Freshness;
    if (daysLeft < 0) state = ratio >= 1.5 && daysLeft <= -2 ? 'overdue' : 'due';
    else if (daysLeft === 0) state = 'today';
    else state = ratio >= 0.7 ? 'soon' : 'fresh';
    return { state, ratio, daysLeft };
  }
  if (c.kind === 'on_demand') {
    // Never late: once due it simply stays "today" (orange), never red.
    if (onDemandDue(c)) return { state: 'today', ratio: 1, daysLeft: 0 };
    if (c.next_due && c.interval_days) {
      const daysLeft = daysUntil(c.next_due);
      const ratio = (c.interval_days - daysLeft) / c.interval_days;
      return { state: ratio >= 0.7 ? 'soon' : 'fresh', ratio, daysLeft };
    }
    return null;
  }
  if (c.kind === 'once' && c.due_date) {
    const daysLeft = daysUntil(c.due_date);
    let state: Freshness;
    if (daysLeft < 0) state = daysLeft <= -2 ? 'overdue' : 'due';
    else if (daysLeft === 0) state = 'today';
    else state = daysLeft <= 2 ? 'soon' : 'fresh';
    return { state, ratio: daysLeft <= 0 ? 1 - daysLeft : 0, daysLeft };
  }
  return null;
}

/** 1 = just done, 0 = overdue ("Überfällig" starts at ratio 1.5). */
export function choreCondition(c: ChoreLike): number | null {
  if (c.kind !== 'recurring') return null;
  const f = freshness(c);
  if (!f) return null;
  return Math.max(0, Math.min(1, 1 - f.ratio / 1.5));
}

export const FRESHNESS_TONE: Record<Freshness, string> = {
  fresh: 'bg-success',
  soon: 'bg-warning',
  today: 'bg-warning',
  due: 'bg-error/60',
  overdue: 'bg-error',
};

/** Energy points per effort (`private.effort_points`): energy gained per completion. */
export const EFFORT_POINTS: Record<Effort, number> = { mini: 1, small: 2, medium: 3, large: 4 };

/**
 * Days ahead of today the next nightly energy run counts for. The cron job runs
 * at 02:05 UTC (3 Uhr in Berlin), so before 3 in the morning it is still today.
 */
export function nextDecayOffset(now = new Date()): number {
  return now.getHours() < 3 ? 0 : 1;
}

/** How many days the chore has been red `offset` days from today (0 = not red). Mirrors `private.red_days`. */
export function redDays(c: ChoreLike, offset = 0): number {
  if (c.kind === 'recurring' && c.next_due && c.interval_days) {
    const late = offset - daysUntil(c.next_due);
    const from = Math.max(2, Math.ceil(c.interval_days / 2));
    return late >= from ? late - from + 1 : 0;
  }
  if (c.kind === 'once' && c.due_date && !c.completed_at) {
    const late = offset - daysUntil(c.due_date);
    return late >= 2 ? late - 1 : 0;
  }
  return 0;
}

/** Max energy one red chore drains per night, and per household (see `private.decay_energy`). */
export const DRAIN_MAX_CHORE = 20;
export const DRAIN_MAX_NIGHT = 40;

/** Energy the chore drains in the run `offset` days ahead: effort × days red, growing every night. */
export function energyDrain(c: ChoreLike, offset = nextDecayOffset()): number {
  return Math.min(DRAIN_MAX_CHORE, EFFORT_POINTS[c.effort] * redDays(c, offset));
}

export type RewardFlag = 'unpopular' | 'on_time' | 'early' | 'rescue' | 'swap' | 'joint';

export interface XpPreview {
  xp: number;
  coins: number;
  flags: RewardFlag[];
}

/** Same formula as `public.complete_chore` (`people` > 1 = done together). */
export function xpPreview(c: ChoreLike, doer: string | null | undefined, people = 1): XpPreview {
  let mult = 1;
  const flags: RewardFlag[] = [];
  if (c.unpopular) {
    mult *= 1.5;
    flags.push('unpopular');
  }
  let red = false;
  if (c.kind === 'recurring' && c.next_due && c.interval_days) {
    const daysLeft = daysUntil(c.next_due);
    const ratio = (c.interval_days - daysLeft) / c.interval_days;
    red = ratio >= 1.5 && daysLeft <= -2;
    if (ratio < 0.5) {
      mult *= 0.5;
      flags.push('early');
    } else if (daysLeft >= 0) {
      mult *= 1.25;
      flags.push('on_time');
    }
  } else if (c.kind === 'on_demand') {
    // Not due: rhythm still running, or (without rhythm) done in the last 12 hours.
    const recent = !!c.last_done_at && Date.now() - new Date(c.last_done_at).getTime() < 12 * 3600_000;
    const due = onDemandDue(c) || (!c.next_due && !recent);
    if (!due) {
      mult *= 0.5;
      flags.push('early');
    }
  } else if (c.kind === 'once' && c.due_date) {
    const daysLeft = daysUntil(c.due_date);
    red = daysLeft <= -2;
    if (daysLeft >= 0) {
      mult *= 1.25;
      flags.push('on_time');
    }
  }
  if (red && (!c.current_assignee || c.current_assignee !== doer)) {
    mult *= 1.5;
    flags.push('rescue');
  }
  if (c.current_assignee && c.current_assignee !== doer) flags.push('swap');
  // Postgres round() rounds half away from zero; Math.round matches for positives.
  let xp = Math.round(EFFORT_XP[c.effort] * mult);
  if (people > 1) {
    // Together: +20 % per extra person, split evenly.
    xp = Math.round((xp * (1 + 0.2 * (people - 1))) / people);
    flags.push('joint');
  }
  return { xp, coins: Math.max(1, Math.round(xp / 5)), flags };
}

export const FLAG_LABEL: Record<RewardFlag, string> = {
  unpopular: 'Unbeliebt +50 %',
  on_time: 'Pünktlich +25 %',
  early: 'Zu früh −50 %',
  rescue: 'Rettung +50 %',
  swap: 'Übernommen',
  joint: 'Zusammen +20 %',
};

/** Total XP needed to reach `level` (level 1 = 0 XP). */
export function xpForLevel(level: number): number {
  const l = level - 1;
  return 100 * l + 25 * l * (l - 1);
}

export function levelFromXp(xp: number): number {
  let l = 1;
  while (xpForLevel(l + 1) <= xp) l++;
  return l;
}

export interface LevelProgress {
  level: number;
  /** XP collected inside the current level. */
  into: number;
  /** XP the current level spans. */
  span: number;
  /** 0..1 */
  pct: number;
}

export function levelProgress(xp: number): LevelProgress {
  const level = levelFromXp(xp);
  const base = xpForLevel(level);
  const span = xpForLevel(level + 1) - base;
  const into = xp - base;
  return { level, into, span, pct: span ? into / span : 0 };
}

export function levelTitle(level: number): string {
  if (level >= 30) return 'Legende';
  if (level >= 20) return 'Glanzleistung';
  if (level >= 15) return 'Haushalts-Ass';
  if (level >= 10) return 'Putzprofi';
  if (level >= 5) return 'Ordnungsfan';
  return 'Neuling';
}
