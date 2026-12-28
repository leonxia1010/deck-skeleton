use std::io::{self, Cursor, Read, Seek, SeekFrom};
use tiff::decoder::{ChunkType, Decoder, DecodingResult, Limits};
use tiff::tags::Tag;
use tiff::TiffError;

const MOST_PIXELS: u64 = 64_000_000;
const MOST_SAMPLE_BYTES: u64 = 8;
const MOST_PROFILE: u64 = 1 << 20;
const SPARE_READS: u64 = 4 << 20;
const JUMP: u64 = 64;
const FILL_ORDER: Tag = Tag::Unknown(266);
const COLOR_MAP: Tag = Tag::Unknown(320);
const INK_SET: Tag = Tag::Unknown(332);
const EXTRA_SAMPLES: Tag = Tag::Unknown(338);

pub struct Picture {
    pub rgba: Vec<u8>,
    pub width: u32,
    pub height: u32,
    pub profile: Option<Vec<u8>>,
}

pub enum Refused {
    TooLarge(u32, u32),
    Unreadable(String),
}

impl From<TiffError> for Refused {
    fn from(error: TiffError) -> Self {
        Refused::Unreadable(error.to_string())
    }
}

fn unreadable<T>(why: &str) -> Result<T, Refused> {
    Err(Refused::Unreadable(why.to_owned()))
}

struct Metered {
    file: Cursor<Vec<u8>>,
    left: u64,
}

impl Metered {
    fn new(data: Vec<u8>) -> Self {
        Metered { left: data.len() as u64 + SPARE_READS, file: Cursor::new(data) }
    }

    fn spend(&mut self, cost: u64) -> io::Result<()> {
        self.left = self.left.checked_sub(cost).ok_or_else(|| io::Error::other("reads the same bytes too often"))?;
        Ok(())
    }
}

impl Read for Metered {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        let count = self.file.read(buffer)?;
        self.spend(count as u64)?;
        Ok(count)
    }
}

impl Seek for Metered {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        self.spend(JUMP)?;
        self.file.seek(to)
    }
}

enum Ink {
    Grey,
    Rgb,
    Palette(Vec<u8>),
    Cmyk,
}

enum Alpha {
    Opaque,
    Premultiplied,
    Straight,
}

struct Kind {
    ink: Ink,
    alpha: Alpha,
    samples: usize,
}

fn kind_of(decoder: &mut Decoder<Metered>) -> Result<Kind, Refused> {
    let chunks = decoder.get_chunk_type();
    let mut one = |tag: Tag, usual: u16| decoder.find_tag_unsigned::<u16>(tag).map(|value| value.unwrap_or(usual));
    let photometric = one(Tag::PhotometricInterpretation, u16::MAX)?;
    let samples = one(Tag::SamplesPerPixel, 1)?;
    let packing = (one(Tag::Compression, 1)?, one(Tag::Predictor, 1)?, chunks);
    let usual = one(Tag::PlanarConfiguration, 1)? == 1 && one(FILL_ORDER, 1)? == 1 && one(INK_SET, 1)? == 1;
    let mut many = |tag: Tag, usual: &[u16]| decoder.find_tag_unsigned_vec::<u16>(tag).map(|values| values.unwrap_or_else(|| usual.to_vec()));
    let extra = many(EXTRA_SAMPLES, &[])?;
    let bits = many(Tag::BitsPerSample, &[1])?;
    let format = many(Tag::SampleFormat, &[1])?;
    if !usual || !format.iter().all(|&f| f == 1) || !(bits.iter().all(|&b| b == 8) || bits.iter().all(|&b| b == 16)) {
        return unreadable("unusual sample layout");
    }
    if !matches!(packing, (1 | 32773, 1, _) | (5, 1 | 2, ChunkType::Strip) | (8 | 32946, 1 | 2, _)) {
        return unreadable("unusual compression");
    }
    let (ink, alpha) = match (photometric, samples, extra.as_slice()) {
        (0 | 1, 1, []) => (Ink::Grey, Alpha::Opaque),
        (1, 2, [1]) => (Ink::Grey, Alpha::Premultiplied),
        (1, 2, [2]) => (Ink::Grey, Alpha::Straight),
        (2, 3, []) => (Ink::Rgb, Alpha::Opaque),
        (2, 4, [1]) => (Ink::Rgb, Alpha::Premultiplied),
        (2, 4, [] | [2]) => (Ink::Rgb, Alpha::Straight),
        (3, 1, []) if bits[0] == 8 => (Ink::Palette(palette(many(COLOR_MAP, &[])?)?), Alpha::Opaque),
        (5, 4, []) => (Ink::Cmyk, Alpha::Opaque),
        _ => return unreadable("unusual colours"),
    };
    Ok(Kind { ink, alpha, samples: samples as usize })
}

fn palette(map: Vec<u16>) -> Result<Vec<u8>, Refused> {
    if map.len() != 768 {
        return unreadable("the palette is not 256 colours");
    }
    let shift = if map.iter().all(|&c| c < 256) { 0 } else { 8 };
    Ok(map.iter().map(|&c| (c >> shift) as u8).collect())
}

fn profile(decoder: &mut Decoder<Metered>) -> Option<Vec<u8>> {
    let mut tags = decoder.image_ifd();
    let count = tags.find_entry(Tag::IccProfile)?.count();
    if !(128..=MOST_PROFILE).contains(&count) {
        return None;
    }
    let mut bytes = vec![0u8; count as usize];
    let read = tags.find_tag_bytes(Tag::IccProfile, &mut bytes, 0).ok()??;
    (read == bytes.len() && &bytes[16..20] == b"RGB " && &bytes[36..40] == b"acsp").then_some(bytes)
}

fn rewrite(data: &mut [u8], directory: usize, tag: u16, value: u32) {
    let little = data[0] == b'I';
    let short = |data: &[u8], at: usize| if little { u16::from_le_bytes([data[at], data[at + 1]]) } else { u16::from_be_bytes([data[at], data[at + 1]]) };
    for entry in (0..short(data, directory) as usize).map(|k| directory + 2 + k * 12) {
        if short(data, entry) != tag {
            continue;
        }
        let wide = short(data, entry + 2) == 4;
        let bytes = match (wide, little) {
            (true, true) => value.to_le_bytes(),
            (true, false) => value.to_be_bytes(),
            (false, true) => [value as u8, (value >> 8) as u8, 0, 0],
            (false, false) => [(value >> 8) as u8, value as u8, 0, 0],
        };
        data[entry + 8..entry + 12].copy_from_slice(&bytes);
    }
}

fn too_much_padding(decoder: &mut Decoder<Metered>, width: u32, height: u32) -> Result<bool, Refused> {
    let mut side = |tag: Tag| decoder.find_tag_unsigned::<u32>(tag).map(|value| value.unwrap_or(0) as u64);
    let covered = (width as u64 + side(Tag::TileWidth)?) * (height as u64 + side(Tag::TileLength)?);
    Ok(covered > MOST_PIXELS * 2)
}

pub fn decode(data: Vec<u8>) -> Result<Picture, Refused> {
    if !data.starts_with(b"II*\0") && !data.starts_with(b"MM\0*") {
        return unreadable("not a TIFF");
    }
    let mut decoder = Decoder::new(Metered::new(data))?;
    let (width, height) = decoder.dimensions()?;
    if width as u64 * height as u64 > MOST_PIXELS {
        return Err(Refused::TooLarge(width, height));
    }
    if too_much_padding(&mut decoder, width, height)? {
        return unreadable("the tiles are far larger than the picture");
    }
    let kind = kind_of(&mut decoder)?;
    let profile = if matches!(kind.ink, Ink::Rgb | Ink::Palette(_)) { profile(&mut decoder) } else { None };
    let endless = decoder.find_tag_unsigned::<u32>(Tag::RowsPerStrip)?.is_some_and(|rows| rows > height);
    let directory = decoder.ifd_pointer().map_or(0, |at| at.0 as usize);
    let mut data = std::mem::take(decoder.inner().file.get_mut());
    if endless {
        rewrite(&mut data, directory, Tag::RowsPerStrip.to_u16(), height);
    }
    if matches!(kind.ink, Ink::Palette(_)) {
        rewrite(&mut data, directory, Tag::PhotometricInterpretation.to_u16(), 1);
    }
    let mut limits = Limits::default();
    limits.decoding_buffer_size = (MOST_PIXELS * MOST_SAMPLE_BYTES) as usize;
    limits.intermediate_buffer_size = limits.decoding_buffer_size;
    let mut decoder = Decoder::new(Metered::new(data))?.with_limits(limits);
    let samples = decoder.read_image()?;
    drop(decoder);
    let rgba = match samples {
        DecodingResult::U8(samples) => to_rgba(&samples, 255, &kind),
        DecodingResult::U16(samples) => to_rgba(&samples, 65535, &kind),
        _ => return unreadable("unusual samples"),
    };
    if rgba.len() as u64 != width as u64 * height as u64 * 4 {
        return unreadable("the picture is not complete");
    }
    Ok(Picture { rgba, width, height, profile })
}

fn to_rgba<T: Copy + Into<u32>>(samples: &[T], most: u32, kind: &Kind) -> Vec<u8> {
    let mut out = Vec::with_capacity(samples.len() / kind.samples * 4);
    let byte = |value: u32| ((value * 255 + most / 2) / most) as u8;
    for pixel in samples.chunks_exact(kind.samples) {
        let sample = |at: usize| -> u32 { pixel[at].into() };
        let alpha = if matches!(kind.alpha, Alpha::Opaque) { most } else { sample(kind.samples - 1) };
        if byte(alpha) == 0 {
            out.extend_from_slice(&[0; 4]);
            continue;
        }
        let colour = |value: u32| byte(if matches!(kind.alpha, Alpha::Premultiplied) { ((value * most + alpha / 2) / alpha).min(most) } else { value });
        let [r, g, b] = match &kind.ink {
            Ink::Grey => [colour(sample(0)); 3],
            Ink::Rgb => [0, 1, 2].map(|at| colour(sample(at))),
            Ink::Palette(map) => [0, 256, 512].map(|at| map[at + sample(0) as usize]),
            Ink::Cmyk => [0, 1, 2].map(|at| byte(((most - sample(at)) * (most - sample(3)) + most / 2) / most)),
        };
        out.extend_from_slice(&[r, g, b, byte(alpha)]);
    }
    out
}
