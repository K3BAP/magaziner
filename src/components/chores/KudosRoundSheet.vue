<script setup lang="ts">
/**
 * „Kudos-Runde“ after an absence: first the kudos I got, then one card per
 * chore the others did — tap an emoji, it bursts, next card. Mounted once in
 * App.vue; what to show comes from `useKudosRound`.
 */
import { ref, computed, watch } from 'vue';
import { useRouter } from 'vue-router';
import BottomSheet from '../ui/BottomSheet.vue';
import UserAvatar from '../ui/UserAvatar.vue';
import { useKudosRound } from '../../composables/useKudosRound';
import { useChores, type ChoreCompletion } from '../../composables/useChores';
import { useActiveMembers } from '../../composables/useHouseholdMembers';
import { BADGE_MAP, KUDOS_EMOJIS, KUDOS_LABEL, QUESTS, type KudosEmoji } from '../../data/gameCatalog';
import { relativeTime } from '../../utils/date';

const { round, finish } = useKudosRound();
const { recent, giveKudos, areaById } = useChores();
const { memberById } = useActiveMembers();
const router = useRouter();

type Step = 'received' | 'cards' | 'done';
const step = ref<Step>('cards');
const index = ref(0);
/** Emoji just sent on the current card (plays the burst, locks the buttons). */
const sent = ref<KudosEmoji | null>(null);
const given = ref(0);
const extras = ref<string[]>([]);
let nextTimer: ReturnType<typeof setTimeout> | undefined;

watch(round, (r) => {
  clearTimeout(nextTimer);
  if (!r) return;
  step.value = r.received.length ? 'received' : 'cards';
  index.value = 0;
  given.value = 0;
  sent.value = null;
  extras.value = [];
});

const cards = computed(() => round.value?.cards ?? []);
const card = computed(() => cards.value[index.value] ?? null);
const name = (id: string | null) => memberById(id)?.display_name ?? 'Jemand';
const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} und ${names[names.length - 1]}` : names[0] ?? 'Jemand');
/** The doer plus the partners of a joint completion. */
const peopleOf = (r: ChoreCompletion) => [r.user_id, ...recent.value.filter((x) => x.group_id === r.id).map((x) => x.user_id)];
const people = computed(() => (card.value ? peopleOf(card.value) : []));

const DEFAULT_LINES = ['Während du weg warst …', 'Und schwupps, erledigt!', 'Überraschung!', 'Heimlich, still und leise …'];
const headline = computed(() => {
  const c = card.value;
  if (!c) return '';
  if (c.flags.includes('rescue')) return 'Rettung in letzter Sekunde! 🦸';
  if (c.flags.includes('joint')) return 'Das war Teamwork! 👯';
  if (c.flags.includes('unpopular')) return 'Und das freiwillig! 😮';
  if (c.xp >= 40) return 'Das war ein dicker Brocken! 🏋️';
  return DEFAULT_LINES[index.value % DEFAULT_LINES.length];
});

const received = computed(() => round.value?.received ?? []);
const receivedFrom = computed(() => list([...new Set(received.value.map((k) => name(k.user_id)))]));

const next = () => {
  sent.value = null;
  if (index.value + 1 < cards.value.length) index.value++;
  else if (given.value) step.value = 'done';
  else finish();
};
const startCards = () => {
  if (cards.value.length) step.value = 'cards';
  else finish();
};

const send = (emoji: KudosEmoji) => {
  const c = card.value;
  if (!c || sent.value) return;
  sent.value = emoji;
  given.value++;
  navigator.vibrate?.(15);
  giveKudos(c, emoji, true).then((res) => {
    if (!res) given.value--;
    for (const q of res?.quests_done ?? []) extras.value.push(`${QUESTS[q.key]?.emoji ?? '⭐'} Quest „${QUESTS[q.key]?.title ?? q.key}“ geschafft · +${q.reward} 🪙`);
    for (const b of res?.new_badges ?? []) extras.value.push(`${BADGE_MAP[b]?.emoji ?? '🏅'} Neues Abzeichen: ${BADGE_MAP[b]?.title ?? b}`);
  });
  nextTimer = setTimeout(next, 1100);
};

const showHistory = () => {
  finish();
  router.push({ path: '/todos', query: { history: '1' } });
};

// Emojis flying up from the tapped card.
const pieces = Array.from({ length: 16 }, (_, i) => ({
  '--x': `${Math.round(Math.sin(i * 2.4) * (50 + (i % 4) * 28))}px`,
  '--y': `${-90 - ((i * 53) % 130)}px`,
  '--r': `${((i * 67) % 90) - 45}deg`,
  '--s': `${0.8 + (i % 4) * 0.25}`,
  animationDelay: `${(i % 5) * 35}ms`,
}));
</script>

<template>
  <BottomSheet :open="!!round" size="sm" title="Kudos-Runde" @close="finish">
    <template #header>
      <h3 class="font-display font-bold text-lg leading-tight">{{ step === 'received' ? 'Du wirst gefeiert!' : 'Kudos-Runde' }}</h3>
      <div v-if="step === 'cards' && cards.length > 1" class="mt-2.5 flex gap-1" :aria-label="`Karte ${index + 1} von ${cards.length}`" role="img">
        <span
          v-for="(c, i) in cards"
          :key="c.id"
          class="h-1.5 flex-1 rounded-full transition-colors"
          :class="i < index || (i === index && sent) ? 'bg-primary' : i === index ? 'bg-primary/45' : 'bg-base-content/12'"
        />
      </div>
    </template>

    <!-- Kudos I received -->
    <div v-if="step === 'received'" class="flex flex-col items-center text-center gap-4 py-3">
      <div class="flex flex-wrap justify-center gap-1 text-5xl" aria-hidden="true">
        <span v-for="(k, i) in received.slice(0, 5)" :key="i" class="pop" :style="{ animationDelay: `${i * 110}ms` }">{{ k.emoji }}</span>
      </div>
      <p class="font-display text-xl leading-snug">
        {{ received.length === 1 ? 'Ein Kudo' : `${received.length} Kudos` }} von {{ receivedFrom }}
      </p>
      <ul class="w-full flex flex-col gap-1.5 text-sm text-left">
        <li v-for="(k, i) in received.slice(0, 4)" :key="i" class="flex items-center gap-2.5 rounded-2xl bg-base-200 px-3 py-2">
          <span class="text-xl" aria-hidden="true">{{ k.emoji }}</span>
          <span class="min-w-0 flex-1 truncate">{{ k.title }}</span>
          <span class="text-base-content/60 shrink-0">{{ name(k.user_id) }}</span>
        </li>
      </ul>
      <p v-if="received.length > 4" class="text-sm text-base-content/60">und {{ received.length - 4 }} weitere</p>
      <p class="rounded-full bg-warning/15 px-3 py-1 font-semibold">+{{ received.length }} 🪙 für dich</p>
    </div>

    <!-- One card per chore -->
    <div v-else-if="step === 'cards' && card" class="py-1 overflow-hidden -mx-5 px-5">
      <Transition name="card" mode="out-in">
        <div :key="card.id" class="flex flex-col items-center text-center">
          <div class="relative w-full rounded-3xl bg-base-200 px-4 pt-5 pb-4 flex flex-col items-center gap-2" :class="sent ? 'cheer' : ''">
            <div class="flex -space-x-3">
              <UserAvatar v-for="p in people" :key="p ?? ''" :name="name(p)" :src="memberById(p)?.avatar_url" size="lg" class="ring-4 ring-base-200" />
            </div>
            <p class="text-sm font-semibold text-primary mt-1">{{ headline }}</p>
            <p class="font-display text-xl leading-snug wrap-anywhere">
              {{ list(people.map(name)) }} {{ people.length > 1 ? 'haben' : 'hat' }}
              „{{ card.chore_title }}“ erledigt
            </p>
            <p class="text-sm text-base-content/60 tabular-nums">
              <template v-if="areaById(card.area_id)">{{ areaById(card.area_id)!.emoji }} {{ areaById(card.area_id)!.name }} · </template>{{ relativeTime(card.done_at) }} · {{ card.xp }} XP
            </p>
            <template v-if="sent">
              <span class="stamp absolute top-3 right-3 rounded-full bg-warning text-warning-content px-2.5 py-1 text-sm font-bold">+1 🪙</span>
              <span v-for="(style, i) in pieces" :key="i" class="piece absolute bottom-2 left-1/2 text-2xl pointer-events-none" :style="style" aria-hidden="true">{{ sent }}</span>
            </template>
          </div>

          <p class="mt-4 mb-2 text-sm font-semibold" aria-live="polite">
            {{ sent ? `${list(people.map(name))} ${people.length > 1 ? 'freuen' : 'freut'} sich!` : 'Was sagst du dazu?' }}
          </p>
          <div class="grid grid-cols-4 gap-2 w-full">
            <button
              v-for="em in KUDOS_EMOJIS"
              :key="em"
              type="button"
              class="rounded-2xl py-2.5 flex flex-col items-center gap-1 pressable transition-opacity"
              :class="sent === em ? 'bg-primary/15 ring-2 ring-primary' : sent ? 'bg-base-200 opacity-40' : 'bg-base-200'"
              :disabled="!!sent"
              @click="send(em)"
            >
              <span class="text-3xl leading-none" aria-hidden="true">{{ em }}</span>
              <span class="text-xs font-medium text-base-content/70">{{ KUDOS_LABEL[em] }}</span>
            </button>
          </div>
        </div>
      </Transition>
    </div>

    <!-- Finale -->
    <div v-else-if="step === 'done'" class="flex flex-col items-center text-center gap-3 py-4">
      <div class="pop text-6xl" aria-hidden="true">🎉</div>
      <p class="font-display text-2xl">{{ given === 1 ? 'Ein Kudo verteilt' : `${given} Kudos verteilt` }}</p>
      <p class="text-base-content/65">So macht Aufräumen gleich mehr Spaß.</p>
      <p v-for="x in extras" :key="x" class="rounded-full bg-success/15 px-3 py-1 text-sm font-semibold">{{ x }}</p>
      <button v-if="round?.more" type="button" class="btn btn-ghost btn-sm" @click="showHistory">
        {{ round.more === 1 ? 'Eine weitere Aufgabe' : `${round.more} weitere Aufgaben` }} im Verlauf ansehen
      </button>
    </div>

    <template #footer>
      <button v-if="step === 'received'" type="button" class="btn btn-primary w-full" @click="startCards">
        {{ cards.length ? 'Jetzt bist du dran' : 'Wie schön!' }}
      </button>
      <button v-else-if="step === 'cards'" type="button" class="btn btn-ghost w-full" :disabled="!!sent" @click="next">Überspringen</button>
      <button v-else type="button" class="btn btn-primary w-full" @click="finish">Fertig</button>
    </template>
  </BottomSheet>
</template>

<style scoped>
.pop {
  display: inline-block;
  animation: pop 0.6s cubic-bezier(0.28, 0.84, 0.42, 1) both;
}
.stamp {
  animation: pop 0.4s cubic-bezier(0.28, 0.84, 0.42, 1) both;
}
.cheer {
  animation: cheer 0.45s ease-out;
}
.piece {
  opacity: 0;
  animation: fly 0.95s ease-out forwards;
}
@keyframes pop {
  0% { transform: scale(0.2) rotate(-15deg); opacity: 0; }
  65% { transform: scale(1.2) rotate(6deg); opacity: 1; }
  100% { transform: scale(1) rotate(0); opacity: 1; }
}
@keyframes cheer {
  0%, 100% { transform: rotate(0) scale(1); }
  30% { transform: rotate(-1.5deg) scale(1.02); }
  65% { transform: rotate(1.5deg) scale(1.02); }
}
@keyframes fly {
  0% { transform: translate(-50%, 0) scale(0.4); opacity: 0; }
  20% { opacity: 1; }
  100% { transform: translate(calc(-50% + var(--x)), var(--y)) rotate(var(--r)) scale(var(--s)); opacity: 0; }
}
.card-enter-active,
.card-leave-active {
  transition: transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.18s ease;
}
.card-enter-from {
  transform: translateX(3rem) rotate(3deg);
  opacity: 0;
}
.card-leave-to {
  transform: translateX(-3rem) rotate(-3deg);
  opacity: 0;
}
</style>
