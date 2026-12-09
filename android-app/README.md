# Warrior Republic Android app

This is a separate Capacitor Android application project. It does not replace or modify the GitHub Pages website.

## Source of truth

- The website source remains in `../warrior_republic/`.
- The app preparation script copies the current website HTML into the app bundle.
- The exact original Constitution PDF from the website source is copied byte-for-byte into the app bundle. It is not regenerated, reformatted or replaced.
- App-specific navigation and controls are injected only into the generated app bundle. The website source files remain unchanged.

## Technology

- Capacitor Android 8.6.3
- Capacitor CLI 8.3.8
- Node.js 24+
- Java 21 and Android Gradle build tools

## Mobile application experience

- A one-time welcome screen appears on first launch.
- On later launches, the app opens the Governance home.
- Bottom navigation has exactly three tabs: Home, Chats and More.
- Home returns to the existing Warrior Republic website homepage.
- Chats has a dedicated conversation screen and clearly indicates that messaging is not active until a secure messaging service is connected.
- More contains Governance, the Constitutional Library, Executive Orders, Policies, notifications, notification preferences and appearance controls.
- The existing full-screen document and PDF reading experience hides app navigation (Option B) until the reader is closed.
- The website's existing legal text, records and PDF source remain authoritative.

## Local build

From this directory:

```bash
npm install
npm run prepare:web
npx cap add android
npx cap sync android
cd android
./gradlew assembleDebug
```

The debug APK is created at:

`android/app/build/outputs/apk/debug/app-debug.apk`

## Notification status

The app includes Firebase Cloud Messaging topic subscriptions for Spark-compatible public announcements. Each opted-in device subscribes to the global topic `wr-official-global`; selected department preferences subscribe it to `wr-dept-<department-key>` topics. The Firebase Console Notifications composer can send public announcement messages to those topics without deploying Cloud Functions.

Notification preferences are stored on the device. Foreground and tapped FCM notifications are added to local notification history. Secure multi-user feeds, private-message alerts and verified server-side publishing remain backend features; the current Cloud Functions backend requires Blaze to deploy, so it is not used for this free topic delivery path.

### Build Firebase configuration safely

The GitHub Actions build reads the full Android `google-services.json` from the repository Actions secret `WR_GOOGLE_SERVICES_JSON`. The build validates that the file includes package `org.warriorrepublic.mobile`, writes it only into ignored build configuration, and derives the Firebase JavaScript settings needed by the app. It never prints the config or commits it.

If this secret is missing, the workflow uses example placeholders. The APK can build, but Firebase features remain inactive. Never add `google-services.json`, service-account keys or other credentials to Git.

To add the secret on GitHub, open **Settings → Secrets and variables → Actions → New repository secret**, name it `WR_GOOGLE_SERVICES_JSON`, and paste the full `google-services.json` contents as its value. Do not paste the contents into issues, pull requests or chat.

## Messaging status

The Chats screen is a user-interface foundation only. No messages are transmitted or received yet. Before enabling messaging, the project needs authenticated accounts, a secure messaging service, persistence, delivery/read states, access controls and reporting/moderation safeguards.

## Branding and release readiness

- The uploaded Warrior Republic emblem is embedded as a small square derivative for the app header. The original uploaded image remains the master brand asset and is not altered.
- Native launcher and splash-screen icon resources remain a separate release-branding task.
- The application ID `org.warriorrepublic.mobile` is provisional and must be confirmed before public distribution.
- The current automation creates a debug APK artifact. A signed release APK and Google Play submission are not yet configured.

## Build automation

The workflow at `.github/workflows/android-apk.yml` builds the debug APK and publishes it as a downloadable GitHub Actions artifact.


### Android notification test

Open **More → Notifications** and choose **Send a test notification**. The app requests Android notification permission if needed and schedules a local test alert on this device. The test is local only: it does not send an official announcement or prove that remote Firebase push delivery is configured. Live multi-user push still requires the real Firebase project configuration and deployed backend.
