# SecPie Studio Icons

Binary icon assets (`32x32.png`, `128x128.png`, `128x128@2x.png`, `icon.icns`, `icon.ico`) are intentionally not fabricated by hand.

Generate all required Tauri v2 bundle icons from the canonical SecPie vector mark before running `npm run tauri build`:

```powershell
cd h:\SGH\SecPie\secpie-studio
npx tauri icon ..\secpie-plugin\assets\logo.svg
```

This populates `src-tauri/icons/` matching the `bundle.icon` entries declared in `src-tauri/tauri.conf.json`.
