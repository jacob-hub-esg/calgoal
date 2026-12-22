# Calgoal

**Know when you're ready for the next progression.**

Calgoal is a free calisthenics app built around one question: *am I ready to move up?* Every exercise is a ladder of progressions, from the easiest version to the hardest. You log your sets, and Calgoal tells you when to move to the next step and which skills, like the muscle-up or front lever, your current levels unlock.

No account, no ads, no tracking. It works offline, and everything you log stays on your phone.

**[Open Calgoal →](https://jacob-hub-esg.github.io/calgoal/)** (best on a phone)

<p>
  <img src="screenshots/calgoal-1-pull-day.jpg" width="200" alt="Pull day: the exercise list with each exercise's current step, last session and a Ready to move up label">
  <img src="screenshots/calgoal-2-exercise.jpg" width="200" alt="Workout screen: an animation of the pull-up, the target in plain words and big boxes for each set">
  <img src="screenshots/calgoal-3-skills.jpg" width="200" alt="Skills screen: a grid of skills showing which are unlocked, close or locked">
  <img src="screenshots/calgoal-4-chart.jpg" width="200" alt="Progress chart of sets per session against the target line">
</p>

## Features

- **Progression ladders.** 53 exercises, each with 3 to 7 steps from easiest to hardest, and an animation for almost every step.
- **A move-up coach.** Log your sets. Once every set hits the target in two sessions in a row, Calgoal tells you you're ready for the next step. If a step is too hard, it suggests dropping back.
- **Skills to unlock.** 15 skills, including the muscle-up, front lever, handstand, planche and pistol squat. Each shows what it needs, for example 15 chest-to-bar pull-ups, and how close you are.
- **Workout mode.** Walks you through the day one exercise at a time, with last session's numbers as a guide and a timer for holds. Every set is kept as you type it.
- **Progress.** A chart for each exercise, a training calendar, weekly streaks and a history of level-ups. Missed logging a workout? Tap the day in the calendar and add it.
- **Your plan, your way.** Starts with Push, Pull and Legs. Add days like Abs or Back from templates, browse the library by body part, reorder, rename and change targets.
- **Beginner friendly.** Setup asks about your experience and equipment (just the floor, a pull-up bar, or a park) and builds a short starter plan to match.

## Install it

**Android or iPhone, from the website**

1. Open [the app](https://jacob-hub-esg.github.io/calgoal/) in Chrome (Android) or Safari (iPhone).
2. Android: tap **⋮**, then **Add to home screen**. iPhone: tap **Share**, then **Add to Home Screen**.
3. Open Calgoal from your home screen. It opens full screen and works without internet.

**Android app (APK)**

Download `Calgoal.apk` from the [latest release](https://github.com/jacob-hub-esg/calgoal/releases/latest) and open it. Android asks once to allow installing apps from your browser or Files app.

## Your data

There's no server and no account. Your plan, levels and log are saved in your browser's storage on your phone, and nothing is sent anywhere. Because the data lives only on your phone, use **Backup and data → Save backup file** now and then. The app reminds you if you haven't backed up in a while. The same backup moves your data to another phone.

## How it's built

- Plain HTML, CSS and JavaScript: no framework and no build step. The app is the files in this repository.
- The exercise animations are original SVG stick-figure animations drawn in code (`anim.js`, `moves.js`).
- It works offline through a service worker (`sw.js`).
- The Android app wraps the same files with [Capacitor](https://capacitorjs.com/) and is built by GitHub Actions (`.github/workflows/android.yml`).
- Built with a lot of help from Claude, an AI assistant.

To run it on your computer, serve this folder with any static web server, for example `python3 -m http.server`, and open `http://localhost:8000`.

Maintainer notes on publishing and building the Android app are in [docs/SETUP.md](docs/SETUP.md).

## Feedback

Ideas, bugs or a confusing screen? [Open an issue](https://github.com/jacob-hub-esg/calgoal/issues). It helps to say which phone and browser you used.

## Good to know

Calgoal is a training log, not medical advice. The move-up targets and skill requirements are common guidelines, not rules, so go by how your joints feel too.

## Credits

Fonts: [Big Shoulders Display](https://fonts.google.com/specimen/Big+Shoulders+Display), [Figtree](https://fonts.google.com/specimen/Figtree) and [IBM Plex Mono](https://fonts.google.com/specimen/IBM+Plex+Mono), all under the SIL Open Font License.
