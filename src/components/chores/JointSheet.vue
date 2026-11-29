<script setup lang="ts">
/** „Zusammen erledigt“ with 3+ members: pick who helped. Mounted once in App.vue. */
import { ref, computed, watch } from 'vue';
import BottomSheet from '../ui/BottomSheet.vue';
import UserAvatar from '../ui/UserAvatar.vue';
import { useChores, jointRequest } from '../../composables/useChores';
import { useActiveMembers } from '../../composables/useHouseholdMembers';
import { useAuth } from '../../composables/useAuth';
import { CheckIcon } from '@heroicons/vue/24/solid';

const { share } = useChores();
const { members } = useActiveMembers();
const { user } = useAuth();

const picked = ref<string[]>([]);
const busy = ref(false);
const open = computed(() => !!jointRequest.value);
const others = computed(() => members.value.filter((m) => m.user_id !== user.value?.id));
const people = computed(() => picked.value.length + 1);
const sharePct = computed(() => Math.round(((1 + 0.2 * (people.value - 1)) / people.value) * 100));

watch(open, (o) => {
  if (o) picked.value = [];
});

const toggle = (id: string) => {
  picked.value = picked.value.includes(id) ? picked.value.filter((x) => x !== id) : [...picked.value, id];
};

const close = () => {
  jointRequest.value = null;
};

const confirm = async () => {
  const req = jointRequest.value;
  if (!req || !picked.value.length || busy.value) return;
  busy.value = true;
  await share(req.completionId, picked.value, req.title);
  busy.value = false;
  close();
};
</script>

<template>
  <BottomSheet :open="open" title="Zusammen erledigt" :subtitle="jointRequest?.title" @close="close">
    <div class="flex flex-col gap-4">
      <p class="text-sm text-base-content/70">
        Wer hat mitgeholfen? Die Belohnung wird geteilt, und für jede weitere Person gibt es +20 % Team-Bonus.
      </p>
      <ul class="flex flex-col gap-1.5">
        <li v-for="m in others" :key="m.user_id">
          <button
            type="button"
            class="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 text-left"
            :class="picked.includes(m.user_id) ? 'bg-primary/12 ring-2 ring-primary' : 'bg-base-200'"
            :aria-pressed="picked.includes(m.user_id)"
            @click="toggle(m.user_id)"
          >
            <UserAvatar :name="m.display_name" :src="m.avatar_url" size="sm" />
            <span class="flex-1 font-medium">{{ m.display_name }}</span>
            <CheckIcon v-if="picked.includes(m.user_id)" class="h-5 w-5 text-primary" />
          </button>
        </li>
      </ul>
      <p v-if="picked.length" class="text-sm text-base-content/70 tabular-nums">
        {{ people }} Personen · jede bekommt {{ sharePct }} % der XP
      </p>
    </div>
    <template #footer>
      <button type="button" class="btn btn-primary min-w-28" :disabled="!picked.length || busy" @click="confirm">Teilen</button>
    </template>
  </BottomSheet>
</template>
