use std::sync::RwLock;

#[derive(Clone, Copy)]
pub struct Theme {
    pub base: u32,
    pub rail: u32,
    pub mantle: u32,
    pub surface: u32,
    pub border: u32,
    pub text: u32,
    pub subtext: u32,
    pub blue: u32,
    pub green: u32,
    pub lavender: u32,
    pub peach: u32,
    pub yellow: u32,
    pub red: u32,
}

const MOCHA: Theme = Theme {
    base: 0x1e1e2e,
    rail: 0x11111b,
    mantle: 0x181825,
    surface: 0x313244,
    border: 0x45475a,
    text: 0xcdd6f4,
    subtext: 0xa6adc8,
    blue: 0x89b4fa,
    green: 0xa6e3a1,
    lavender: 0xb4befe,
    peach: 0xfab387,
    yellow: 0xf9e2af,
    red: 0xf38ba8,
};

const LATTE: Theme = Theme {
    base: 0xeff1f5,
    rail: 0xdce0e8,
    mantle: 0xe6e9ef,
    surface: 0xccd0da,
    border: 0xbcc0cc,
    text: 0x4c4f69,
    subtext: 0x6c6f85,
    blue: 0x1e66f5,
    green: 0x40a02b,
    lavender: 0x7287fd,
    peach: 0xfe640b,
    yellow: 0xdf8e1d,
    red: 0xd20f39,
};

const TOKYO_NIGHT: Theme = Theme {
    base: 0x1a1b26,
    rail: 0x16161e,
    mantle: 0x1f2335,
    surface: 0x292e42,
    border: 0x3b4261,
    text: 0xc0caf5,
    subtext: 0xa9b1d6,
    blue: 0x7aa2f7,
    green: 0x9ece6a,
    lavender: 0xbb9af7,
    peach: 0xff9e64,
    yellow: 0xe0af68,
    red: 0xf7768e,
};

const TOKYO_NIGHT_DAY: Theme = Theme {
    base: 0xd5d6db,
    rail: 0xb9bac5,
    mantle: 0xe1e2e7,
    surface: 0xd0d5e3,
    border: 0xb4b5be,
    text: 0x3760bf,
    subtext: 0x6172b0,
    blue: 0x2e7de9,
    green: 0x587539,
    lavender: 0xa14b73,
    peach: 0xf57e65,
    yellow: 0x8c6c3e,
    red: 0xf52a65,
};

const LIGHT: Theme = Theme {
    base: 0xf7f7f8,
    rail: 0xededf0,
    mantle: 0xf0f0f3,
    surface: 0xe2e2e8,
    border: 0xc9c9d1,
    text: 0x1f1f28,
    subtext: 0x5c5c6b,
    blue: 0x3b5bdb,
    green: 0x2f9e44,
    lavender: 0x7048e8,
    peach: 0xe8590c,
    yellow: 0xf08c00,
    red: 0xe03131,
};

const DARK: Theme = Theme {
    base: 0x18181b,
    rail: 0x09090b,
    mantle: 0x1f1f23,
    surface: 0x27272a,
    border: 0x3f3f46,
    text: 0xe4e4e7,
    subtext: 0xa1a1aa,
    blue: 0x60a5fa,
    green: 0x4ade80,
    lavender: 0xa78bfa,
    peach: 0xfb923c,
    yellow: 0xfacc15,
    red: 0xf87171,
};

pub const THEMES: &[(&str, &str)] = &[
    ("Mocha", "mocha"),
    ("Latte", "latte"),
    ("TokyoNight Night", "tokyonight-night"),
    ("TokyoNight Day", "tokyonight-day"),
    ("Light", "light"),
    ("Dark", "dark"),
];

impl Theme {
    pub fn named(name: &str) -> Option<Theme> {
        Some(match name {
            "mocha" => MOCHA,
            "latte" => LATTE,
            "tokyonight-night" => TOKYO_NIGHT,
            "tokyonight-day" => TOKYO_NIGHT_DAY,
            "light" => LIGHT,
            "dark" => DARK,
            _ => return None,
        })
    }
}

static CURRENT: RwLock<Theme> = RwLock::new(MOCHA);

pub fn current() -> Theme {
    *CURRENT.read().unwrap()
}

pub fn set(theme: Theme) {
    *CURRENT.write().unwrap() = theme;
}
