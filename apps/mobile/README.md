# InstaAuto for iOS and Android

The mobile app, built with [Expo](https://expo.dev). It talks to the same API as the web app.

## Run it

From the repository root, install everything once with `npm run setup`. Then:

```bash
cd apps/mobile
npx expo run:android   # needs Android Studio
npx expo run:ios       # needs a Mac with Xcode
```

Expo Go won't work, because the app uses native modules that aren't part of it.

The app uses the hosted API unless you set `EXPO_PUBLIC_API_URL` in `apps/mobile/.env`. See [.env.example](.env.example) for that and the Google sign-in settings.

## Before you open a pull request

```bash
npx tsc --noEmit
npm run lint
```
