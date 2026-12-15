<script setup lang="ts">
/**
 * App-wide snackbar stack (state in `useToast`). Text and buttons use the
 * `neutral` / `neutral-content` pair, which is light-on-dark in both themes.
 * One action sits next to the message and wraps below it when space is tight;
 * two actions always get their own row.
 */
import { useToast } from '../../composables/useToast';
import {
  CheckCircleIcon,
  ExclamationTriangleIcon,
  InformationCircleIcon,
  XCircleIcon,
  XMarkIcon,
} from '@heroicons/vue/24/solid';

const { toasts, dismiss, runAction } = useToast();

const icons = {
  success: CheckCircleIcon,
  error: XCircleIcon,
  warning: ExclamationTriangleIcon,
  info: InformationCircleIcon,
} as const;

const iconClass = {
  success: 'text-success',
  error: 'text-error',
  warning: 'text-warning',
  info: 'text-info',
} as const;

/** Pin a leaving toast in place so it fades out while the others close the gap. */
const pinLeaving = (el: Element) => {
  const e = el as HTMLElement;
  const stack = e.parentElement!;
  e.style.bottom = `${stack.offsetHeight - e.offsetTop - e.offsetHeight}px`;
};
</script>

<template>
  <Teleport to="body">
    <div
      class="toast-stack fixed inset-x-0 z-[80] flex justify-center px-3 pointer-events-none"
      aria-live="polite"
      role="status"
    >
      <TransitionGroup name="toast" tag="div" class="relative w-full max-w-md flex flex-col gap-2" @before-leave="pinLeaving">
        <div
          v-for="t in toasts"
          :key="t.id"
          class="toast-card pointer-events-auto w-full rounded-2xl bg-neutral text-neutral-content shadow-xl ring-1 ring-neutral-content/15 p-3"
          @click="!t.action && dismiss(t.id)"
        >
          <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div class="flex flex-1 basis-40 min-w-0 items-start gap-2.5">
              <component :is="icons[t.kind]" class="h-5 w-5 shrink-0" :class="iconClass[t.kind]" />
              <p class="flex-1 min-w-0 text-sm font-medium leading-5 wrap-anywhere">{{ t.message }}</p>
            </div>
            <button
              v-if="t.action && !t.secondary"
              type="button"
              class="toast-btn ml-auto bg-neutral-content/15"
              @click.stop="runAction(t)"
            >
              {{ t.action.label }}
            </button>
            <button
              v-else-if="t.secondary"
              type="button"
              class="h-8 w-8 -my-1.5 -mr-1 shrink-0 self-start rounded-full flex items-center justify-center text-neutral-content/70"
              aria-label="Schließen"
              @click.stop="dismiss(t.id)"
            >
              <XMarkIcon class="h-4 w-4" />
            </button>
          </div>
          <div v-if="t.action && t.secondary" class="mt-3 flex flex-wrap gap-2">
            <button type="button" class="toast-btn flex-1 bg-neutral-content/15" @click.stop="runAction(t)">
              {{ t.action.label }}
            </button>
            <button type="button" class="toast-btn flex-1 bg-neutral-content text-neutral" @click.stop="runAction(t, 'secondary')">
              {{ t.secondary.label }}
            </button>
          </div>
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<style scoped>
/* Sits above the bottom tab bar (its height is published as --tabbar-h). */
.toast-stack {
  bottom: calc(var(--tabbar-h, 0px) + var(--keyboard-inset, 0px) + 0.75rem + env(safe-area-inset-bottom));
}
.toast-btn {
  min-height: 2.25rem;
  padding: 0.375rem 0.875rem;
  border-radius: var(--radius-field);
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1.25;
  white-space: nowrap;
  transition: transform 0.12s ease;
}
.toast-btn:active {
  transform: scale(0.97);
}
.toast-move,
.toast-enter-active,
.toast-leave-active {
  transition: transform 0.25s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.2s ease;
}
.toast-enter-from {
  transform: translateY(1rem) scale(0.96);
  opacity: 0;
}
.toast-leave-to {
  opacity: 0;
  transform: scale(0.96);
}
.toast-leave-active {
  position: absolute;
  pointer-events: none;
}
</style>
