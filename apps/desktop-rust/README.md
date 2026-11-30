# Memo Desktop (Rust)

A desktop application built with Rust and GPUI.

## Building

### Prerequisites

- Rust 1.95.0 or later
- For macOS: Xcode command line tools
- For Linux: X11 and Wayland development libraries
- For Windows: MSVC toolchain

### Build Instructions

```bash
# Navigate to the desktop-rust directory
cd apps/desktop-rust

# Build and run
cargo run

# Release build
cargo build --release
```

## Platform-Specific Notes

### macOS
- Uses native window decorations (traffic light buttons) with custom titlebar overlay
- Theme config stored in `~/Library/Application Support/memo-desktop/theme`
- Key bindings use Command (⌘) modifier

### Linux
- Uses native window decorations with custom titlebar overlay
- Theme config stored in `~/.config/memo-desktop/theme`
- Supports both X11 and Wayland
- Key bindings support both Ctrl and Command modifiers

### Windows
- Uses native window decorations with custom titlebar overlay
- Theme config stored in `%APPDATA%\memo-desktop\theme`
- Key bindings support both Ctrl and Command modifiers
