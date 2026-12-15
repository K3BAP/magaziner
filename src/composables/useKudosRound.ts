import { ref } from 'vue';
import { supabase } from '../supabase';
import { useActiveHousehold, householdSnapshot } from './useActiveHousehold';
import { useAuth } from './useAuth';
import { useChores, kudosToastedUntil, type ChoreCompletion } from './useChores';

/**
 * „Kudos-Runde“: after an absence, the kudos I received and the chores others
 * did meanwhile, as a little card game (`chores/KudosRoundSheet.vue`).
 *
 * `game_member_state.kudos_seen_at` marks up to where a member has been asked,
 * so every completion comes up once, on whichever device is opened first.
 */

export interface ReceivedKudos {
  user_id: string;
  emoji: string;
  title: string;
}

export interface KudosRound {
  cards: ChoreCompletion[];
  /** Completions beyond the cards; they stay reachable in the Verlauf. */
  more: number;
  received: ReceivedKudos[];
  /** Newest server timestamp considered; stored as seen when the round closes. */
  until: string;
}

const MAX_CARDS = 6;
const DAY = 86_400_000;
/** Members who were never asked start with the last two days. */
const FIRST_LOOKBACK = 2 * DAY;
const MAX_LOOKBACK = 7 * DAY;

const round = ref<KudosRound | null>(null);
/** Bumped to drop a check that is still waiting (household switch, sign-out). */
let run = 0;

const ms = (iso: string) => new Date(iso).getTime();
const sleep = (t: number) => new Promise((r) => setTimeout(r, t));

/** Wait until no other sheet (what's new, recap …) is open and nobody is typing. */
async function quietMoment(stillWanted: () => boolean) {
  let calm = 0;
  while (calm < 3) {
    await sleep(400);
    if (!stillWanted()) return false;
    const typing = document.activeElement?.matches('input, textarea, select') ?? false;
    const sheets = (window as unknown as { __sheetLocks?: number }).__sheetLocks ?? 0;
    calm = document.hidden || typing || sheets > 0 ? 0 : calm + 1;
  }
  return true;
}

export function useKudosRound() {
  const { activeHouseholdId } = useActiveHousehold();
  const { user } = useAuth();
  const { recent } = useChores();

  const build = (since: number): KudosRound | null => {
    const me = user.value?.id;
    const all = recent.value;
    if (!me || !all.length) return null;
    const tookPart = (r: ChoreCompletion) => r.user_id === me || all.some((x) => x.group_id === r.id && x.user_id === me);
    const primaries = all.filter((r) => !r.group_id && r.user_id);

    const open = primaries
      .filter((r) => ms(r.done_at) > since && !tookPart(r) && !r.kudos.some((k) => k.user_id === me))
      .sort((a, b) => Number(b.flags.includes('rescue')) - Number(a.flags.includes('rescue')) || b.xp - a.xp);

    const receivedSince = Math.max(since, kudosToastedUntil());
    const received = primaries.filter(tookPart).flatMap((r) =>
      r.kudos
        .filter((k) => k.user_id !== me && k.created_at && ms(k.created_at) > receivedSince)
        .map((k) => ({ user_id: k.user_id, emoji: k.emoji, title: r.chore_title })),
    );
    if (!open.length && !received.length) return null;

    const until = all
      .flatMap((r) => [r.done_at, ...r.kudos.map((k) => k.created_at ?? r.done_at)])
      .reduce((a, b) => (ms(b) > ms(a) ? b : a));
    return { cards: open.slice(0, MAX_CARDS), more: Math.max(0, open.length - MAX_CARDS), received, until };
  };

  /** Call after the completions were (re)loaded at app start or on return. */
  const check = async () => {
    const hid = activeHouseholdId.value;
    const me = user.value?.id;
    if (!hid || !me || round.value) return;
    const mine = ++run;
    const isCurrent = householdSnapshot();
    const wanted = () => mine === run && isCurrent();

    const { data, error } = await supabase
      .from('game_member_state')
      .select('kudos_seen_at')
      .eq('household_id', hid)
      .eq('user_id', me)
      .maybeSingle();
    if (error || !wanted()) return;
    const seen = data?.kudos_seen_at ? ms(data.kudos_seen_at) : Date.now() - FIRST_LOOKBACK;
    const since = Math.max(seen, Date.now() - MAX_LOOKBACK);
    if (!build(since)) return;
    if (!(await quietMoment(wanted))) return;
    // Built again: something may have been undone or praised while we waited.
    round.value = build(since);
  };

  const finish = async () => {
    const r = round.value;
    if (!r) return;
    round.value = null;
    const { error } = await supabase.rpc('mark_kudos_seen', { p_until: r.until });
    if (error) console.error('Kudos-Runde konnte nicht gespeichert werden', error);
  };

  const clearRound = () => {
    run++;
    round.value = null;
  };

  return { round, check, finish, clearRound };
}
