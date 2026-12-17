use std::path::PathBuf;

const MAX_OSC_LEN: usize = 8192;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OscEvent {
    Cwd(PathBuf),
    CommandExecuted {
        command: String,
        exit_code: Option<i32>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ParserState {
    Normal,
    Esc,
    Osc,
    OscEsc,
}

/// Incremental parser extracting working directory paths and executed commands from OSC sequences.
pub struct OscParser {
    state: ParserState,
    buffer: Vec<u8>,
}

impl Default for OscParser {
    fn default() -> Self {
        Self::new()
    }
}

impl OscParser {
    pub fn new() -> Self {
        Self {
            state: ParserState::Normal,
            buffer: Vec::with_capacity(256),
        }
    }

    /// Feeds a decoded UTF-8 PTY chunk and returns any OSC events detected in stream order.
    pub fn feed(&mut self, chunk: &str) -> Vec<OscEvent> {
        let mut results = Vec::new();

        for &byte in chunk.as_bytes() {
            match self.state {
                ParserState::Normal => {
                    if byte == 0x1b {
                        self.state = ParserState::Esc;
                    }
                }
                ParserState::Esc => {
                    if byte == b']' {
                        self.buffer.clear();
                        self.state = ParserState::Osc;
                    } else if byte == 0x1b {
                        self.state = ParserState::Esc;
                    } else {
                        self.state = ParserState::Normal;
                    }
                }
                ParserState::Osc => {
                    if byte == 0x07 {
                        if let Some(event) = parse_osc_payload(&self.buffer) {
                            results.push(event);
                        }
                        self.buffer.clear();
                        self.state = ParserState::Normal;
                    } else if byte == 0x1b {
                        self.state = ParserState::OscEsc;
                    } else if self.buffer.len() < MAX_OSC_LEN {
                        self.buffer.push(byte);
                    } else {
                        // Drop overly long / malformed OSC payloads.
                        self.buffer.clear();
                        self.state = ParserState::Normal;
                    }
                }
                ParserState::OscEsc => {
                    if byte == b'\\' {
                        if let Some(event) = parse_osc_payload(&self.buffer) {
                            results.push(event);
                        }
                        self.buffer.clear();
                        self.state = ParserState::Normal;
                    } else {
                        self.buffer.clear();
                        self.state = if byte == b']' {
                            ParserState::Osc
                        } else if byte == 0x1b {
                            ParserState::Esc
                        } else {
                            ParserState::Normal
                        };
                    }
                }
            }
        }

        results
    }
}

fn parse_osc_payload(raw: &[u8]) -> Option<OscEvent> {
    let text = std::str::from_utf8(raw).ok()?;

    if let Some(uri) = text.strip_prefix("7;") {
        return parse_osc7_uri(uri).map(OscEvent::Cwd);
    }

    if let Some(path_str) = text.strip_prefix("9;9;") {
        let trimmed = path_str.trim();
        if trimmed.is_empty() {
            return None;
        }
        return Some(OscEvent::Cwd(PathBuf::from(trimmed)));
    }

    if let Some(rest) = text.strip_prefix("633;ET;") {
        let (ec_str, b64) = rest.split_once(';')?;
        let decoded = decode_base64(b64.trim())?;
        let command = String::from_utf8(decoded).ok()?;
        let trimmed = command.trim_end_matches(['\r', '\n']);
        if trimmed.trim().is_empty() {
            return None;
        }
        return Some(OscEvent::CommandExecuted {
            command: trimmed.to_string(),
            exit_code: ec_str.trim().parse::<i32>().ok(),
        });
    }

    if let Some(plain_cmd) = text.strip_prefix("633;E;") {
        let trimmed = plain_cmd.trim_end_matches(['\r', '\n']);
        if trimmed.trim().is_empty() {
            return None;
        }
        return Some(OscEvent::CommandExecuted {
            command: trimmed.to_string(),
            exit_code: None,
        });
    }

    None
}

fn decode_base64(input: &str) -> Option<Vec<u8>> {
    let bytes: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if bytes.is_empty() || !bytes.len().is_multiple_of(4) {
        return None;
    }

    let mut out = Vec::with_capacity((bytes.len() / 4) * 3);
    for chunk in bytes.as_chunks::<4>().0 {
        let a = b64_val(chunk[0])?;
        let b = b64_val(chunk[1])?;
        let c_pad = chunk[2] == b'=';
        let d_pad = chunk[3] == b'=';
        if c_pad && !d_pad {
            return None;
        }
        let c = if c_pad { 0 } else { b64_val(chunk[2])? };
        let d = if d_pad { 0 } else { b64_val(chunk[3])? };

        let triple = ((a as u32) << 18) | ((b as u32) << 12) | ((c as u32) << 6) | (d as u32);
        out.push(((triple >> 16) & 0xFF) as u8);
        if !c_pad {
            out.push(((triple >> 8) & 0xFF) as u8);
        }
        if !d_pad {
            out.push((triple & 0xFF) as u8);
        }
    }

    Some(out)
}

fn b64_val(byte: u8) -> Option<u8> {
    match byte {
        b'A'..=b'Z' => Some(byte - b'A'),
        b'a'..=b'z' => Some(byte - b'a' + 26),
        b'0'..=b'9' => Some(byte - b'0' + 52),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    }
}

fn parse_osc7_uri(uri: &str) -> Option<PathBuf> {
    let without_scheme = uri.trim().strip_prefix("file://")?;
    let slash_idx = without_scheme.find('/')?;
    let raw_path = &without_scheme[slash_idx..];
    let decoded = percent_decode(raw_path)?;

    // On Windows, `file://host/C:/Users/...` starts with `/C:/` — strip the leading slash.
    let normalized = if decoded.starts_with('/')
        && decoded.as_bytes().get(1).is_some_and(u8::is_ascii_alphabetic)
        && decoded.as_bytes().get(2) == Some(&b':')
    {
        &decoded[1..]
    } else {
        decoded.as_str()
    };

    if normalized.is_empty() {
        return None;
    }

    Some(PathBuf::from(normalized))
}

fn percent_decode(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;

    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = hex_val(bytes[i + 1]);
            let lo = hex_val(bytes[i + 2]);
            if let (Some(h), Some(l)) = (hi, lo) {
                out.push((h << 4) | l);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }

    String::from_utf8(out).ok()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_unix_osc7_with_percent_encoding() {
        let mut parser = OscParser::new();
        let events = parser.feed("\x1b]7;file://macbook.local/Users/dev/my%20project\x07");
        assert_eq!(
            events,
            vec![OscEvent::Cwd(PathBuf::from("/Users/dev/my project"))]
        );
    }

    #[test]
    fn parses_windows_osc7_with_st_terminator() {
        let mut parser = OscParser::new();
        let events = parser.feed("\x1b]7;file://DESKTOP/C:/Users/dev/einsterm\x1b\\");
        assert_eq!(
            events,
            vec![OscEvent::Cwd(PathBuf::from("C:/Users/dev/einsterm"))]
        );
    }

    #[test]
    fn parses_windows_osc99_split_across_chunks() {
        let mut parser = OscParser::new();
        assert!(parser.feed("hello \x1b]9;").is_empty());
        assert!(parser.feed("9;C:\\Users\\dev").is_empty());
        let events = parser.feed("\\einsterm\x07PS > ");
        assert_eq!(
            events,
            vec![OscEvent::Cwd(PathBuf::from("C:\\Users\\dev\\einsterm"))]
        );
    }

    #[test]
    fn parses_osc633_et_with_base64_and_unicode_and_leading_space() {
        let mut parser = OscParser::new();
        // " echo 'café 😀'" -> base64: "IGVjaG8gJ2NhZsOpIPCfmIAn"
        assert!(parser.feed("\x1b]633;ET;0;IGVjaG8g").is_empty());
        let events = parser.feed("J2NhZsOpIPCfmIAn\x07");
        assert_eq!(
            events,
            vec![OscEvent::CommandExecuted {
                command: " echo 'café 😀'".to_string(),
                exit_code: Some(0),
            }]
        );
    }

    #[test]
    fn parses_osc633_et_nonzero_exit_and_plain_633_e() {
        let mut parser = OscParser::new();
        // "cargo test" -> base64: "Y2FyZ28gdGVzdA=="
        let events = parser.feed("\x1b]633;ET;1;Y2FyZ28gdGVzdA==\x07\x1b]633;E;git status\x07");
        assert_eq!(
            events,
            vec![
                OscEvent::CommandExecuted {
                    command: "cargo test".to_string(),
                    exit_code: Some(1),
                },
                OscEvent::CommandExecuted {
                    command: "git status".to_string(),
                    exit_code: None,
                },
            ]
        );
    }
}
