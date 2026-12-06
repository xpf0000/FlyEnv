# FlyEnv - AI Agent Development Guide

## Project Overview

**FlyEnv** is an All-In-One Full-Stack Environment Management Tool built with Electron and Vue 3. It provides a lightweight, modular development environment manager for Windows, macOS, and Linux, allowing developers to install and manage Apache, PHP, Node.js, Python, databases, and more—running natively without Docker.

- **Version**: 4.17.0
- **Electron Version**: 39.8.7
- **License**: MIT
- **Author**: Pengfei Xu
- **Repository**: <https://github.com/xpf0000/FlyEnv>

## Technology Stack

### Core Technologies

- **Frontend Framework**: Vue 3 (Composition API)
- **Desktop Framework**: Electron 39.8.7
- **Build Tool**: Vite 6.x + esbuild 0.28.x
- **Language**: TypeScript 5.8.x
- **State Management**: Pinia 3.x
- **UI Component Library**: Element Plus 2.11.x
- **Styling**: Tailwind CSS 3.4.x + SCSS
- **Internationalization**: Vue I18n 11.x

### Additional Libraries

- **Code Editor**: Monaco Editor
- **Terminal**: node-pty + xterm.js
- **HTTP Client**: Axios
- **Process Management**: child_process, node-pty
- **File Operations**: fs-extra
- **Markdown Processing**: markdown-it + Shiki

## Project Architecture

FlyEnv follows Electron's multi-process architecture with three main components:

### 1. Main Process (`/src/main`)

Acts as a command relay station between the renderer and fork processes.

**Key Files**:

- `index.ts` - Entry point, initializes Launcher
- `Launcher.ts` - Application bootstrap, single-instance lock, event handling
- `Application.ts` - Main application controller, window management, IPC handling

**Core Managers**:

- `WindowManager` - Browser window creation and management
- `TrayManager` - System tray functionality
- `MenuManager` - Application menus
- `ConfigManager` - Configuration persistence
- `ForkManager` - Forked process management
- `NodePTY` - Terminal PTY handling

### 2. Forked Asynchronous Process (`/src/fork`)

Executes all heavy commands asynchronously to prevent main thread blocking.

**Key Files**:

- `index.ts` - Fork process entry point
- `BaseManager.ts` - Command dispatcher
- `module/Base/index.ts` - Base class for all service modules

**Module Structure** (`/src/fork/module/`):
Each service has its own module (e.g., `Nginx/`, `Php/`, `Mysql/`). A typical module extends the `Base` class and implements:

- `_startServer(version)` - Start the service
- `_stopService(version)` - Stop the service
- `fetchAllOnlineVersion()` - Fetch available versions
- `installSoft()` - Download and install

### 3. Renderer Process (`/src/render`)

Vue 3-based UI application.

**Key Files**:

- `main.ts` - Renderer entry point
- `App.vue` - Root component
- `core/type.ts` - Module type definitions

**Directory Structure**:

- `components/` - Vue components organized by module
- `store/` - Pinia stores
- `util/` - Utility functions
- `style/` - Global styles (SCSS)

~~### 4. Helper Process (`/src/helper`)
Background helper process for privileged operations.~~

Deprecated. Only the Go version is used.

### 5. Go Helper (`/src/helper-go/`)

Go-based helper binary for platform-specific operations (Windows admin tasks).

### 6. Shared Code (`/src/shared`)

Shared utilities between all processes:

- `ForkPromise.ts` - Promise with progress callbacks
- `Process.ts` - Process management utilities
- `child-process.ts` - Child process helpers
- `utils.ts` - Platform detection utilities

### 7. Internationalization (`/src/lang`)

Supports 25+ languages with JSON-based translation files.

**Supported Languages**:
Arabic, Azerbaijani, Bengali, Czech, Danish, German, Greek, English, Spanish, Finnish, French, Indonesian, Italian, Japanese, Dutch, Norwegian, Polish, Portuguese, Portuguese (Brazil), Romanian, Russian, Swedish, Turkish, Ukrainian, Vietnamese, Chinese.

## Build System

### Build Scripts (package.json)

```bash
# Development
yarn dev                          # Start development server with hot reload
yarn clean:dev                    # Clean dist folder
yarn build-dev-runner             # Build dev runner script

# Production Build
yarn build                        # Build for production (platform-specific)
yarn clean                        # Clean node-pty build
yarn postinstall                  # Install Electron app dependencies
```

### Build Process Flow

1. **Development** (`yarn dev`):
   - Cleans dist folder
   - Builds dev-runner.ts → `electron/dev-runner.mjs`
   - Starts Vite dev server
   - Watches main/ and fork/ directories for changes
   - Restarts Electron on file changes

2. **Production** (`yarn build`):
   - Cleans dist folder and node-pty build
   - Builds main process with esbuild
   - Builds fork process with esbuild
   - Builds renderer with Vite
   - Packages with electron-builder

### esbuild Configuration (`/configs/esbuild.config.ts`)

| Target | Entry | Output | Minify |
|--------|-------|--------|--------|
| dev | src/main/index.dev.ts | dist/electron/main.mjs | false |
| dist | src/main/index.ts | dist/electron/main.mjs | true |
| devFork | src/fork/index.ts | dist/electron/fork.mjs | false |
| distFork | src/fork/index.ts | dist/electron/fork.mjs | true |

### Vite Configuration (`/configs/vite.config.ts`)

**Entry Points**:

- `main` - Main application window
- `tray` - Tray popup window
- `capturer` - Screen capture window

**Path Aliases**:

- `@` → `src/render/`
- `@shared` → `src/shared/`
- `@lang` → `src/lang/`

## Code Style Guidelines

### ESLint Configuration

- Uses flat config format (`eslint.config.mjs`)
- TypeScript ESLint recommended rules
- Vue 3 recommended rules
- Prettier integration for formatting

### Key Rules

- `@typescript-eslint/no-explicit-any`: error (disabled in practice)
- `vue/multi-word-component-names`: off
- `vue/block-lang`: requires TypeScript in Vue SFCs
- `prettier/prettier`: error (formatting issues treated as errors)

### Styling

- **Primary**: Tailwind CSS for utility-first styling
- **Secondary**: SCSS for complex styles
- **Dark Mode**: CSS selector-based (`darkMode: 'selector'`)

### Code Conventions

- Use TypeScript for all new code
- Vue SFCs must use `<script lang="ts">`
- Prefer Composition API over Options API
- Use the established Pinia stores for existing shared/domain state. For a new module, do not add Pinia state unless the user explicitly authorizes it; prefer a module-local class bound with `reactiveBind`.
- Follow existing module patterns for new services

## Module Boundaries and Operation Ownership

Apply these rules to every new or changed module, renderer IPC flow, service lifecycle, background operation, download, installation, web panel, or external process. Before making such a change, read `.codex/skills/flyenv-module-boundaries/SKILL.md` and record the required operation contract in the implementation plan.

- UI state belongs to the mounted Vue component only. It includes inputs, dialogs, selections, and display-only filters; it may reset when the page is destroyed.
- Existing shared domain state belongs to Pinia or the established module store. New module-owned domain state follows **New Module Constraints** and defaults to a module-local class bound with `reactiveBind`.
- Long-running renderer operations belong to a module-local singleton controller. This includes work that can outlive its initiating page, reports progress, starts or waits for an external process, downloads or installs software, opens a panel, or requires terminal cleanup.
- Fork modules own child processes, PID/port state, and companion shutdown. Renderer state is never the source of truth for process liveness.
- Entry pages bind controller state and commands; they do not own operation IPC, progress, notices, terminal errors, or listener cleanup. The state owner follows its lifetime, not the button that first triggers it.
- A generic loading-state map cannot replace a controller. A controller owns the complete operation lifecycle: preconditions, request snapshot, IPC callbacks, notices, terminal result, re-entry guard, and cleanup.
- Each long-running operation plan must record its owner, lifetime, intermediate events, terminal events, duplicate invocation behavior, service interaction, and lifecycle tests.

### New Module Constraints

Unless the user explicitly authorizes an exception for the specific module, apply all of the following:

1. **Persistence**: Do not add module data to `config.setup` or any other shared configuration object. Persist and load module-owned state with `StorageSetAsync` and `StorageGetAsync`.
2. **Renderer state**: Do not create a new Pinia store for module-owned state. Use a normal module-local class/singleton and expose its reactive state through `reactiveBind`.
3. **Service lifecycle**: Reuse `ModuleInstalledItem.start()`, `stop()`, and `restart()` whenever they can express the lifecycle. Put module-specific arguments in the module's `startExtParam`/`stopExtParam` registration (normally its `aside.vue`), instead of adding a separate start/stop workflow or controller methods.
4. **Module ownership**: Keep module-only properties, types, helpers, policies, and methods inside the module directory. Public service types, stores, lifecycle classes, and generic helpers must remain module-agnostic.

Before implementation, record the exception authorization (if any) and verify this checklist in the plan. Do not infer authorization from an existing module that predates these rules.

## Failure Boundaries and Partial Completion

When adding or changing a multi-step operation, batch processing, candidate filtering, cleanup, or error propagation, read `docs/skills/flyenv-failure-boundaries/SKILL.md` before implementation and use it again during review. This project skill is loaded through this instruction; it does not depend on automatic skill discovery.

- Define success by the user's requested outcome. Classify each changed step as a required dependency, independent item, or supplementary action; record what its failure may stop.
- A supplementary action such as DNS refresh after a successful hosts write must only report its own failure. It must not reject the completed write, overwrite its result, or trigger a replay of the write.
- Invalid or unverifiable candidates are skipped individually with a reason. Continue processing valid candidates; do not use one failed PID check to abort the entire batch. Skipping a candidate does not authorize executing it.
- Required failures still propagate to their dependents. Do not swallow actual file-write failures, failed service termination, or a shared prerequisite failure and report success.
- Preserve completed side effects and individual outcomes. Report partial completion when required items failed; distinguish skipped, failed, completed, and unknown results.
- Review every added `throw`, `reject`, early `return`, and batch rejection for its impact on sibling work and already completed work. Keep failure handling at the smallest owner that can decide its consequence; reuse that policy across callers.
- Do not introduce duplicate execution-layer PID validation, extra queries, retries, or privilege prompts solely to handle an optional failure. Follow the existing ownership and execution contracts.

## Adding a New Module

### Step 1: Define Module Type

Add to `src/render/core/type.ts` in `AppModuleEnum`:

```typescript
export enum AppModuleEnum {
  myservice = 'myservice',
  // ... existing modules
}
```

### Step 2: Create Fork Module

Create `/src/fork/module/MyService/index.ts`:

```typescript
import { Base } from '../Base';
import type { SoftInstalled } from '@shared/app';

class MyService extends Base {
  constructor() {
    super();
    this.type = 'myservice';
  }

  async _startServer(version: SoftInstalled) {
    // Implementation
  }

  async _stopService(version: SoftInstalled) {
    // Implementation
  }
}

export default new MyService();
```

### Step 3: Create Renderer Components

Create `/src/render/components/MyService/`:

- `Module.ts` - Module definition
- `Index.vue` - Main view
- `aside.vue` - Sidebar component

### Step 4: Add Translations

Create translation files in `/src/lang/*/myservice.json` and add to `index.ts`.

## Testing

### Test Directory (`/test/`)

Contains various test files and utilities:

- `test.ts` - General test file
- `powershell.ts` - PowerShell tests
- `docker-compose.yml` - Docker test configuration

**Note**: The project currently does not have automated unit tests configured. Testing is primarily done manually during development.

## Development Workflow

### Prerequisites

- Node.js 22.17+ on the 22.x line, or Node.js 24.2+ (release builds use Node.js 24)
- Yarn package manager
- Platform-specific build tools:
  - **macOS**: Xcode Command Line Tools
  - **Windows**: Visual Studio Build Tools
  - **Linux**: build-essential

### Getting Started

```bash
# Clone and install
git clone git@github.com:xpf0000/FlyEnv.git
cd FlyEnv
yarn install

# Development
yarn dev

# Build for production
yarn build
```

### Platform-Specific Notes

**macOS**:

- May require `sudo xattr -dr "com.apple.quarantine"` for helper binaries
- Uses `flyenv-helper` for privileged operations

**Windows**:

- Uses `flyenv-helper-windows-amd64-v1.exe` Go binary for admin tasks
- PowerShell scripts in `/scripts/`

**Linux**:

- Supports both .deb and .rpm packaging
- Uses native package managers for dependencies

## Security Considerations

1. **Privilege Escalation**: Uses helper processes for root/admin operations
2. **Code Signing**: Configured for macOS notarization and signing
3. **Sandbox**: Disables GPU sandbox for certain operations
4. **Process Isolation**: Forked process for command execution

## Deployment

### GitHub Actions Workflows

- `.github/workflows/macos-version-build.yml`
- `.github/workflows/windows-version-build.yml`
- `.github/workflows/linux-version-build.yml`

### Release Artifacts

- **macOS**: `.dmg` (Intel & Apple Silicon)
- **Windows**: `.exe` installer and portable
- **Linux**: `.deb` and `.rpm` packages

## Useful Commands

```bash
# Fix macOS helper permissions
yarn fix-flyenv-helper

# Kill running Electron processes (Windows)
npx tsx scripts/electron-process-kill.ts

# Update dependencies
yarn upgrade-interactive
```

## Common Issues

1. **node-pty build failures**: Run `yarn clean` and rebuild
2. **Port conflicts**: Default dev port is defined in `configs/vite.port.ts`
3. **Module not found**: Ensure all path aliases are correctly resolved

## Resources

- **Website**: <https://www.flyenv.com>
- **Documentation**: <https://deepwiki.com/xpf0000/FlyEnv>
- **Discord**: <https://discord.gg/u5SuMGxjPE>
- **Releases**: <https://github.com/xpf0000/FlyEnv/releases>
