# Maintainer notes

How Calgoal is published and how the Android app is built. Visitors don't need any of this; see the [README](../README.md).

## The website

The app is served by GitHub Pages from the `main` branch, root folder (**Settings → Pages**). Its address is `https://jacob-hub-esg.github.io/calgoal/`.

## Updating the app

1. Upload the changed files to the repository, replacing the old ones.
2. Change `VERSION` in `sw.js` (for example from `"v9"` to `"v10"`) so phones pick up the update. The new version appears the second time someone opens the app.
3. If you add a new file the app needs, add it to the `FILES` list in `sw.js` and to the copy step in `.github/workflows/android.yml`.

## The Android app (Calgoal.apk)

GitHub Actions builds the app from the same files with Capacitor. Nothing needs installing on a computer.

**One-time setup**

1. The repository needs `package.json`, `package-lock.json`, `capacitor.config.json`, `prepare-android.js`, the four `android-*.png` images, and `.github/workflows/android.yml`.
2. In **Settings → Secrets and variables → Actions**, add two repository secrets:
   - `CALGOAL_KEYSTORE`: the long text from the signing-key file
   - `CALGOAL_KEYSTORE_PASSWORD`: the password from the same file

Keep the signing key and password somewhere safe, **never in this repository**. Every update must be signed with the same key. Without it, Android only installs a new version after uninstalling the old one, which deletes the app's data.

**Build and install**

1. Open the **Actions** tab, choose **Build Android app**, then **Run workflow**. It takes about 5–10 minutes.
2. Open the **Releases** page on the phone and download `Calgoal.apk` from the newest release.
3. Open the file. Allow your browser or Files app to install apps when Android asks. If Play Protect warns that the developer is unknown, choose **Install anyway**.

**Updating:** upload the changed files, run the workflow again, and install the new `Calgoal.apk` over the old one. Your data stays.

The Android app keeps its own data, separate from the website version. Move it across with **Backup and data**. In the Android app, **Save backup file** opens Android's share menu, so the file can go to Drive, Files or email.
