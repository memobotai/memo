use gpui::{SharedString, AssetSource, Result};
use std::borrow::Cow;

pub struct Assets;

impl AssetSource for Assets {
    fn load(&self, path: &str) -> Result<Option<Cow<'static, [u8]>>> {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/assets");
        std::fs::read(root.join(path))
            .map(|bytes| Some(Cow::Owned(bytes)))
            .map_err(Into::into)
    }

    fn list(&self, path: &str) -> Result<Vec<SharedString>> {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("src/assets")
            .join(path);
        Ok(std::fs::read_dir(root)?
            .filter_map(|entry| {
                Some(SharedString::from(
                    entry.ok()?.file_name().to_string_lossy().into_owned(),
                ))
            })
            .collect())
    }
}
