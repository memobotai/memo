use crate::components::text_input;
use gpui::KeyBinding;

pub fn bind_keys(cx: &mut gpui::App) {
    cx.bind_keys([
        KeyBinding::new("backspace", text_input::Backspace, Some("ComposerInput")),
        KeyBinding::new("delete", text_input::Delete, Some("ComposerInput")),
        KeyBinding::new("left", text_input::Left, Some("ComposerInput")),
        KeyBinding::new("right", text_input::Right, Some("ComposerInput")),
        KeyBinding::new("shift-left", text_input::SelectLeft, Some("ComposerInput")),
        KeyBinding::new("shift-right", text_input::SelectRight, Some("ComposerInput")),
        KeyBinding::new("cmd-a", text_input::SelectAll, Some("ComposerInput")),
        KeyBinding::new("ctrl-a", text_input::SelectAll, Some("ComposerInput")),
        KeyBinding::new("cmd-v", text_input::Paste, Some("ComposerInput")),
        KeyBinding::new("ctrl-v", text_input::Paste, Some("ComposerInput")),
        KeyBinding::new("cmd-c", text_input::Copy, Some("ComposerInput")),
        KeyBinding::new("ctrl-c", text_input::Copy, Some("ComposerInput")),
        KeyBinding::new("cmd-x", text_input::Cut, Some("ComposerInput")),
        KeyBinding::new("ctrl-x", text_input::Cut, Some("ComposerInput")),
        KeyBinding::new("home", text_input::Home, Some("ComposerInput")),
        KeyBinding::new("end", text_input::End, Some("ComposerInput")),
        KeyBinding::new("enter", text_input::Submit, Some("ComposerInput")),
        KeyBinding::new("escape", text_input::Unfocus, Some("ComposerInput")),
    ]);
}
