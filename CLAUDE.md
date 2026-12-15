# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev       # Start Vite dev server (HTTPS via basic-ssl plugin)
npm run dev:http  # Same, but plain HTTP — for automated browser checks (see Verification)
npm run build     # Type-check (vue-tsc) + production build
npm run typecheck # vue-tsc only
npm run preview   # Preview production build
```

No test runner or linter is configured. `npm run build` (vue-tsc + Vite) is the static check.

## Verification

There is one Supabase project and it holds **production data**. To exercise the UI without
touching it, the project has an isolated test fixture.

**Never seed or test against any household other than
`00000000-0000-4000-8000-000000000001`.** All fixture rows use `00000000-…` UUIDs; real rows are
`gen_random_uuid()`.

The pieces:

- `scripts/seed-test-data.sql` — idempotent fixture (test household, two shopping lists with
  checked and unchecked entries, an offer running today and one still ahead, aisles, chores in every freshness state and assignment mode with
  three days of completions (95 XP, streak 3 — the next completion is a level-up), on-demand chores
  (rhythm ran out, resting, without rhythm), a shop with four
  rewards, an open voucher and a cancelled one (54 coins), two locations with products
  in every expiry state, finance people/categories/transactions, a recipe whose description
  deliberately contains `<img onerror>` to check sanitising). Run it via the Supabase MCP `execute_sql`; it runs
  privileged and bypasses RLS, so no service-role key is needed. It resolves the test user by
  e-mail and aborts with a clear message if that user is missing.
- The test user `test@magaziner.test` lives in Supabase Auth. Creating users and typing passwords
  is the human's job — if it's missing, ask.
- `.env.local` (gitignored via `*.local`) holds `VITE_DEV_LOGIN_EMAIL` / `VITE_DEV_LOGIN_PASSWORD`.
  When set, `src/main.js` signs that user in **before** mounting, so the router guard finds a
  session. Guarded by `import.meta.env.DEV`, so the block is eliminated from production builds —
  re-check with `grep DEV_LOGIN dist/assets/*.js` after touching it.
- `.claude/launch.json` runs `dev:http` on port 5173. HTTP because the automated browser rejects
  basic-ssl's self-signed certificate; `localhost` is a secure context either way, so the camera
  still works. Testing the PWA from a phone over the LAN still needs plain `npm run dev`.

The loop: seed → `preview_start` → drive the UI with the browser tools → check
`read_console_messages` → confirm the write server-side with `execute_sql` → re-seed to restore the
fixture.

## Architecture

**Mein Magaziner** is a Vue 3 household inventory/management PWA backed by Supabase. It is in German.

**Tech stack:** Vue 3 (`<script setup>` SFCs), TypeScript, Vite, Tailwind CSS + DaisyUI, Supabase (auth + database + storage), Chart.js/vue-chartjs, vue-qrcode-reader, vite-plugin-pwa.

### Multi-household model

Every domain row (items, chores, shopping list, recipes, finance transactions, …) belongs to a `household_id`, not a `user_id`. A user is a member of one or more households via the `household_members` join table and has exactly one **active household** at a time, stored as `user_profiles.active_household_id`. RLS policies on domain tables clip reads/writes to the caller's **active** household via the `SECURITY DEFINER` helper `private.is_active_household(hid)` (membership-only tables like `household_members` use membership checks). So a plain `select('*')` already returns only the active household's rows. Household-owner-only RPCs (invite creation, member removal, ownership transfer, account deletion) live in `public` schema as `SECURITY DEFINER` functions with `EXECUTE` revoked from `anon`.

When the active household changes, `App.vue` clears every domain store and re-fetches (watcher on `activeHouseholdId`). Every fetch takes a `householdSnapshot()` (from `useActiveHousehold.ts`) before awaiting and drops the response if the household changed meanwhile. Inserts must include `household_id: activeHouseholdId.value`; there is no DB-side trigger filling it anymore.

### Realtime and activity

`useRealtime.ts` opens one Supabase Realtime channel per active household (tables in the
`supabase_realtime` publication: `shopping_list`, `shopping_lists`, `chores`, `chore_completions`,
`chore_areas`, `chore_kudos`, `household_game_state`, `rewards`, `reward_redemptions`, `items`, `item_instances`,
`activity_log`). Shopping and chore changes are applied row by row
(`applyRemote` in the composables, idempotent because our own writes echo back); inventory changes
trigger a debounced silent re-fetch. DELETE events are unfiltered and only carry the id — ignore
unknown ids. `activity_log` is written exclusively by DB triggers (`private.trg_*`) and the game RPCs
(`complete_chore`, `give_kudos`, `redeem_reward`, `fulfill_redemption`), and read by the dashboard's activity widget.

### Aufgaben (chores) and the game

Plan and rules: `docs/plan-todo-gamification.md`. Recurring chores have `interval_days` + `next_due`
(freshness = how far into the interval we are), one-off chores an optional `due_date`. `on_demand`
(„Bei Bedarf“) chores have an optional usual rhythm (`interval_days` + `next_due` both set or both
null) and `needed_since` („Ist dran“, a plain client update); they are never red, cost no energy and
give no on-time/rescue bonus — done before they are due (not flagged and rhythm running, or without
rhythm within 12 h of the last time) they count as `early`. Completing
always goes through `complete_chore(p_chore_id)` (SECURITY DEFINER): it computes XP/coins, writes
`chore_completions` + `game_ledger`, advances `next_due`, rotates `current_assignee`
(`fixed`/`rotate`/`fair`/`open`), recomputes the streak in `game_member_state` and logs activity.
`complete_chore(p_chore_id, p_partner_ids)` books a joint completion: XP × (1 + 0.2 per extra person),
split evenly; the doer's row is the primary (`group_id` null, flag `joint`), each partner gets an own
row with `group_id` = primary. Household-wide counts (quests, recap highlights) use primary rows only;
per-person stats count every row. `share_completion` re-books the doer's latest completion with
partners (undo + complete in one transaction); undo on the primary removes the partner rows too.
`undo_chore_completion` reverts the doer's own completion within 24 h. `game_ledger`,
`chore_completions` and `game_member_state` have select-only RLS — never write them from the client.
XP and coin balances are `SUM()`s over the ledger; `game_status()` returns them per member.
The reward formula lives in SQL and is mirrored in `src/utils/game.ts` (`xpPreview`) for the
"+XP" chip — change both together. "Löschen" archives (`archived_at`) so history stays linked.

Team layer (M2): `household_game_state` holds energy (0–100, coin factor ×1.2 ≥ 80 / ×0.5 < 30; the nightly
decay escalates: each red chore costs effort points × days red, max 20 per chore and 40 per night —
`private.energy_drain`, mirrored in `energyDrain` in `src/utils/game.ts`),
the current `week_start`, `weekly_goal_xp` and `goal_streak`. The week rolls over **lazily**:
`private.ensure_week` (called by `game_status` and `complete_chore`) closes the old week into
`game_weeks` (the recap), pays the goal bonus and draws three `game_quests`. The pg_cron job
`magaziner-game-daily` (02:05 UTC) runs `private.game_daily()` — rollover, end-of-pause shifting
and the once-a-day energy decay — for every household with chores. Quest progress is always
*computed* from completions (`private.quest_progress`), never counted. Streaks (`private.streak_calc`)
allow one missed day per ISO week (joker); days in `game_pauses` (member away or whole household,
`set_away` / `set_household_pause`) bridge without counting. Badges are `user_badges`, awarded in
`private.award_badges`. Texts for quests/badges live in `src/data/gameCatalog.ts`. To test a
rollover in SQL, shift the test household's completions, ledger, quests and `week_start` back
7 days inside `begin; … rollback;` and call `game_status()` as the test user
(`set_config('request.jwt.claims', …, true)`).

Shop & Kudos (M3): `rewards` are plain RLS rows (anyone in the household edits them, "Löschen"
archives). `redeem_reward` checks the balance under a per-member advisory lock, books `-cost`
(`redeem`) and creates a `reward_redemptions` voucher; `fulfill_redemption` is for the *other*
members (alone in the household: yourself); `cancel_redemption` refunds within 24 h. Vouchers and
`chore_kudos` are select-only for clients. `give_kudos(completion, emoji)` — one per giver and
completion, never your own — books +1 coin for the doer with `ref_id` = the completion, so undoing
the completion removes it too. `member_stats(user)` (SECURITY INVOKER) feeds the profile sheet.
Kudos can't be exercised end-to-end in the one-member test household.

Kudos-Runde (`useKudosRound` + `KudosRoundSheet`, mounted in `App.vue`): at app start and after > 5 min in the
background it presents received kudos and up to six completions of others since
`game_member_state.kudos_seen_at` (moved forward only, by `mark_kudos_seen`), once no other sheet is open.
Kudos arriving while the app is visible show a toast instead (`announceKudos` in `useChores`). To try it with
one member, wrap `window.fetch` in the page with fake members/completions and dispatch `visibilitychange`.

### Push notifications

Web-Push for finance and chores. Flow: `finance_transactions` INSERT → trigger
`private.trg_finance_push` (skips rows without `auth.uid()`, i.e. seeds/admin SQL) writes an event
into `private.push_outbox` and `pg_net`-posts `{ event_id }` to the Edge Function `send-push`
(source in `supabase/functions/send-push/`, deployed with `verify_jwt = false`). The function
claims the event via `claim_push_event` (`service_role` only — that's the auth: a forged id finds
nothing), gets the text data plus the `push_subscriptions` of all **other** household members,
sends with `web-push` and deletes subscriptions that answer 404/410. Logs: `[send-push] …` in the
function logs.

- Chores (M4): events have a `kind` (`finance` default, `chore_done`, `reward_redeemed`, `energy_low`,
  `digest`, `kudos`), a `payload` and optional `recipient_ids`, queued through `private.enqueue_push` (skips the
  HTTP call when no matching subscription exists, never raises). Sources: triggers on
  `chore_completions` (a deferred constraint trigger, so a joint completion is announced once with all
  names and never to its participants) / `reward_redemptions` / `chore_kudos`, `private.decay_energy` (first drop below 30) and the
  pg_cron job `magaziner-game-digest` (06:30 UTC → `private.digest_household` per household).
  `push_subscriptions.topics` (`finance`, `digest`, `chore_done`, `reward`, `energy`, `kudos`; switched per device
  via `set_push_topics`) filters recipients in `claim_push_event`. Test claim filtering in
  `begin; … rollback;` with a fake `https://push.invalid/…` subscription for the test user, and
  `compose()` by inserting an outbox row for the test household and `net.http_post`-ing its id
  (the response lands in `net._http_response`).
- Keys: public VAPID key in `.env` as `VITE_VAPID_PUBLIC_KEY`; `VAPID_PUBLIC_KEY`,
  `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` are Edge Function secrets (Dashboard → Edge Functions →
  Secrets). The private key is never committed — locally it sits in the gitignored
  `supabase/functions/.env.local`. Rotating the keys invalidates every subscription.
- Client: `usePush.ts` (opt-in per device in Settings, `register_push_subscription` RPC so the
  same browser can move to another account; `forgetPushOnThisDevice` runs on sign-out;
  `refresh()` on login re-links the subscription). `Notification.requestPermission()` must be the
  first await inside the click handler (Safari).
- Service worker: still `generateSW`; the handlers live in `public/push-sw.js` and are pulled in via
  `workbox.importScripts`. `npm run dev` registers no service worker, so push can only be tried in
  a build (`npm run build && npm run preview`) or the deployed app. iOS needs the app on the Home
  Screen (16.4+); without `PushManager` the Settings section explains that.
- New push type: add the kind to the outbox check and `private.push_topic` (new topic: also the `topics` default,
  `set_push_topics` and `PUSH_TOPICS`; existing devices don't get it on their own), enqueue it, and add a
  branch in `compose()` in the function (redeploy with `verify_jwt = false`).

### State management

No Pinia or Vuex. All shared state lives in module-level `ref()`s inside composables in `src/composables/`. Each composable owns one feature domain:

| Composable | Domain |
|---|---|
| `useAuth.ts` | Supabase auth session, login (password + Google OAuth), logout, account deletion |
| `useProfile.ts` | The current user's `user_profiles` row + avatar upload to Supabase Storage |
| `useHouseholds.ts` | List of households the user is a member of, create / rename / delete / switch |
| `useActiveHousehold.ts` | Thin selector exposing `activeHouseholdId` from the profile |
| `useHouseholdMembers.ts` | Per-household member list, kick member, transfer ownership |
| `useInvites.ts` | One reusable invite link per household: create, revoke, accept |
| `useInventory.ts` | Items, packages (instances), expiry, minimum-stock automation, barcodes, locations, categories, undo |
| `useDashboard.ts` | Widget layout, stored in `user_profiles.dashboard_layout` (localStorage is only a cache) |
| `useDashboardStats.ts` | Computed stats for dashboard widgets |
| `useFinance.ts` | Members, categories, transactions (expenses + payments), splits |
| `useExpenseSplits.ts` | Form-side split math shared by ExpenseWizard (create + edit) |
| `useRecipes.ts` | Recipe CRUD + photo upload (`recipe-images` bucket, path `{household_id}/…`) |
| `useShoppingList.ts` | Entries of the active list: add/edit/delete with undo, autocomplete history, realtime apply |
| `useShoppingLists.ts` / `useShoppingCategories.ts` | Multiple lists per household / aisles |
| `useChores.ts` | Chores, rooms (`chore_areas`), recent completions; complete/undo via RPC, realtime apply |
| `useGame.ts` | `game_status()`: per member XP/level/coins/streak/badges/away, team energy, weekly goal, quests, recap; vacation RPCs; `member_stats`; reward events for the „+XP“ burst and level-up sheet |
| `useKudosRound.ts` | What the Kudos-Runde shows after an absence, and when |
| `useRewards.ts` | Shop: rewards CRUD, vouchers (redeem / fulfil / cancel via RPC), realtime apply |
| `useActivity.ts` | Household activity feed (`activity_log`) |
| `usePush.ts` | Web-Push opt-in for this device (see Push notifications) |
| `useRealtime.ts` | One realtime channel per active household |
| `useToast.ts` / `useConfirm.ts` | App-wide snackbar (with undo) and promise-based confirm sheet |
| `usePageTitle.ts` | Lets a view override the header title |
| `useTheme.ts` / `useThemeColors.ts` | Light/dark/system mode + computed DaisyUI palette tokens |
| `useChangelog.ts` | What's-new pop-up: tracks last-seen version vs. `CURRENT_VERSION`, can be opened by hand |

Data fetching happens directly inside composables via the Supabase client (`src/supabase.ts`). There is no separate API layer.

### Routing

`src/router/index.ts` defines all routes and a `beforeEach` navigation guard that enforces authentication. The guard waits on `useAuth().isAuthReady` (which itself awaits profile loading) before deciding, and preserves the originally requested URL via `query.redirect` so e.g. an invite link survives the login round-trip.

Public routes (no `requiresAuth`): `/login`, `/forgot-password`, `/update-password`, `/auth/callback` (OAuth landing), `/join/:token` (invite). Everything else requires auth.

Route `meta` (typed in `src/router/meta.d.ts`) drives the shell: `layout: 'bare'` renders without
app bar/tab bar, `title` is the header title, `tab` highlights the bottom tab, `back` is the
fallback route for the header's back arrow. Routes are lazy-loaded except the dashboard.

### Views and components

- `src/views/` — one file per route. Notable: `AuthCallbackView` (OAuth landing → forwards to stashed redirect target), `SettingsView` (profile + households + theme + Konto with "Gefahrenzone" for account deletion), `InviteAcceptView` (`/join/:token`, public).
- `src/components/finance/` — finance sub-views (Overview with settle-up suggestions and the `BalanceHistory` curve — replays transactions through `balanceDeltas`, the same helper the current balances use, Expenses grouped by month, Statistics) **and** the multi-step `ExpenseWizard.vue` / `PaymentWizard.vue`, used for both creating and editing (`transaction` prop; `PaymentWizard` also takes `prefill` for „Ausgleichen“).
- `src/components/settings/` — `AvatarUpload`, `HouseholdSwitcher` (with invite link + member list + kick / transfer-ownership UI).
- `src/components/dashboard/` — `WidgetGallery` (sheet UI to add widgets).
- `src/components/widgets/` — dashboard widget types (all wrap `WidgetShell.vue`: surface card + tinted icon chip + title + slot; counters use `WidgetStat.vue`). Rendered dynamically by `DashboardView.vue` from the user's layout; chart widgets are async components. Add a new widget by: writing the `Widget*.vue`, adding its type string to `WidgetType` in `useDashboard.ts`, registering it in `WIDGET_REGISTRY` in `DashboardView.vue`, and adding a catalog entry in `WidgetGallery.vue`'s `SECTIONS`.
- `src/components/layout/` — `TheAppBar` (title, back arrow, `#header-actions` teleport target, avatar), `TheTabBar` (bottom navigation, publishes `--tabbar-h`), `MoreSheet`.
- `src/components/ui/` — shared primitives: `BottomSheet` (**the** modal — never use daisyUI `modal`/`<dialog>` or `alert`/`confirm`), `ToastHost`, `ConfirmHost`, `AppFab`, `SwipeRow`, `Stepper`, `EmptyState`, `SectionHeader`, `Skeleton`, `UserAvatar`, `BrandMark`, `OfflineBanner`.
- `src/components/chores/` — Aufgaben: `ChoreRow` (freshness bar + XP chip), `ChoreSheet` (editor), `TeamCard`, `LevelAvatar`, `RoomGrid`, `QuestBoard` (goal, quests, streak, badges), `VacationSheet`, `WeeklyRecapSheet`, `OnboardingSheet` (intro + starter templates from `src/data/choreTemplates.ts`), `RewardBurst` + `LevelUpSheet` (mounted once in `App.vue`), `RewardShop` + `RewardSheet`, `ProfileSheet`
  (tap an avatar in the team card), `JointSheet` („Zusammen“ picker for 3+ members, mounted in `App.vue`), `KudosRoundSheet`. The view switches list/rooms/quests/shop via `?view=`; kudos live in the list's Verlauf.
- `src/components/inventory/`, `shopping/` — feature sheets (item form/detail, location, categories, shopping item edit, stock-from-shopping).
- `src/components/ChangelogModal.vue` — the "What's new" sheet driven by `useChangelog`; entries with `highlights` get a page-by-page tour first.

### Styling

Tailwind CSS v4 with DaisyUI v5 and two custom themes defined in `src/style.css`: `magaziner` (light, default) and `magaziner-dark`. Font: Figtree (self-hosted via `@fontsource-variable`). Custom utilities: `surface` (the standard card), `pressable` (tap feedback), `font-display` (headings). Use DaisyUI component classes (`btn`, `input`, `tabs`, …) plus Tailwind utilities; don't hard-code colours — use theme tokens (`text-primary`, `bg-base-200`, …).

Layout rules: the page lives in `App.vue`'s `<main>` (max-w-2xl). Anything `position: fixed` inside a view (add bars, edit bars) must be teleported to `body` — the route transition applies a `transform`, which would re-anchor it. Use `--tabbar-h`, `--keyboard-inset` and `env(safe-area-inset-*)` for bottom offsets. Feedback goes through `toast` (with `toast.undo(...)` for destructive actions) — prefer undo over a confirmation; use `confirmDialog` only for things that can't be undone.

Dates: all DB dates are local `YYYY-MM-DD`. Use `src/utils/date.ts` (`todayLocalISO`, `daysUntil`, `expiryStatus`, …) — never `toISOString().split('T')[0]`. Search: use `normalize`/`searchTerms` from `src/utils/text.ts` (umlaut-tolerant).

The dashboard grid is always `grid-cols-2`, regardless of viewport — widgets are designed with two columns in mind. A widget's `colSpan: 2` fills the row.

### Database changes

Schema is managed through Supabase migrations applied via the Supabase MCP `apply_migration` tool. After any DDL run `get_advisors` (security + performance) and address new lints. Common gotchas:

- pgcrypto lives in the `extensions` schema — qualify it (`extensions.gen_random_bytes(...)`) inside `SET search_path = public` functions.
- `CREATE OR REPLACE FUNCTION` resets `EXECUTE` grants; re-`REVOKE FROM PUBLIC, anon` and `GRANT TO authenticated` after every change.
- For PostgREST embed (`select('foo, related_table(*)')`) you need an explicit FK between the two tables, not a shared FK to a third table.

### Environment variables

Supabase credentials are loaded from `.env`:
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_KEY` (the anon/publishable key — note the variable name omits `_ANON_`)

## Conventions

### Changelog

When you ship a user-visible feature or fix, add an entry at the **top** of `src/changelog.ts` with a bumped `version`, today's `date` (ISO), an optional short `title`, and bullets written in German from the user's perspective. Bumping the top-most version is what triggers the "What's new" pop-up on existing installs — `useChangelog.ts` compares the localStorage `lastSeenChangelogVersion` against `CURRENT_VERSION` (re-derived from `changelog[0].version`) and renders `ChangelogModal.vue` whenever there are newer entries. Brand-new installs are silently bootstrapped to the current version on first login.

Skip the entry only for invisible refactors / internal cleanups that the user wouldn't notice. When in doubt, add it — the bullets are tiny.

### German UI strings

All user-facing copy is German (`du`-form). Tooltips, alerts, errors, button labels — everything. Code identifiers and comments are English.
