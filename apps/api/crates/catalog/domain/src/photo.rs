//! Product photos: what an uploaded file must be. The content type comes
//! from the bytes, never from the client's header or file name.

use crate::CatalogRuleError;

/// 5 MiB. The upload route's body limit sits just above this (multipart
/// framing); the exact limit is checked here.
pub const MAX_PHOTO_BYTES: usize = 5 * 1024 * 1024;
/// Mirrored by `product_photos.position` (0..7) in migration 0010.
pub const MAX_PHOTOS_PER_PRODUCT: usize = 8;
/// Per side, in pixels. Bigger than any phone camera; mirrored by a CHECK.
pub const MAX_PHOTO_SIDE: u32 = 20_000;

const JPEG_MAGIC: &[u8] = &[0xFF, 0xD8, 0xFF];
const PNG_MAGIC: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageFormat {
    Jpeg,
    Png,
    Webp,
}

impl ImageFormat {
    /// The only three content types the table CHECK accepts.
    pub const fn content_type(self) -> &'static str {
        match self {
            Self::Jpeg => "image/jpeg",
            Self::Png => "image/png",
            Self::Webp => "image/webp",
        }
    }

    /// From a magic number at the start of the file; `None` for anything else.
    pub fn sniff(bytes: &[u8]) -> Option<Self> {
        if bytes.starts_with(JPEG_MAGIC) {
            return Some(Self::Jpeg);
        }
        if bytes.starts_with(PNG_MAGIC) {
            return Some(Self::Png);
        }
        let riff = bytes.get(..4) == Some(b"RIFF".as_slice());
        (riff && bytes.get(8..12) == Some(b"WEBP".as_slice())).then_some(Self::Webp)
    }

    fn matches(self, probed: imagesize::ImageType) -> bool {
        matches!(
            (self, probed),
            (Self::Jpeg, imagesize::ImageType::Jpeg)
                | (Self::Png, imagesize::ImageType::Png)
                | (Self::Webp, imagesize::ImageType::Webp)
        )
    }
}

/// What the catalog stores about an accepted photo.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PhotoFacts {
    pub format: ImageFormat,
    pub width: u32,
    pub height: u32,
}

impl PhotoFacts {
    /// Accepts a JPEG, PNG or WebP of at most 5 MiB whose header carries
    /// dimensions between 1 and 20 000 px. Only headers are read.
    ///
    /// ```ignore
    /// let facts = catalog_domain::PhotoFacts::inspect(&bytes)?;
    /// assert_eq!(facts.format.content_type(), "image/png");
    /// ```
    pub fn inspect(bytes: &[u8]) -> Result<Self, CatalogRuleError> {
        let reject = |reason: String| Err(CatalogRuleError::Photo(reason));
        if bytes.is_empty() || bytes.len() > MAX_PHOTO_BYTES {
            return reject(format!(
                "expected 1 to {MAX_PHOTO_BYTES} bytes (5 MB), got {}",
                bytes.len()
            ));
        }
        let Some(format) = ImageFormat::sniff(bytes) else {
            return reject("expected a JPEG, PNG or WebP image".to_owned());
        };
        let (width, height) = dimensions(bytes, format)?;
        Ok(Self {
            format,
            width,
            height,
        })
    }
}

/// Width and height from the header, which must be the sniffed format's.
fn dimensions(bytes: &[u8], format: ImageFormat) -> Result<(u32, u32), CatalogRuleError> {
    let unreadable =
        || CatalogRuleError::Photo(format!("unreadable {} header", format.content_type()));
    let probed = imagesize::image_type(bytes).map_err(|_| unreadable())?;
    let size = imagesize::blob_size(bytes).map_err(|_| unreadable())?;
    if !format.matches(probed) {
        return Err(unreadable());
    }
    match (side(size.width), side(size.height)) {
        (Some(width), Some(height)) => Ok((width, height)),
        _ => Err(CatalogRuleError::Photo(format!(
            "image is {}x{} px, expected 1 to {MAX_PHOTO_SIDE} px per side",
            size.width, size.height
        ))),
    }
}

fn side(pixels: usize) -> Option<u32> {
    u32::try_from(pixels)
        .ok()
        .filter(|px| (1..=MAX_PHOTO_SIDE).contains(px))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Smallest valid PNG header: signature + IHDR of a `w`x`h` image.
    fn png(w: u32, h: u32) -> Vec<u8> {
        let mut bytes = PNG_MAGIC.to_vec();
        bytes.extend_from_slice(&[0, 0, 0, 13]);
        bytes.extend_from_slice(b"IHDR");
        bytes.extend_from_slice(&w.to_be_bytes());
        bytes.extend_from_slice(&h.to_be_bytes());
        bytes.extend_from_slice(&[8, 6, 0, 0, 0, 0, 0, 0, 0]);
        bytes
    }

    #[test]
    fn reads_png_dimensions() {
        let facts = PhotoFacts::inspect(&png(3, 2)).unwrap();
        assert_eq!(
            (facts.format, facts.width, facts.height),
            (ImageFormat::Png, 3, 2)
        );
    }

    #[test]
    fn rejects_other_formats_and_oversized_sides() {
        assert!(PhotoFacts::inspect(b"GIF89a\x01\x00\x01\x00").is_err());
        assert!(PhotoFacts::inspect(&png(20_001, 1)).is_err());
        assert!(PhotoFacts::inspect(&png(0, 1)).is_err());
    }

    #[test]
    fn size_limit_is_exactly_five_mebibytes() {
        let mut big = png(1, 1);
        big.resize(MAX_PHOTO_BYTES, 0);
        assert!(PhotoFacts::inspect(&big).is_ok());
        big.push(0);
        let error = PhotoFacts::inspect(&big).unwrap_err().to_string();
        assert!(error.contains("got 5242881"), "{error}");
    }

    #[test]
    fn sniffs_webp_and_jpeg_magic() {
        assert_eq!(
            ImageFormat::sniff(b"RIFF\0\0\0\0WEBPVP8 "),
            Some(ImageFormat::Webp)
        );
        assert_eq!(
            ImageFormat::sniff(&[0xFF, 0xD8, 0xFF, 0xE0]),
            Some(ImageFormat::Jpeg)
        );
        assert_eq!(ImageFormat::sniff(b"RIFF\0\0\0\0WAVE"), None);
    }
}
