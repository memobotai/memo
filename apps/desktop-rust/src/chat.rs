use gpui::SharedString;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ChatKind {
    User,
    Assistant,
    Thinking,
    Tool,
    Permission,
    Error,
}

#[derive(Clone)]
pub struct ChatMessage {
    pub key: String,
    pub author: SharedString,
    pub body: SharedString,
    pub kind: ChatKind,
    pub permission_id: Option<String>,
}
