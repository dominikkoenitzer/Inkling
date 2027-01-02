# Changelog

All notable changes to Inkling are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/), and this project adheres to
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Fixed
- A to-do an assistant moves while you tick or change it in the open note appears once, in its new
  place, with your change. Before, it could appear twice and the tick could get lost.
- A to-do that you and an assistant both moved appears once, and is never lost. Before, it could
  appear twice, and when each of you split the same list it could go missing.
- A new line that you and an assistant added the same way appears once, also next to a to-do you
  both ticked.
- A code block whose language holds a backtick stays whole when an assistant edits the note.

## [0.9.5] - 2026-12-24

### Changed
- Updates and the Mac install command come from Inkling's new address. Copies of 0.9.4 and older keep updating through the old one for now.
- A card is due from the start of its day. Before, a card reviewed in the evening came back in the
  evening.
- An export is written beside the chosen file and then takes its place, so a full disk leaves the
  earlier file as it was.

### Fixed
- A note is saved every few seconds while you type, not only at a pause, and once more when the
  window closes or Windows shuts down or signs out. Before, typing without a pause was lost when
  Windows ended Inkling.
- A card or deck name still being edited is saved when the window closes, the page changes, or
  Windows shuts down or signs out. If it cannot be saved, the window stays open once and says so.
- Damaged search data no longer stops notes, decks and tasks from being saved.
- A backup that cannot be read counts as a backup, and the newest one that holds notes is kept.
- When the data file is missing or empty and backups exist, Inkling says so and starts no new
  library. Before, a few starts replaced the backups with empty ones.
- A note that held text and was then emptied goes to the trash for 30 days. Before, it was deleted
  for good.
- A note that an AI assistant moves to the trash while you write in it comes back with your text.
- Rewording a flashcard line in a note keeps the card and its schedule.
- A note and its search entry are written together, so a full disk leaves no note that search
  cannot find.
- Data from a newer Inkling is refused at the start with a message, not opened.
- Markdown keeps blank lines and spaces in code, spaces beside bold and highlighted text, the first
  number of an ordered list, and a heading that ends in #.
- A cloze card keeps its twin when one of the two is edited.
- Space presses a focused button during a review, and a card taller than the window scrolls.
- Faint text, text in dark highlights and the edges of text fields are easier to see.
- An AI assistant can read a note with empty blocks in it.

## [0.9.4] - 2026-10-29

### Added
- Alt+Left, or Command+[ on a Mac, and the mouse's back button go back to the page before.

### Fixed
- Enter in a review shows the answer and then answers Good. Before, it did nothing until the
  last screen.

## [0.9.3] - 2026-10-27

### Fixed
- On a Mac, opening Inkling while an AI assistant had its MCP server running started nothing.
  The app opens now, and the assistant keeps its connection.

## [0.9.2] - 2026-10-27

### Added
- On a Mac, one Terminal command installs Inkling into Applications and opens it. Running it again
  updates it. The download page shows the command first on a Mac.
- The Mac app has its own menu bar: the app menu, Edit, View with Today, Flashcards and Search,
  Window, and Help with the keyboard shortcuts.
- Right-click in a note offers spelling suggestions, Learn Spelling (Add to Dictionary on Windows
  and Linux) and the edit commands.
- Sheets, the toast, pages, list rows and review cards ease in and out in a fraction of a second.
  With reduced motion turned on in the system, they only fade.
- Up and Down move through the Today rows and the deck list. Enter ends a review on its last
  screen, and Escape leaves the deck name and new card fields.

### Changed
- On a Mac, shortcuts use Command and show the Mac key symbols. Command and slash lists them all.
- The Mac app is signed ad hoc. It no longer looks for updates it cannot install itself: run the
  Terminal command again to update.
- Closing the window on a Mac keeps Inkling and the open note; the Dock icon and the Window menu
  bring it back. On a Mac, Command+W closes the sheet in front first.
- A click beside a sheet closes it, and focus goes back to the button that opened it.

### Fixed
- On a Mac, nothing in the title bar sits under the window buttons, at any width, in either theme
  and in full screen.
- The title bar keeps its buttons inside it when the text is zoomed in or out.
- On keyboards where Shift and 7 type a slash, Shift+Command+7 in a note makes a numbered list
  again instead of opening the shortcuts.
- Notes edited in the same instant keep a fixed order.
- If a note save, a Markdown export, a new, restored or deleted note, or a deck or card fails to
  load or save, Inkling now tells you in one sentence.
- The sidebar says there are no notes only once the notes have loaded.
- Screen readers follow the picked search result and hear toasts and when Today cannot load.
- Tab stays in the search box and inside a dialog whose last button is disabled. Focus moves to a
  sensible place when a card or deck goes away, and a focused delete button shows.
- A second Escape while a sheet closes no longer leaves the deck or review behind it.
- An assistant's edit that starts or ends between two blocks replaces the right text, and the
  backup before its first change is one whole copy.
- Messages about connecting an assistant no longer include system error text.

## [0.9.1] - 2026-10-24

### Added
- Enter adds a card from the front field too, so a cloze card needs no answer. In the card list,
  Enter saves a card's text and Escape puts it back.

### Changed
- After you add a card, the cursor is back in the front field for the next one.

### Fixed
- When an assistant and the editor change the same note at once, both changes are kept. Parts only
  one side touched are merged; a title the assistant set is no longer overwritten by a pending save.
- A note and its to-dos are saved together, so they can no longer get out of step.
- A ticked to-do stays ticked when you move it in the editor.
- Notes, to-dos, due cards and review times are read the same way whichever form their time was
  stored in, so nothing is sorted out of order or left off an assistant's list of recent changes.
- An empty cloze no longer splits its card in two.
- If saving a review, ticking a to-do or a search fails, Inkling now tells you.
- The error shown when Inkling cannot start no longer includes file paths or technical details.
- The backup taken at startup is a consistent copy, even while an assistant is writing.

## [0.9.0] - 2026-10-17

### Added
- Settings > Connect an AI assistant adds Inkling in one click to the assistant apps it finds on your
  computer, and Copy setup gives any other assistant what it needs.
- An assistant can now edit one section or one piece of text, rename notes, move them to the
  trash and back, see Today, quiz you on the flashcards that are due and make a note's flashcards.
  It can undo its own edits, and three ready prompts help it plan your day or quiz you.
- Your data is backed up before an assistant's first change in a session.
- Open notes and Today show an assistant's changes within seconds, without switching windows.

### Changed
- Study is now called Flashcards, in the sidebar, on Today and everywhere else.
- A new note you leave completely empty is removed when you move on, so no blank notes pile up.
- New note sits at the top of the sidebar; Shortcuts and Settings moved to its foot.
- F1 shows every keyboard shortcut. Ctrl+1 opens Today, Ctrl+2 opens Flashcards.
- Search lists Today, Flashcards, Settings and the shortcuts too, so you can jump there by name.
- A new note starts with the cursor in its title.
- Delete is now in the note's toolbar, not on the note list.
- Clicking a to-do's text on Today ticks it.
- Adding a card: Enter moves from the question to the answer, then adds the card.
- Review buttons show their keys, and the review lines up with the other pages.
- A long note or deck title wraps onto a second line instead of scrolling out of sight.

### Fixed
- Big titles no longer cut off the bottom of letters like g and y, or accents, at any zoom.

## [0.8.2] - 2026-10-14

### Fixed
- Cutting a to-do line and pasting it back can no longer swap two tasks: a task's id is never
  given to another one. Your data is backed up before the update changes it, as with every update.

## [0.8.1] - 2026-10-12

### Changed
- Today explains to-dos with a framed `[ ]`, and Ctrl+Enter ticks the to-do your cursor is in.
- Toolbar tooltips show their shortcuts, and fill-in-the-blank cards (`{{c1::word}}`) are
  mentioned where cards are made.
- Faint text is easier to read, nothing on screen is see-through any more, and the same icon
  no longer repeats on every row.
- Deleting a deck can be called off with "Keep it".

### Fixed
- An empty checkbox line no longer shows up on Today as "Untitled task".
- Words on separate lines of a to-do no longer run together in its title.
- Cards from a note in the trash no longer count as due, and they can be edited again once the
  note is gone for good.
- If Inkling cannot open its data, it says so and closes instead of hanging with no window.
- A to-do keeps its due date when its line moves to another note.
- Updating from 0.7 keeps the dark theme if you never picked one, and makes one "Tasks" note
  instead of one per notebook.
- Deleting a note waits for its last edit to be saved.
- Today notices a new day after the computer wakes from sleep.

## [0.8.0] - 2026-10-10

A calmer, simpler Inkling, built around your notes.

### Added
- Start Inkling with `--mcp` and an AI assistant can work with your notes, to-dos and decks.

### Changed
- One quiet sidebar: Today, Study and Settings, then all your notes. Notebooks are gone
  from the screen; every note is in one list.
- To-dos live in notes. Every open checkbox shows up on Today, and ticking it there ticks it
  in the note. Tasks made in the old Tasks tab move into a note called "Tasks".
- New light and dark themes, light by default. The window opens in your theme from the
  first frame.
- Today shows what is still open and which decks are due, nothing else.
- The installer is one click, and the download links stay the same from version to version.

### Removed
- The Tasks tab and its side panel, Grades, Progress, the focus timer, the streak, confetti
  and the other animations.
- The deck import and the scheduler optimiser. Parameters you already fitted still apply.
- Every setting except the theme.

### Fixed
- A note deleted for good takes its to-dos with it, so they no longer linger.
- The screenshot and script hooks for development no longer work in release builds.

## [0.7.0] - 2026-10-01

Decks from other flashcard apps, a scheduler fitted to your own reviews, and note cards that stay linked to
the lines they came from.

### Added
- Import deck, under the deck list. Reads an `.apkg` or `.colpkg` deck package, current exports
  and the older format alike. Basic, reversed, type-in and cloze cards arrive with their
  due dates, FSRS memory state and review history. Media, suspended cards and image
  occlusion stay behind, and the summary counts them. Importing the same file again adds
  only what is new.
- Optimise from my reviews, in Settings. With 400 or more reviews spaced a day or more
  apart it fits all 21 FSRS parameters to your review log, and keeps the fit only if it
  predicts your recall better than the parameters in use.
- Cloze cards. `{{c1::Bern}} is the capital of {{c2::Switzerland}}` makes one card per
  number and reveals the answer in place, in notes and in the deck editor.
- Longer answers. Lines indented under a `Term :: Definition` line become that card's
  answer, shown on their own lines.

### Changed
- A note's card lines build one linked deck. Making flashcards again after an edit updates
  the changed cards in place and keeps their schedule; new lines are added, deleted ones
  removed. No more duplicate decks.
- The scheduler moves from FSRS-4.5 to FSRS-6. Cards carry over as they are and come due
  when they did. The recall target stays at 90%.
- "Start focus session" in the palette starts the timer, or resumes the one running, and
  Today's Review opens the deck straight into its session.
- Keyboard support: open and delete sidebar pages and tasks, open Today's plan cards,
  rename decks and delete cards. Dialogs have a role and a label and give focus back when
  they close. Icon-only buttons and the focus timer's link picker are named, checkboxes
  show a focus ring, and a grade's Remove button appears on keyboard focus.
- The launch backup is written before the schema migration runs, not after it.
- The renderer runs sandboxed.
- Schema `user_version` 11 links decks to notes and cards to note lines and stores the cloze
  number, 12 adds an import key to cards, 13 re-indexes note search.
- Bun 1.4.2, and dependencies refreshed within their ranges (Electron 44.5). Each release
  tag is built once, from the frozen lockfile.

### Fixed
- Two copies of the app on one profile overwrote each other's notes. A second launch now
  brings the running window forward.
- The focus timer runs on the wall clock, so a throttled or hidden window keeps time.
  Resume is no longer offered for a session that already ended.
- The streak refreshes when you leave a review, at midnight and when the window gets focus,
  and Today and Progress refetch when the day changes. A streak carried over from the old
  counters keeps counting once new reviews come in.
- The activity heatmap always shows the current week.
- Renaming or deleting a task is written back into the note it came from. An open note
  reloads after its task is renamed or ticked and keeps unsaved edits.
- Undoing a page delete reopens the page in its own notebook.
- Search leaves trashed pages out, also when a late save lands after the delete, and
  indexes a partly formatted word as one word.
- Grades read a decimal comma (`4,5`) and refuse text that is not a number. A Swiss row
  passes or fails on the grade it shows, and averages ending in 5 round up.
- Review shortcuts no longer fire inside text fields or under an open overlay. A card's
  delete button shows on its own focus, not while you type in the card.
- Markdown export escapes lines that would read back as rules, headings or list items, and
  fences inline code that contains backticks.

## [0.6.0] - 2026-09-22

Inkling had grown a second way to do most things. This keeps one of each. No notes, tasks,
decks, grades or review history were touched.

### Removed
- The sticky board. Existing stickies become ordinary pages on first launch.
- The kanban board in Tasks, and `@dnd-kit` with it. The grouped list stays.
- `#hashtags`, their sidebar chips and the context-panel block.
- The journal notebook and its "Today's entry" shortcut.
- Notebook icon glyphs. A notebook is a colour and its initials.
- The recall-target setting. FSRS schedules for 90%.
- High-contrast mode, and the font-size setting.
- Markdown import, and CSV/TSV deck import. `Term :: Definition` lines in a note still
  build a deck.
- The trash browser. Deleting a page is still undoable from the toast and still cleared
  for good after 30 days.
- Progress panels: the 14-day forecast, the rating split, the stability readout, the
  subject table and the window switcher. Reviews, true retention, focused time, the streak
  and the activity heatmap remain.
- Both Tasks smart views, and the context panel's "Upcoming" block. What is due this week
  is in the Today sidebar.
- The global quick-add window (`Ctrl+Alt+N`), its second renderer bundle and the date parser.
- `[[wiki-links]]` and backlinks. Labels you already typed stay as plain text.
- PDF export. Markdown export stays.
- The onboarding wizard. First launch makes a notebook and a welcome page.
- The "Doing" task status, task priorities and subtasks. A task is a title, a due date and
  a checkbox.
- US letters and the 4.0 GPA scale. Swiss 1-6 and percentages remain, and rows entered
  under the US setting read as percentages, which is what they always were.
- Pinned notes, and the Progress numbers in the sidebar.
- Every emoji in the interface.

### Fixed
- A fresh install could not open its database. New databases were created at the oldest
  schema version and then walked through every migration since, and those steps reference
  columns the current schema no longer has. A new database is now created in its current
  shape; upgrades still replay what they need.

### Added
- `bun run smoke`: launches the built app against a throwaway profile and runs twelve
  checks through the real IPC bridge, covering the note-to-task bridge, search, undo, FSRS
  scheduling, grades, focus minutes, the streak and the review log. CI runs it too, under
  xvfb, so a broken fresh install fails the build instead of a release.

### Changed
- The context panel is the selected task's detail view. No selection, no panel.
- Schema `user_version` 10 drops the columns the removed features left behind and
  normalises rows still carrying `in_progress` or the US grading system.
- Screenshots in `docs/` regenerated against the current app.
- The editor is loaded when a page is opened rather than at startup. TipTap and ProseMirror
  were two thirds of the renderer bundle while the app opens on Today: 1881 kB down to
  819 kB, with the editor's 1065 kB fetched on demand.
- 9.8k lines of source down to 6.5k, 65 IPC handlers down to 46, one renderer bundle
  instead of two.

## [0.5.0] - 2026-08-17

**A face.** The logo was Inky with his face deleted, the same droplet path as the mascot,
minus the eyes, cheeks and smile, frozen in one green that never changed. This release makes
the mark the mascot, and makes it follow your accent the way it always claimed to.

### Changed
- **New app icon and logo.** Cream Inky on an ink-blue ground, with the face kept. A second
  simplified variant is used at 16 and 24px, where the mouth and cheeks render as mush. All
  nine rasters and the seven-size `.ico` are regenerated from the SVG.
- **`<LogoMark />` is genuinely accent-tinted.** It fills from `--accent` / `--accent-ink`
  instead of three hardcoded hex values, so the logo now changes with the theme colour
  alongside the rest of the UI. A new `--accent-ink` token carries the dark shade it draws
  the face with.
- **All five colour ramps reworked**: cleaner hues at higher chroma, same 50–900 structure
  so nothing downstream changes. Amber (`#BA7517` → `#E0921B`) was the worst of them; it was
  functionally brown.

### Added
- **`bun run icons`** regenerates every raster from `resources/logo.svg`, so the PNG/ICO set
  can no longer drift from the vector.

## [0.4.0] - 2026-08-16

**Progress.** Through v0.3.x Inkling could tell you what to do today but never what you'd
achieved: a flashcard stored only where SM-2 had left it, and every answer overwrote the
last. This release gives the app a memory, a permanent review log, then builds on it: a
modern scheduler, a Progress page, and a streak that's derived from what you actually did.
It also brings the desktop shell up to date, adds wiki-links, tags, import, and an undo for
deletion.

### Added
- **Progress view**, a new tab holding an activity heatmap over the last six months, **true
  retention**, reviews and focused hours, current and longest streak, a 14-day forecast of
  what's coming due, an Again/Hard/Good/Easy breakdown, your memory-state mix, and a
  per-subject table. Built on a new `review_log` table that records one immutable row per
  answered card.
- **FSRS-4.5 scheduling**, replacing SM-2. Instead of one "ease factor" per card, FSRS
  models **stability** (how long until recall drops to 90%) and **difficulty**, so it can
  schedule for an explicit *recall target* rather than an arbitrary multiplier. Each review
  button now shows the interval it would buy (`10m · 1d · 3d · 15d`). Existing cards are
  converted from their SM-2 state, not reset.
- **Recall target** setting: 85% / 90% / 95%. Higher means shorter intervals and more
  reviews; FSRS solves each interval for the number you pick.
- **`[[Wiki-links]]`**: type `[[Chapter 4]]` in any note to link another page. Unknown
  titles create the page, so you can link as you write. The context panel gains a **Linked
  from** section showing every note pointing at the current one.
- **`#hashtags`**: tags are read out of your note text (like `[]` becomes a task and
  `Term :: Definition` becomes a flashcard). The Notes sidebar lists every tag in the
  notebook with counts; clicking one filters the page list.
- **Import**: bring in **Markdown** files as pages (headings, lists, task lists, quotes,
  code, inline marks, and `[[links]]`), or a **CSV/TSV** of cards as a deck. The delimiter
  is detected rather than asked for, so exports from other flashcard apps work as-is.
- **Trash and undo**: deleting a page or sticky now moves it to a trash it can be restored
  from, with an **Undo** offered immediately. Trashed notes are cleared 30 days later.

### Changed
- **Streaks are derived from your history**, not from two counters in `settings`. The user
  bar, the Today greeting, and Progress can no longer disagree, and a session that ended
  without the app noticing still counts. An existing streak carries over on upgrade.
- **Electron 33 → 43.** Electron only patches its three newest majors, so every previous
  installer shipped an end-of-life Chromium. Also updated: better-sqlite3 11 → 13, React
  18 → 19, TipTap 2 → 3, Tailwind CSS 3 → 4, Vite 6 → 8, electron-vite 3 → 5,
  electron-builder 25 → 26, lucide 0.474 → 1.x.
- The version in Settings is now injected from `package.json` at build time; it had
  already drifted a release behind.
- A fresh database no longer creates the `events` table left over from the calendar module
  removed in v0.3.0. Existing databases keep their rows, as promised at the time.

### Fixed
- Deleting a note was an immediate, unconfirmed, unrecoverable `DELETE`.
- **The universal macOS build packages again.** better-sqlite3 v12+ is N-API based: it
  ships one prebuilt binary per platform/arch under `prebuilds/` and loads the one matching
  `process.arch` at runtime, so every slice of a universal build legitimately contains all
  of them. `@electron/universal` refuses to merge a `.node` file that is byte-identical in
  the x64 and arm64 slices unless it's listed in `mac.x64ArchFiles`, which it now is. Both
  binaries belong in the merged app, and that's what lets one download run on either chip.

### Notes
- Database migrations v4–v7 run automatically on first launch and are all additive; a
  backup is taken before any of them, as on every launch.
- 146 tests (was 53), including a full unit suite for the FSRS implementation and a
  Markdown export → import → export round-trip.

## [0.3.4] - 2026-07-19

Fixes from an adversarial review of the v0.3.0–v0.3.3 changes (all six verified), plus refreshed docs.

### Fixed
- **Grades keep their meaning when you switch systems.** Each assessment now records the grading system it was entered under, so changing the header toggle no longer silently reinterprets old grades. Previously a points entry that happened to be out of 6 could be misread as a failing Swiss grade, and a Swiss pass could land near the bottom of the US letter scale. (DB migration v3, additive; existing grades are backfilled from your current system.)
- **Switching the grading system mid-entry can't submit a wrong grade.** Changing the toggle while adding an assessment now clears the half-typed draft instead of reinterpreting a Swiss grade as a raw percentage.
- **The Today focus card won't discard a running session.** When a focus block is already in progress the card offers **Resume** instead of a second **Start**, and starting a new session banks any minutes already elapsed rather than orphaning them.
- **Segmented toggles stay visible in high-contrast mode.** The grading, theme, font-size and List/Board controls now carry a border, so they no longer vanish when high-contrast collapses the surface tones to a single colour.
- **The Tasks "All clear" banner tells the truth.** It now accounts for unchecked subtasks nested under a completed parent, so it won't claim you're done while an open task is on screen.
- **Deck "add card" fields read as fields.** The Front/Back inputs now sit on a distinct surface from their container instead of blending into one block.

### Changed
- README screenshots and hero banner regenerated for the current design (vertical navigation, four-tone surface ladder); tests badge now reflects 53 passing.

## [0.3.3] - 2026-07-18

Round two of the design review: tone separation, empty states, and width discipline.

### Changed
- **Wider surface ladder**: the content area is now visibly lighter than the sidebar and the rail visibly darker than both, in both themes.
- **Context panel auto-collapses**: it opens only when a note or task is selected (real context); otherwise it stays a slim strip. A manual toggle always wins.
- **Width discipline**: the tasks add-row is capped to the same 720px column as the list; the grades add-row collapsed into a "+ Add assessment" button that expands on demand.
- **Empty states**: a completed-only task list shows an explicit empty "To do" group; percentages round to one decimal everywhere (header and sidebar can no longer disagree).
- **Today**: the cleared banner is a slim one-liner so "Jump back in" moves up; the duplicated focus-minutes line is gone.
- **Notes sidebar**: Page and Sticky board are equal-width siblings; the journal shortcut has its own labeled section.
- **Focus timer**: tightened vertical rhythm and a visible progress track; segmented controls sit on a darker pill track everywhere.

## [0.3.2] - 2026-07-18

A design-review pass applying an 8-point critique of the visual system.

### Changed
- **Strict 4-tone surface ladder** (rail → sidebar → content → cards/inputs); nothing in between.
- **Sidebar nav is now vertical rows**: icon left, label right, 32px height, neutral pill highlight on the active tab instead of a green square.
- **Accent discipline**: green is reserved for interactive and active states; streak text is default foreground with only the flame colored.
- **One corner radius (8px) everywhere**; separation comes from background tone, not strokes.
- **Flat context panel**: tiny uppercase labels and plain rows instead of boxed cards; empty sections hide instead of repeating "nothing due" three times.
- **Today view density**: 28px greeting on a tighter type scale, compact 36px quick actions, and a "Jump back in" list of recent pages so the canvas is useful, not empty.
- Titlebar shows just "Inkling"; the notebook name lives in the sidebar header only.

## [0.3.1] - 2026-07-18

The clean pass, from a side-by-side review.

### Changed
- **Surfaces separate by elevation, not borders.** The rail, sidebar, and content each sit on their own background shade (rail darkest); hairline borders between panes are now nearly invisible in the normal themes. High-contrast mode restores strong borders.
- **Cards are raised again.** Plan cards, deck cards, the focus timer, flashcards, and form panels use the raised surface, so they float above the content instead of reading as cut-outs.
- **The titlebar blends in.** Window chrome now matches the app background in both themes; the black seam at the top is gone.
- **Context panel sections are cards**.
- **Rail initials are word initials** ("My Notebook" → MN), uppercase, so notebooks without a glyph still look deliberate.
- **A cleared Today plan centers itself** and offers three quick actions (new page, build a deck, add a task) instead of leaving the pane empty.

## [0.3.0] - 2026-07-18

The "make studying fun" release: Inkling sharpens from a four-pillar organizer into a study companion that tells you what to do today.

### Added
- **Today view**, a new home tab and the app's new default, which auto-assembles a daily study plan: flashcard decks with due cards, tasks due today (with inline check-off), your lowest-averaging subject, and a suggested 25-minute focus block, each with a one-click start. Clearing the plan earns a confetti celebration.
- **Grading systems**: choose **Swiss 1–6** (6 best, 4 = pass; grades entered directly and averaged by weight), **US letters + 4.0 GPA**, or plain **percentages**. Switchable from the Grades header or Settings; the sidebar, Today plan, and grade rows all follow.
- **User bar**, a panel pinned to the bottom of the sidebar: Inky + streak status, a **live Pomodoro chip** (visible and pausable from any tab), and settings. The previously dead space at the bottom of the app now works for a living.
- **Notebook icon covers**: every notebook can pick a monochrome glyph (flask, calculator, globe, brain, …) from the app's own icon family, shown on its gradient squircle in the rail, the sidebar header, and Today plan cards. School starter notebooks come pre-iconed.

### Changed
- **Design-consistency pass**: icons normalized to a 4-step scale (18 nav / 16 standard / 14 meta / 12 floor; previously 11 ad-hoc sizes from 9–20 px), micro-text unified at 11 px, view headings unified, larger hit targets.
- **Micro-interactions everywhere**: staggered list entrances, plan cards that lift on hover, press-scale on every button, a flickering streak flame, checkbox pop on completion, all honoring `prefers-reduced-motion`.
- Notebook rail squircles now use a subtle color gradient; the sidebar's due-this-week and context-panel items are clickable.

### Removed
- **Calendar module**: Inkling is a study companion, not a scheduling app; students already have calendars. Task due dates (with natural-language quick-add) fully cover in-app scheduling. Existing `events` data stays untouched in the database; only the UI and APIs are gone.

## [0.2.1] - 2026-07-13

### Fixed
Findings from an adversarial review of the 0.2.0 additions (all verified):
- **Markdown export no longer drops content**: a list item's second paragraph, code block, or blockquote is now preserved (previously only the first paragraph + nested lists survived).
- **Markdown export escapes metacharacters**: literal text like `- not a list` or `*args` round-trips instead of being reinterpreted as formatting.
- **PDF export handles large notebooks**: renders via a temp file instead of a `data:` URL, so big exports no longer fail silently past Chromium's ~2 MB URL cap.
- **Export failures surface an error** instead of failing silently (and the PDF print window is always cleaned up).
- **Grade header is internally consistent**: the shown percentage, letter, and GPA are derived from one rounded value, so they can't disagree at a cutoff.

## [0.2.0] - 2026-07-13

### Added
- **Grade tracker**, a new per-subject module. Log assessments (score / max / weight) and see a live **weighted average, letter grade, and 4.0 GPA**, with an overall GPA across subjects in the sidebar. (DB migration v2, additive.)
- **Export a whole notebook as PDF**: from Notebook settings, render every page into one print-styled document.
- **Auto-updates**: packaged builds check GitHub Releases for new versions via `electron-updater`.
- **Universal macOS build**: a single `.dmg`/`.zip` runs natively on both Intel and Apple Silicon.

### Changed
- The sidebar gained a fifth module tab, **Grades**.

## [0.1.3] - 2026-07-13

### Added
- **Export a note as PDF**: renders the note to a clean, print-styled document via Electron's `printToPDF`. The note toolbar's Export button now offers **Markdown** or **PDF**.

## [0.1.2] - 2026-07-13

### Added
- **Export a note as Markdown**: a toolbar button serializes the note (headings, lists, task lists, quotes, code, links, inline marks) and saves it via a native dialog. The pure converter is unit-tested.
- README **Themes** section showing the Dark and Cozy themes side by side.

## [0.1.1] - 2026-07-13

### Added
- **Cross-platform builds**: macOS (`.dmg` + `.zip`) and Linux (`.AppImage`) targets alongside the Windows NSIS installer.
- **Release automation**: a GitHub Actions matrix workflow builds installers for Windows, macOS, and Linux and attaches them to the release.

### Changed
- Redesigned the README hero banner into a product shot.

## [0.1.0] - 2026-07-13

First public release.

### Added
- **Notes**: TipTap pages (toolbar + live markdown shortcuts) and a freeform sticky board; debounced autosave flushed on blur/unmount.
- **Tasks**: list + kanban board, due dates, priorities, subtasks, and Today / This Week smart views across notebooks.
- **Calendar**: week/month grids, weekly-recurring class blocks (`WEEKLY;BYDAY=…`), task due-dates surfaced automatically, drag-to-reschedule.
- **Study**: SM-2 spaced-repetition flashcards, one-click decks from `Term :: Definition` lines, Pomodoro focus timer, gentle streak.
- **Cross-linking**: note checkboxes are real bidirectional tasks; task due-dates appear on the calendar; bolded terms become flashcards.
- `Ctrl+K` command palette over SQLite **FTS5** search; `Ctrl+Alt+N` global quick-add with natural-date detection.
- Dark + Cozy themes, high-contrast mode, adjustable font size, 3-step onboarding, and the **Inky** mascot.
- WAL-mode SQLite with rolling local backups (last 5); `contextIsolation`/`nodeIntegration`-safe Electron setup.
- Generated multi-size app icon and a **Windows NSIS installer**.
- **Vitest** unit suite (recurrence, parsing, color system) and **GitHub Actions CI** (typecheck · test · build).

### Fixed
Final QA pass: 15 defects found by an adversarially-verified review and fixed:
- Calendar drag no longer fires a spurious click that reopened a dialog or jumped to another tab.
- Today / This Week smart views now surface subtasks whose parent isn't in the result set.
- Month-grid **“+N more”** now counts hidden items correctly (and never hides items without an indicator).
- Flashcard grading is guarded against double-fire and against keypresses on the completion screen.
- Quick-add: fixed double-submit duplicates, the un-selectable “Note” kind, and auto-hide firing mid-typing.
- Deleting the active notebook no longer strands a phantom editor over a deleted note.
- Sticky notes flush their debounced autosave on unmount/blur (no lost edits); saves landing after delete are safe no-ops.
- Nested subtask text no longer folds into the parent task’s title.
- A quick-add of only a date (e.g. `friday`) gets a neutral title instead of the raw date word.

[0.9.5]: https://github.com/dominikkoenitzer/Inkling/releases/tag/v0.9.5
[0.9.4]: https://github.com/dominikkoenitzer/Inkling/releases/tag/v0.9.4
[0.9.3]: https://github.com/dominikkoenitzer/Inkling/releases/tag/v0.9.3
[0.9.2]: https://github.com/dominikkoenitzer/Inkling/releases/tag/v0.9.2
[0.9.1]: https://github.com/dominikkoenitzer/Inkling/releases/tag/v0.9.1
[0.9.0]: https://github.com/dominikkoenitzer/Inkling/releases/tag/v0.9.0
[0.8.2]: https://github.com/dominikkoenitzer/Inkling/releases/tag/v0.8.2
[0.8.1]: https://github.com/dominikkoenitzer/Inkling/releases/tag/v0.8.1
[0.8.0]: https://github.com/dominikkoenitzer/Inkling/releases/tag/v0.8.0
[0.7.0]: https://github.com/dominikkoenitzer/Inkling/releases/tag/v0.7.0
[0.6.0]: https://github.com/dominikkoenitzer/Inkling/releases/tag/v0.6.0
[0.5.0]: https://github.com/dominikkoenitzer/Inkling/releases/tag/v0.5.0
