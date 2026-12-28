use resvg::tiny_skia::{IntSize, Pixmap, Transform};
use resvg::usvg::{self, fontdb, roxmltree};
use std::cell::RefCell;
use std::sync::{Arc, OnceLock};

mod tif;

extern "C" {
    fn font_size(id: u32) -> usize;
    fn font_read(id: u32, pointer: *mut u8);
}

struct LazyFont {
    id: u32,
    data: OnceLock<Vec<u8>>,
}

impl AsRef<[u8]> for LazyFont {
    fn as_ref(&self) -> &[u8] {
        self.data.get_or_init(|| {
            let mut data = vec![0u8; unsafe { font_size(self.id) }];
            unsafe { font_read(self.id, data.as_mut_ptr()) };
            data
        })
    }
}

thread_local! {
    static FONTS: RefCell<fontdb::Database> = RefCell::new(fontdb::Database::new());
    static OUTPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut buffer = Vec::<u8>::with_capacity(len);
    let pointer = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    pointer
}

#[no_mangle]
pub unsafe extern "C" fn add_font(id: u32, pointer: *mut u8, len: usize) {
    let mut scratch = fontdb::Database::new();
    scratch.load_font_data(Vec::from_raw_parts(pointer, len, len));
    let source = fontdb::Source::Binary(Arc::new(LazyFont { id, data: OnceLock::new() }));
    FONTS.with(|fonts| {
        let mut fonts = fonts.borrow_mut();
        for face in scratch.faces() {
            fonts.push_face_info(fontdb::FaceInfo { source: source.clone(), ..face.clone() });
        }
    });
}

#[no_mangle]
pub extern "C" fn output_pointer() -> *const u8 {
    OUTPUT.with(|output| output.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn output_len() -> usize {
    OUTPUT.with(|output| output.borrow().len())
}

#[no_mangle]
pub unsafe extern "C" fn render(pointer: *mut u8, len: usize, width: u32, linux: u32) -> u32 {
    let svg = String::from_utf8_unchecked(Vec::from_raw_parts(pointer, len, len));
    let (status, data) = match convert(&svg, width, linux != 0) {
        Ok(png) => (0, png),
        Err(message) => (1, message.into_bytes()),
    };
    OUTPUT.with(|output| *output.borrow_mut() = data);
    status
}

#[no_mangle]
pub unsafe extern "C" fn webp_to_png(pointer: *mut u8, len: usize) -> u32 {
    let data = Vec::from_raw_parts(pointer, len, len);
    let (status, data) = match decode_webp(data) {
        Ok((rgba, width, height)) => (0, encode_png(&rgba, width, height, None)),
        Err(message) => (1, message.into_bytes()),
    };
    OUTPUT.with(|output| *output.borrow_mut() = data);
    status
}

#[no_mangle]
pub unsafe extern "C" fn tiff_to_png(pointer: *mut u8, len: usize) -> u32 {
    OUTPUT.with(|output| *output.borrow_mut() = Vec::new());
    let data = Vec::from_raw_parts(pointer, len, len);
    let (status, data) = match tif::decode(data) {
        Ok(tif::Picture { rgba, width, height, profile }) => (0, encode_png(&rgba, width, height, profile.as_deref())),
        Err(tif::Refused::Unreadable(message)) => (1, message.into_bytes()),
        Err(tif::Refused::TooLarge(width, height)) => (2, format!("{width} × {height}").into_bytes()),
    };
    OUTPUT.with(|output| *output.borrow_mut() = data);
    status
}

fn decode_webp(data: Vec<u8>) -> Result<(Vec<u8>, u32, u32), String> {
    let mut decoder = image_webp::WebPDecoder::new(std::io::Cursor::new(data)).map_err(|e| e.to_string())?;
    let (width, height) = decoder.dimensions();
    let size = decoder.output_buffer_size().ok_or("image is too large")?;
    let mut pixels = vec![0u8; size];
    decoder.read_image(&mut pixels).map_err(|e| e.to_string())?;
    let rgba = if decoder.has_alpha() { pixels } else { pixels.chunks(3).flat_map(|p| [p[0], p[1], p[2], 255]).collect() };
    Ok((rgba, width, height))
}

fn distance(line: &[u8]) -> u64 {
    line.iter().map(|&v| if v < 128 { v as u64 } else { 256 - v as u64 }).sum()
}

fn filtered_rows(rgba: &[u8], width: usize) -> Vec<u8> {
    let bytes = width * 4;
    let mut previous = vec![0u8; bytes];
    let mut out = Vec::with_capacity(rgba.len() + rgba.len() / bytes.max(1));
    for row in rgba.chunks(bytes) {
        let left = |i: usize| if i < 4 { 0 } else { row[i - 4] };
        let up_left = |i: usize| if i < 4 { 0 } else { previous[i - 4] };
        let mut best = (0u8, row.to_vec());
        let mut sum = distance(row);
        let candidates: [(u8, &dyn Fn(usize) -> u8); 3] = [
            (2, &|i| row[i].wrapping_sub(previous[i])),
            (1, &|i| row[i].wrapping_sub(left(i))),
            (4, &|i| {
                let (a, b, c) = (left(i) as i32, previous[i] as i32, up_left(i) as i32);
                let (pa, pb, pc) = ((b - c).abs(), (a - c).abs(), (a + b - 2 * c).abs());
                row[i].wrapping_sub(if pa <= pb && pa <= pc { a } else if pb <= pc { b } else { c } as u8)
            }),
        ];
        for (kind, filter) in candidates {
            if sum == 0 {
                break;
            }
            let line: Vec<u8> = (0..bytes).map(filter).collect();
            let score = distance(&line);
            if score < sum {
                sum = score;
                best = (kind, line);
            }
        }
        out.push(best.0);
        out.extend_from_slice(&best.1);
        previous.copy_from_slice(row);
    }
    out
}

fn chunk(out: &mut Vec<u8>, kind: &[u8], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    let start = out.len();
    out.extend_from_slice(kind);
    out.extend_from_slice(data);
    let crc = zlib_rs::crc32::crc32(0, &out[start..]);
    out.extend_from_slice(&crc.to_be_bytes());
}

fn deflate(data: &[u8], step: usize) -> Vec<u8> {
    let mut buffer = vec![0u8; zlib_rs::compress_bound(data.len()) + 64];
    let config = zlib_rs::DeflateConfig { level: 6, method: zlib_rs::Method::Deflated, window_bits: 15, mem_level: 9, strategy: zlib_rs::Strategy::Filtered };
    let mut stream = zlib_rs::Deflate::new_with_config(config);
    for piece in data.chunks(step) {
        let written = stream.total_out() as usize;
        stream.compress(piece, &mut buffer[written..], zlib_rs::DeflateFlush::NoFlush).expect("deflate");
    }
    loop {
        let written = stream.total_out() as usize;
        if let Ok(zlib_rs::Status::StreamEnd) = stream.compress(&[], &mut buffer[written..], zlib_rs::DeflateFlush::Finish) {
            break;
        }
    }
    buffer.truncate(stream.total_out() as usize);
    buffer
}

fn encode_png(rgba: &[u8], width: u32, height: u32, profile: Option<&[u8]>) -> Vec<u8> {
    let compressed = deflate(&filtered_rows(rgba, width as usize), width as usize * 4 + 1);
    let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
    let mut header = Vec::with_capacity(13);
    header.extend_from_slice(&width.to_be_bytes());
    header.extend_from_slice(&height.to_be_bytes());
    header.extend_from_slice(&[8, 6, 0, 0, 0]);
    chunk(&mut out, b"IHDR", &header);
    if let Some(profile) = profile {
        chunk(&mut out, b"iCCP", &[b"ICC profile\0\0", deflate(profile, profile.len()).as_slice()].concat());
    }
    for piece in compressed.chunks(65536.max(width as usize * 4)) {
        chunk(&mut out, b"IDAT", piece);
    }
    chunk(&mut out, b"IEND", &[]);
    out
}

#[no_mangle]
pub unsafe extern "C" fn has_text(pointer: *mut u8, len: usize) -> u32 {
    let svg = String::from_utf8_unchecked(Vec::from_raw_parts(pointer, len, len));
    let parsing = roxmltree::ParsingOptions { allow_dtd: true, ..Default::default() };
    match roxmltree::Document::parse_with_options(svg.trim(), parsing) {
        Ok(xml) => xml.descendants().any(|n| n.has_tag_name(("http://www.w3.org/2000/svg", "text"))) as u32,
        Err(_) => 0,
    }
}

fn families(linux: bool) -> [&'static str; 6] {
    if linux {
        ["Liberation Serif", "Liberation Serif", "Liberation Sans", "Comic Neue", "Anton", "Liberation Mono"]
    } else {
        ["Times New Roman", "Times New Roman", "Arial", "Comic Sans MS", "Impact", "Courier New"]
    }
}

fn convert(svg: &str, width: u32, linux: bool) -> Result<Vec<u8>, String> {
    if svg.is_empty() {
        return Err("`svg_string` is empty or `svg_path` contains empty invalid svg".to_owned());
    }
    if width == 0 {
        return Err("The value of 'width' must be a positive integer".to_owned());
    }
    let [font_family, serif, sans_serif, cursive, fantasy, monospace] = families(linux);
    let parsing = roxmltree::ParsingOptions { allow_dtd: true, ..Default::default() };
    let xml = roxmltree::Document::parse_with_options(svg.trim(), parsing).map_err(|e| e.to_string())?;
    let text = xml.descendants().any(|n| n.has_tag_name(("http://www.w3.org/2000/svg", "text")));
    let mut database = fontdb::Database::new();
    if text {
        database = FONTS.with(|fonts| fonts.borrow().clone());
        database.set_serif_family(serif);
        database.set_sans_serif_family(sans_serif);
        database.set_cursive_family(cursive);
        database.set_fantasy_family(fantasy);
        database.set_monospace_family(monospace);
    }
    let options = usvg::Options {
        resources_dir: None,
        dpi: 0.0,
        font_family: font_family.to_owned(),
        font_size: 16.0,
        languages: vec![],
        shape_rendering: usvg::ShapeRendering::GeometricPrecision,
        text_rendering: usvg::TextRendering::OptimizeLegibility,
        image_rendering: usvg::ImageRendering::OptimizeQuality,
        style_sheet: Some(String::new()),
        default_size: usvg::Size::from_wh(width as f32, 100.0).ok_or("Failed to build a size from 'width'")?,
        image_href_resolver: usvg::ImageHrefResolver::default(),
        fontdb: Arc::new(database),
        font_resolver: usvg::FontResolver::default(),
    };
    let tree = usvg::Tree::from_xmltree(&xml, &options).map_err(|e| e.to_string())?;
    let original: IntSize = tree.size().to_int_size();
    let size = original.scale_to_width(width).ok_or("Failed to calculate scaled size")?;
    let mut pixmap = Pixmap::new(size.width(), size.height()).ok_or("Failed to create pixmap")?;
    let transform = Transform::from_scale(
        size.to_size().width() / original.to_size().width(),
        size.to_size().height() / original.to_size().height(),
    );
    resvg::render(&tree, transform, &mut pixmap.as_mut());
    pixmap.encode_png().map_err(|e| e.to_string())
}
