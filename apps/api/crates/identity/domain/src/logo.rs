//! The company's logo: what an uploaded file must be. The type comes from
//! the bytes, never from the client's header or file name. Exactly as
//! strict as the CHECKs of migration 0037 (test-checked in the identity
//! module).

/// 2 MiB. The upload route's body limit sits just above this (multipart
/// framing); the exact limit is checked here.
pub const MAX_LOGO_BYTES: usize = 2 * 1024 * 1024;
/// Per side, in pixels: a phone decodes the whole image to print it, and a
/// small file can hold an enormous one.
pub const MAX_LOGO_SIDE: u32 = 8_000;

const JPEG_MAGIC: &[u8] = &[0xFF, 0xD8, 0xFF];
const PNG_MAGIC: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum LogoRuleError {
    #[error("logo is invalid: expected 1 to {MAX_LOGO_BYTES} bytes (2 MB), got {0}")]
    Size(usize),
    #[error("expected a JPEG or PNG image")]
    Format,
    #[error("logo is invalid: unreadable {} header", .0.content_type())]
    Header(LogoFormat),
    #[error(
        "logo is invalid: image is {width}x{height} px, expected 1 to {MAX_LOGO_SIDE} px per side"
    )]
    Dimensions { width: usize, height: usize },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LogoFormat {
    Jpeg,
    Png,
}

impl LogoFormat {
    /// The only two content types the table CHECK accepts.
    pub const fn content_type(self) -> &'static str {
        match self {
            Self::Jpeg => "image/jpeg",
            Self::Png => "image/png",
        }
    }

    /// From the magic number at the start of the file; `None` for anything else.
    pub fn sniff(bytes: &[u8]) -> Option<Self> {
        if bytes.starts_with(JPEG_MAGIC) {
            return Some(Self::Jpeg);
        }
        bytes.starts_with(PNG_MAGIC).then_some(Self::Png)
    }
}

/// What is stored about an accepted logo, besides its bytes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LogoFacts {
    pub format: LogoFormat,
    pub width: u32,
    pub height: u32,
}

impl LogoFacts {
    /// Accepts a JPEG or PNG of at most 2 MiB whose header carries
    /// dimensions between 1 and 8 000 px. Only headers are read.
    ///
    /// ```ignore
    /// let facts = identity_domain::LogoFacts::inspect(&bytes)?;
    /// assert_eq!(facts.format.content_type(), "image/png");
    /// ```
    pub fn inspect(bytes: &[u8]) -> Result<Self, LogoRuleError> {
        if bytes.is_empty() || bytes.len() > MAX_LOGO_BYTES {
            return Err(LogoRuleError::Size(bytes.len()));
        }
        let format = LogoFormat::sniff(bytes).ok_or(LogoRuleError::Format)?;
        let size = imagesize::blob_size(bytes).map_err(|_| LogoRuleError::Header(format))?;
        match (side(size.width), side(size.height)) {
            (Some(width), Some(height)) => Ok(Self {
                format,
                width,
                height,
            }),
            _ => Err(LogoRuleError::Dimensions {
                width: size.width,
                height: size.height,
            }),
        }
    }
}

fn side(pixels: usize) -> Option<u32> {
    u32::try_from(pixels)
        .ok()
        .filter(|px| (1..=MAX_LOGO_SIDE).contains(px))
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

    /// Start of image + a baseline frame header of a `w`x`h` image.
    fn jpeg(w: u16, h: u16) -> Vec<u8> {
        let mut bytes = vec![0xFF, 0xD8, 0xFF, 0xC0, 0, 11, 8];
        bytes.extend_from_slice(&h.to_be_bytes());
        bytes.extend_from_slice(&w.to_be_bytes());
        bytes.extend_from_slice(&[1, 1, 0x11, 0]);
        bytes
    }

    #[test]
    fn reads_type_and_dimensions_from_the_bytes() {
        let facts = |format, width, height| LogoFacts {
            format,
            width,
            height,
        };
        assert_eq!(
            LogoFacts::inspect(&png(300, 120)),
            Ok(facts(LogoFormat::Png, 300, 120))
        );
        assert_eq!(
            LogoFacts::inspect(&jpeg(300, 120)),
            Ok(facts(LogoFormat::Jpeg, 300, 120))
        );
    }

    #[test]
    fn only_jpeg_and_png_are_logos() {
        let others: [&[u8]; 4] = [
            b"GIF89a\x01\x00\x01\x00",
            b"RIFF\0\0\0\0WEBPVP8 ",
            b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>",
            b"%PDF-1.7",
        ];
        for bytes in others {
            assert_eq!(LogoFacts::inspect(bytes), Err(LogoRuleError::Format));
        }
    }

    #[test]
    fn a_header_without_dimensions_is_refused() {
        assert_eq!(
            LogoFacts::inspect(PNG_MAGIC),
            Err(LogoRuleError::Header(LogoFormat::Png))
        );
    }

    #[test]
    fn sides_go_from_1_to_8000_px() {
        assert!(LogoFacts::inspect(&png(8_000, 1)).is_ok());
        for (width, height) in [(8_001, 1), (1, 8_001), (0, 1)] {
            let error = LogoFacts::inspect(&png(width, height)).map(|_| ());
            let text = error.unwrap_err().to_string();
            assert!(text.contains(&format!("{width}x{height}")), "{text}");
        }
    }

    #[test]
    fn size_limit_is_exactly_two_mebibytes() {
        let mut big = png(1, 1);
        big.resize(MAX_LOGO_BYTES, 0);
        assert!(LogoFacts::inspect(&big).is_ok());
        big.push(0);
        assert_eq!(
            LogoFacts::inspect(&big),
            Err(LogoRuleError::Size(MAX_LOGO_BYTES + 1))
        );
        assert_eq!(LogoFacts::inspect(&[]), Err(LogoRuleError::Size(0)));
    }
}
