# TeleKin Robotics — Branding & Design System

> **Brand:** TeleKin Robotics  
> **Design System:** Kinetic Spectrum  
> **Visual Language:** Deep Robotics Intelligence (Dark Mode)  
> **Version:** 2.0 — Implemented (Dashboard, Shell & Digital Twin)  
> **Tagline:** Motion beyond simulation.  
> **Updated:** December 2, 2026

This specification documents the approved **Deep Robotics Intelligence** dark visual direction implemented in the TeleKin Robotics Web HMI (`web_frontend/`). It supersedes the earlier Version 1.0 Light Mode concept while preserving the core **Kinetic Spectrum** brand philosophy, operational clarity, and strict safety boundaries.

---

## 1. Brand Identity & Philosophy

| Attribute | Standard |
| --- | --- |
| Brand Name | **TeleKin** (camel case — capital `T` and `K`) |
| Descriptor | **ROBOTICS** (preserved in `Sidebar.tsx`; replaces earlier *Cobot Control Center*) |
| Design System | **Kinetic Spectrum** |
| Visual Language | **Deep Robotics Intelligence** |
| Primary Tagline | **Motion beyond simulation.** |
| Supporting Concept | **Virtual → Intelligence → Real** (Sim-to-Real) |
| Brand Personality | Deep, precise, intelligent, spatial, industrial, robotics-native |

### Core Design Principles

1. **Operational truth first:** Never fabricate robot telemetry, temperatures, health scores, safety readiness, or collision guarantees.
2. **Digital Twin as spatial anchor:** A single persistent WebGL Three.js viewport remains mounted across workspace routes without reloading URDF/STL assets.
3. **Clear separation of brand vs. safety:** Kinetic Spectrum gradients express brand identity and AI intelligence only — never safety states, faults, E-Stop, or quantitative limits.
4. **Offline-ready industrial workstation:** All typography (`Space Grotesk`, `Inter`, `IBM Plex Mono`) is self-hosted as WOFF2 assets with zero runtime Internet dependency.

---

## 2. Implemented Dark Color Architecture

Centralized in `web_frontend/src/styles/tokens.css` and mapped in `web_frontend/tailwind.config.js`.

### 2.1. Primary Brand Colors

| Color | Token | HEX | Symbolism |
| --- | --- | --- | --- |
| Kinetic Navy | `--brand-navy` | `#101E2D` | Virtual / simulation foundation |
| Electric Blue | `--brand-blue` | `#3284FF` | Intelligence / computation / AI |
| Signal Teal | `--brand-teal` | `#00C9B7` | Real / physical motion / precision accent |

### 2.2. Environment & Layered Surfaces

| Token | HEX | Role |
| --- | --- | --- |
| `--app-background` | `#06111D` | Application canvas backdrop |
| `--sidebar-background` | `#091C29` | Deep navy primary navigation rail |
| `--header-background` | `#081724` | Top workstation header |
| `--statusbar-background` | `#071421` | Bottom telemetry status bar |
| `--viewport-background` | `#0B1523` | Deep Ocean 3D Digital Twin viewport |
| `--surface-base` | `#0D2032` | Primary panel base surface |
| `--surface-elevated` | `#132B40` | Elevated subcards & interactive containers |
| `--surface-input` | `#091827` | Recessed form inputs, telemetry strips & selects |
| `--surface-hover` | `#19374D` | Interactive hover elevation |

### 2.3. Technical Borders & Typography Colors

| Token | HEX | Role |
| --- | --- | --- |
| `--border-subtle` | `#25465D` | Standard hairline technical borders |
| `--border-strong` | `#365C78` | Emphasized controls & dropdown frames |
| `--border-accent` | `#00C9B7` | Focus rings & active technical highlights |
| `--text-primary` | `#F1F5F9` | Primary headings, labels & live values |
| `--text-secondary` | `#A5BACB` | Secondary copy, nav labels & descriptions |
| `--text-muted` | `#849AAF` | Technical metadata, axis units & placeholders |

### 2.4. Operational Semantics (Strictly Separate from Brand Gradients)

| State | Token | HEX | Foreground | Intended Meaning |
| --- | --- | --- | --- | --- |
| Success | `--status-success` | `#16A34A` | `#4ADE80` | Connected, online, action confirmed |
| Warning | `--status-warning` | `#F59E0B` | `#FBBF24` | Stale telemetry, Read-Only mode, near-limit warning |
| Danger | `--status-danger` | `#DC2626` | `#F87171` | Hardware fault, E-Stop, Collision, SS0/SS1, STOP, Live Unlock |
| Offline | `--status-offline` | `#94A3B8` | `#94A3B8` | Disconnected, unavailable, unverified data |

---

## 3. Kinetic Spectrum Signature Gradient

```css
--brand-gradient: linear-gradient(90deg, #101E2D 0%, #3284FF 45%, #00C9B7 100%);
```

- **Global Signature Strip (`.telekin-signature`):** 4 px full-width bar across the top of `AppShell`, spanning both the sidebar and main workspace.
- **Selective usage:** Active sidebar item (`.ks-nav-active`), primary CTA button (`.ks-btn-primary`), AI Copilot panel accents, and restrained header/footer signature highlights.
- **Prohibited usage:** Never applied to E-Stop, fault banners, safety stop indicators, or hardware interlocks.

---

## 4. Typography & Self-Hosted Offline Fonts

All font assets are self-hosted in `web_frontend/public/fonts/` with SIL Open Font License 1.1 notices in `web_frontend/public/fonts/LICENSES.txt` and declared in `web_frontend/src/styles/fonts.css` (`latin`, `latin-ext`, and `vietnamese` subsets):

| Font | Token | Weights | Usage |
| --- | --- | --- | --- |
| **Space Grotesk** | `--font-brand` | 600, 700 | Wordmark, page title, panel titles, joint IDs |
| **Inter** | `--font-ui` | 400, 500, 600, 700 | Navigation, buttons, forms, Vietnamese & English UI copy |
| **IBM Plex Mono** | `--font-data` | 400, 500, 600 | Joint angles, TCP/Flange poses, Force/Torque, Hz, logs |

All continuously updating numeric telemetry uses `font-variant-numeric: tabular-nums` (`.telekin-data`) to eliminate horizontal jitter.

---

## 5. Sidebar & Provisional TK Logo Direction

- **Dimensions:** `228px` expanded / `74px` collapsed (persisted in `uiStore` / `localStorage`).
- **Wordmark:** `Tele` (`#F1F5F9`) + `Kin` (`#00C9B7`) in `Space Grotesk 700`, paired with uppercase `ROBOTICS` descriptor.
- **Provisional TK Monogram (`TeleKinLogo.tsx` & `public/favicon.svg`):** Minimal geometric `T` (`#F1F5F9`) + `K` (`#3284FF → #00C9B7` gradient) mark aligned with the approved dark reference. **Status: Provisional** pending explicit final logo master sign-off.
- **Navigation routes preserved:** `/`, `/motion`, `/positions`, `/teach-action`, `/ai-mcp`, `/settings` (plus `/gripper → /motion` redirect).
- **Geometric Brand Motif:** Lightweight non-interactive SVG angular prism ribbon (`pointer-events-none`) anchored at the bottom of the sidebar.

---

## 6. Dark Digital Twin & Workbench Integration

- **Viewport (`RobotScene.tsx`):** Deep Ocean `#0B1523` WebGL canvas with Steel Blue (`#24516B` / `#142F42`) perspective floor grid, restrained key + Electric Blue fill + Signal Teal rim lighting, metallic FR5 link materials, and subtle non-interactive peripheral SVG wave accent.
- **Robot Identity Overlay:** Grounded bottom-left badge derived exclusively from live `description.robot_name`, DOF count, and real driver mode (`Simulation`, `Read-Only Telemetry`, or `Live Hardware`).
- **Workbench & Mounting Plate (`Workbench.tsx` — Mandatory Preservation):**
  - Preserves exact physical dimensions and provisional XY orientation: Workbench `800 × 646 × 755 mm`, Mounting Plate `230 × 230 × 12 mm`, margins `Right: 100 mm`, `Top: 20 mm`, robot base at `(0, 0, 0)`, floor grid at `Z = -0.767 m` when visible.
  - Dark-environment material integration: matte cool-white workbench (`#DCE5F0`, edges `#47657F`) and anodized light ice-blue mounting plate (`#7CC4FA`, edges `#38BDF8`).
  - Controlled by persisted `showWorkbench` toggle in both the 3D `View` menu and `Settings` page.

---

## 7. Dashboard Components

### 7.1. Robot Status (`Dashboard.tsx`)
- Layered `.ks-panel` with subtle non-interactive robotic-arm silhouette in the upper-right corner.
- Displays real `Robot state` and `Robot mode` in elevated `.ks-subcard` containers, plus explicit high-contrast fault badges for `E-Stop`, `Collision`, `SS0`, `SS1`, and nonzero `main_error_code`/`sub_error_code`.

### 7.2. Live Telemetry & Precision Joint Rulers (`JointTelemetry.tsx`, `TcpPosePanel.tsx`, `ForceSensorPanel.tsx`)
- Preserves all three tabs: `Joints`, `TCP Pose`, `Force`.
- **Precision Joint Rulers:** Read-only calibrated technical scales with major/minor tick marks, real URDF (or fallback) `[lower, upper]` ranges, glowing position marker, and tabular `0.000 deg` readbacks:
  ```ts
  const normalized = (value - lower) / (upper - lower);
  const markerPercent = Math.max(0, Math.min(100, normalized * 100));
  ```
- At `0°`, asymmetric FR5 default limits place `J1/J3/J5/J6` at `50.0%` and `J2/J4` at `75.71%`.
- Stale, disconnected, or invalid telemetry hides the marker and renders `-- deg` (never fabricates `0°`).

### 7.3. AI Copilot / Teach Action (`Dashboard.tsx`)
- Signature `.ks-panel-ai` card with layered Electric Blue & Signal Teal atmospheric depth, geometric AI emblem, decorative top-right wave, recessed prompt input, gradient `Open AI →` button, `Teach Action` shortcut, and Vietnamese quick-prompt chips.
- Strictly a prompt-handoff shortcut (`/ai-mcp?q=...`); never dispatches robot commands directly.

---

## 8. Shared Component Conventions, Accessibility & Performance

- **Shared CSS primitives (`tokens.css` & `components/ui/Card.tsx`):** `.ks-panel`, `.ks-panel-ai`, `.ks-subcard`, `.ks-input`, `.ks-btn-primary`, `.ks-btn-secondary`, `.ks-nav-active`, `.ks-ruler-track`, `Card`, `Pill`, `Segmented`.
- **Accessibility (WCAG 2.2 AA):** High-contrast text (`#F1F5F9` / `#A5BACB` on `#0D2032` / `#081726`), explicit 2 px `#00C9B7` `:focus-visible` outlines, non-color-only operational labels, read-only semantics on telemetry rulers, and global `@media (prefers-reduced-motion: reduce)` handling.
- **Performance:** Single persistent Three.js `<Canvas>`, single shared WebSocket, static CSS/SVG lighting (no heavy postprocessing or multi-layer full-screen blurs), throttled bounding-box calculation (`2 Hz`), and proper Three.js geometry/material disposal.

---

## 9. Safety Presentation Rules (Unchanged Architecture)

- All visual changes are presentation-layer only. Backend REST/WebSocket contracts, `RobotService`, `MotionManager`, `ActionRunner`, drivers, interlocks, default `driver: mock` + `read_only: true`, Stationary Verification, and Software STOP behavior remain unchanged.
- Operational distinctions (`MOCK — NO PHYSICAL MOTION`, `FAIRINO — READ ONLY`, `FAIRINO — LIVE`) and non-safety-rated disclaimers (`Not safety-rated`, `Visualization is not safety-rated`) remain permanently visible.
- Internal AI and External MCP plans continue to require explicit **Approve & Run** over TTL-bounded, single-use, session-bound server snapshots (with no separate approval key). 3D simulation remains an interpolated joint preview, not certified collision validation.

---

## 10. Implemented vs. Proposed Future Work

### Implemented in v2.0
- Centralized Kinetic Spectrum dark tokens & Tailwind mappings.
- Self-hosted offline WOFF2 fonts (`Space Grotesk`, `Inter`, `IBM Plex Mono`) with Vietnamese support.
- Dark Application Shell, 4 px Kinetic Spectrum bar, approved Sidebar (`ROBOTICS`), Header, StatusBar.
- Dark Deep Ocean Digital Twin, metallic FR5 materials, Steel Blue grid, and integrated Workbench/Mounting Plate.
- Redesigned Dashboard (Robot Status, Precision Joint Rulers, TCP Pose, Force, AI Copilot / Teach Action).
- Shared dark-theme compatibility across Motion, Teach Points, Teach Action, AI/MCP, and Settings.

### Proposed Future Improvements (Not Yet Implemented)
- Dedicated bespoke layout polish for secondary workspaces (`Motion`, `Teach Points`, `Teach Action`, `AI/MCP`) matching the Dashboard's layered `.ks-panel` visual depth.
- Final master SVG sign-off for the provisional `TK` monogram and favicon.
- Final physical workbench XY orientation confirmation on the company FR5 workstation.

---

**TeleKin Robotics** — *Motion beyond simulation.*
