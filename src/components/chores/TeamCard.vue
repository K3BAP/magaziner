<script setup lang="ts">
/**
 * Head of the Aufgaben view: members (level ring, week XP, streak), team
 * energy and the weekly goal. The goal bar is split by member colour, so it
 * doubles as the fairness bar.
 */
import { computed } from 'vue';
import { useGame } from '../../composables/useGame';
import { useChores } from '../../composables/useChores';
import { useActiveMembers } from '../../composables/useHouseholdMembers';
import { useAuth } from '../../composables/useAuth';
import LevelAvatar from './LevelAvatar.vue';
import { levelProgress, levelTitle, energyDrain, nextDecayOffset, DRAIN_MAX_NIGHT } from '../../utils/game';
import { energyMood } from '../../data/gameCatalog';
import { parseLocalDate, addDaysISO, todayLocalISO } from '../../utils/date';

const emit = defineEmits<{ (e: 'vacation'): void; (e: 'profile', userId: string): void }>();

const { status, teamWeekXp, daysLeftInWeek } = useGame();
const { members } = useActiveMembers();
const { user } = useAuth();
const { chores } = useChores();

const rows = computed(() =>
  members.value.map((m) => {
    const g = status.value?.members.find((x) => x.user_id === m.user_id);
    const xp = g?.xp_total ?? 0;
    const streak = g?.streak_current ?? 0;
    return {
      ...m,
      xp,
      progress: levelProgress(xp),
      week: g?.xp_week ?? 0,
      stats: [
        { prefix: 'Diese', label: 'Woche', value: `${g?.xp_week ?? 0} XP` },
        { prefix: '', label: 'Serie', value: streak ? `🔥 ${streak} ${streak === 1 ? 'Tag' : 'Tage'}` : '–' },
        { prefix: '', label: 'Münzen', value: `🪙 ${g?.coins ?? 0}` },
      ],
      away: g?.away_until ?? null,
      isMe: m.user_id === user.value?.id,
    };
  }),
);

// Stable, theme-based colours for member segments.
const TONES = ['bg-primary', 'bg-secondary', 'bg-accent', 'bg-info', 'bg-success'];
const toneOf = (userId: string) => TONES[Math.max(0, members.value.findIndex((m) => m.user_id === userId)) % TONES.length];

const energy = computed(() => status.value?.energy ?? 80);
const mood = computed(() => energyMood(energy.value));
/** Expected loss in the coming night, like `private.decay_energy` (skips pauses and away assignees). */
const drainTonight = computed(() => {
  const offset = nextDecayOffset();
  const night = addDaysISO(todayLocalISO(), offset);
  if (status.value?.paused_until && status.value.paused_until >= night) return 0;
  const away = new Set((status.value?.members ?? []).filter((m) => m.away_until && m.away_until >= night).map((m) => m.user_id));
  const sum = chores.value
    .filter((c) => !c.archived_at && !(c.current_assignee && away.has(c.current_assignee)))
    .reduce((n, c) => n + energyDrain(c, offset), 0);
  return Math.min(DRAIN_MAX_NIGHT, sum);
});
const goal = computed(() => status.value?.goal_xp ?? 0);
const reached = computed(() => goal.value > 0 && teamWeekXp.value >= goal.value);
const scale = computed(() => Math.max(goal.value, teamWeekXp.value, 1));
const segments = computed(() =>
  rows.value.map((r) => ({ id: r.user_id, name: r.isMe ? 'Du' : r.display_name, xp: r.week, pct: (r.week / scale.value) * 100 })),
);
const multi = computed(() => rows.value.length > 1);

const shortDate = (iso: string) => parseLocalDate(iso).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' });
</script>

<template>
  <section class="surface p-4 flex flex-col gap-4">
    <button
      v-if="status?.paused_until"
      type="button"
      class="-mx-1 -mt-1 rounded-2xl bg-info/12 px-3 py-2 text-sm text-left flex items-center gap-2"
      @click="emit('vacation')"
    >
      <span aria-hidden="true">🏖️</span>
      <span class="flex-1">Pause bis {{ shortDate(status.paused_until) }} – keine Energie-Verluste, Streaks ruhen.</span>
    </button>

    <div class="grid gap-2" :class="multi ? 'grid-cols-2' : ''">
      <button
        v-for="r in rows"
        :key="r.user_id"
        type="button"
        class="min-w-0 text-left rounded-2xl bg-base-200 p-2.5 flex flex-col gap-3 pressable"
        :aria-label="`Profil von ${r.isMe ? 'dir' : r.display_name}`"
        @click="emit('profile', r.user_id)"
      >
        <span class="flex items-center gap-2 min-w-0 w-full">
          <LevelAvatar :name="r.display_name" :src="r.avatar_url" :xp="r.xp" />
          <span class="min-w-0">
            <span class="block font-semibold leading-tight truncate" :class="multi ? 'text-sm' : ''">{{ r.isMe ? 'Du' : r.display_name }}</span>
            <span class="block text-base-content/60 truncate" :class="multi ? 'text-[11px]' : 'text-xs'">{{ levelTitle(r.progress.level) }}</span>
          </span>
        </span>
        <span class="flex flex-col gap-1 w-full text-xs">
          <span v-if="r.away" class="truncate text-base-content/70">🏖️ weg bis {{ shortDate(r.away) }}</span>
          <span v-for="s in r.stats" :key="s.label" class="flex items-baseline justify-between gap-1 whitespace-nowrap">
            <span class="text-base-content/60"><span v-if="s.prefix" class="max-[359px]:hidden">{{ s.prefix }}&nbsp;</span>{{ s.label }}</span>
            <span class="font-semibold tabular-nums">{{ s.value }}</span>
          </span>
        </span>
      </button>
    </div>

    <div class="flex items-center gap-3">
      <span class="text-2xl leading-none" aria-hidden="true" :title="mood.label">{{ mood.emoji }}</span>
      <div class="flex-1 min-w-0">
        <div class="flex items-baseline justify-between text-xs mb-1">
          <span class="font-semibold">Team-Energie · {{ mood.label }}</span>
          <span class="tabular-nums text-base-content/60">{{ energy }} / 100</span>
        </div>
        <div class="h-2 rounded-full bg-base-content/10 overflow-hidden" role="progressbar" :aria-valuenow="energy" aria-valuemin="0" aria-valuemax="100" aria-label="Team-Energie">
          <span class="block h-full rounded-full transition-[width] duration-700" :class="mood.tone" :style="{ width: `${energy}%` }" />
        </div>
        <p class="text-[11px] text-base-content/50 mt-1">
          {{ mood.hint }}<template v-if="drainTonight && energy > 0"> · <span class="text-error font-semibold tabular-nums">heute Nacht −{{ drainTonight }}</span></template>
        </p>
      </div>
    </div>

    <div v-if="goal">
      <div class="flex items-baseline justify-between text-xs mb-1.5">
        <span class="font-semibold">
          Wochenziel
          <span v-if="status?.goal_failed" class="text-error"> · verfehlt</span>
          <span v-else-if="reached" class="text-success"> · geschafft! 🎉</span>
        </span>
        <span class="tabular-nums text-base-content/60">
          {{ teamWeekXp }} / {{ goal }} XP · noch {{ daysLeftInWeek }} {{ daysLeftInWeek === 1 ? 'Tag' : 'Tage' }}
        </span>
      </div>
      <div class="relative h-2.5 w-full rounded-full bg-base-content/10 overflow-hidden flex" role="progressbar" :aria-valuenow="teamWeekXp" :aria-valuemax="goal" aria-label="Wochenziel">
        <span
          v-for="s in segments"
          :key="s.id"
          class="h-full transition-[width] duration-700"
          :class="multi ? toneOf(s.id) : 'bg-primary'"
          :style="{ width: `${s.pct}%` }"
        />
      </div>
      <div v-if="multi" class="flex flex-wrap gap-x-3 gap-y-1 mt-1.5 text-xs text-base-content/60">
        <span v-for="s in segments" :key="s.id" class="flex items-center gap-1 tabular-nums">
          <span class="h-2 w-2 rounded-full" :class="toneOf(s.id)" />
          {{ s.name }} {{ teamWeekXp ? Math.round((s.xp / teamWeekXp) * 100) : 0 }} %
        </span>
      </div>
      <p v-else-if="status?.goal_failed" class="text-[11px] text-base-content/50 mt-1">Die Energie war leer – nächste Woche klappt's.</p>
      <p v-else-if="reached" class="text-[11px] text-base-content/50 mt-1">Am Montag gibt es +20 🪙.</p>
    </div>
  </section>
</template>
