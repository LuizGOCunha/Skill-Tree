# Skill Tree

An interactive skill tree builder inspired by Path of Exile. Create nodes, connect them, edit titles and descriptions, and visualize complex relationships as a web radiating from a central core.

## Running in development

```
npm install
npm run dev
```

This opens the app in an Electron window connected to the Vite dev server.

## Building a portable .exe

```
npm run package
```

This produces `release/SkillTree-portable.zip`. Extract the zip anywhere and run `Skill Tree.exe` — no installation required.

> **Note:** The build requires **Windows Developer Mode** to be enabled if you want a true single-file portable `.exe` (Settings → Privacy & Security → For developers → Developer Mode → ON). Without it, the current setup zips the unpacked app folder instead, which works the same way.
