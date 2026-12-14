# PhysiLoop Dynamics 2026

**Authentic Physics Video Generator for Vertical Short-Form Video (1080 × 1920 @ 60 FPS)**

- **Product Name**: PhysiLoop Dynamics 2026
- **Package Name**: `physiloop-dynamics-2026`
- **Application ID**: `com.physiloop.dynamics2026`
- **Windows Installer**: `PhysiLoop-Dynamics-2026-Setup.exe`

---

## Core Principle

> **THE BALL DOES NOT KNOW WHERE THE EXIT IS.**  
> Every dynamic object is simulated by **Rapier 2D** rigid-body physics at a fixed `120 Hz` timestep with Continuous Collision Detection (`CCD`). Outcomes emerge strictly from gravity, momentum, restitution, friction, angular inertia, and genuine collision geometry — including near misses, unexpected winners, and honest failures/timeouts.

---

## Architecture Overview

- `src/engine/physics.ts` — Shared Rapier 2D rigid-body engine (`FIXED_DT = 1/120s`, CCD, solver iterations, deferred safe removal, direction-preserving speed ceiling).
- `src/engine/arena.ts` — Solid convex arc-wedge ring colliders on a fixed angular grid with real physical openings, Circular Wall Protection (`enforceCircularContainment`), and complete-collider `RingEscapeTracker`.
- `src/engine/multiplication.ts` — Strict `1 → 2` crushing/splitting and exact `×2`/`×3` gate multiplication with unique ball IDs, consumed states, collision deduplication, machine-cycle protection, and validated deferred spawning.
- `src/engine/collisions.ts` — Pair cooldown deduplication and contact-point relative velocity calculation.
- `src/engine/events.ts` — Timestamped gameplay event bus and hidden **Preview Quality Analysis** metrics (collisions, time to first meaningful event, completed stages, longest inactivity period).
- `src/engine/audio.ts` — 100% original procedural Web Audio synthesizer (live preview) + deterministic 48 kHz stereo offline PCM synthesizer (for MP4 AAC encoding).
- `src/engine/renderer.ts` — Minimal full-frame `1080 × 1920` Canvas 2D renderer shared identically between live preview and offline export.
- `src/engine/exporter.ts` & `src/engine/records.ts` — Deterministic offline `1080 × 1920 @ 60 FPS` H.264 + AAC MP4 encoder (`WebCodecs` + `mp4-muxer`), SHA-256 hashing, and truthful local Production Records.

---

## Complete Library of 20 Physics Games

1. **Shrink Every Bounce** — *Every Bounce Makes the Arena Smaller!*
2. **Grow Every Bounce** — *How Big Can This Ball Get?*
3. **Speed Every Bounce** — *How Fast Can This Ball Become?*
4. **Bouncing Square** — *Can This Square Survive?*
5. **Regenerating Walls** — *Can One Ball Break Walls That Regrow?*
6. **Spiral Breaker** — *Can the Ball Destroy the Entire Spiral?*
7. **Glass Tower** — *How Many Glass Layers Can One Ball Break?*
8. **Ball vs 1,000 Blocks** — *Can One Ball Destroy 1,000 Blocks?*
9. **Funnel Race** — *Which Marble Will Escape First?*
10. **Marble Survival Race** — *Only One Marble Can Survive!*
11. **Gravity Race** — *Which Path Is Actually Faster?*
12. **Marble Tournament** — *Which Marble Wins the Championship?*
13. **Rotating Splitter** — *Can One Ball Become 500?*
14. **Ball Factory** — *How Many Balls Can This Machine Create?*
15. **Multiplication Gate** — *Which Gate Will Create More Balls?*
16. **Chain Explosion** — *Can One Ball Trigger the Entire Chain?*
17. **Bounce Drawing** — *What Will This Ball Draw?*
18. **Musical Escape** — *Can the Ball Finish the Melody and Escape?*
19. **Sword Ball Battle** — *Which Fighter Will Survive?*
20. **Hole Survival** — *Which Ball Will Be the Last Survivor?*

---

## Running Locally & Running Verification Suites

```bash
# Install dependencies
npm install

# Run Mandatory Anti-Scripting Tests (Tests A through J)
npx tsx tests/antiScriptingTests.ts

# Run Complete 20-Game Physics & Quality Verification Suite
npx tsx tests/all20GamesQualitySuite.ts

# Start interactive development studio
npm run dev

# Build production web/desktop bundle (dist/index.html)
npm run build
```

---

## Building & Installing the Windows Desktop Application

On a Windows 10/11 x64 machine with Node.js 22.12 or later installed:

1. Double-click or run `Build-Windows.bat` from Command Prompt / PowerShell:
   ```bat
   Build-Windows.bat
   ```
2. `Build-Windows.bat` automatically:
   - Installs dependencies and Electron packaging tools (`electron`, `electron-builder`)
   - Executes all Anti-Scripting Tests (`A–J`) and all 20-Game Physics Quality Tests
   - Builds the production bundle (`npm run build`)
   - Packages the standalone Windows installer at `Windows-Installer-2026\PhysiLoop-Dynamics-2026-Setup.exe`
3. Run `Windows-Installer-2026\PhysiLoop-Dynamics-2026-Setup.exe` to install **PhysiLoop Dynamics 2026**:
   - Uses isolated application ID `com.physiloop.dynamics2026` and separate `%APPDATA%\physiloop-dynamics-2026` data folder (never overwrites previous installations).
   - Saves exported `.mp4` videos and truthful `.record.json` production records into `Documents\PhysiLoop Dynamics 2026\Projects` (accessible anytime via **Open Project Folder**).
   - Runs 100% locally offline with no account, subscription, or cloud dependency.

## Packaging verification
The modified packaging configuration was inspected and syntax-checked, but the Windows installer and game tests have not been run in the packaging environment because npm network access is unavailable. Build-Windows.bat runs the original game tests before packaging. Run-Desktop.bat can launch a development desktop build after dependencies are installed. The original simulation source is unchanged. H.264/AAC encoding depends on runtime codec support.
