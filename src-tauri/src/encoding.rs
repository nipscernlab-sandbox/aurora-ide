//! A codificação dos arquivos de texto que o editor abre e grava.
//!
//! Um fonte salvo por um editor antigo no Windows vem em Windows-1252, e um
//! acento num comentário basta para ele não ser UTF-8. A leitura segue a
//! regra da AURORA (`encoding.rs` do `aurora-core`): cada linha que não é
//! UTF-8 é lida como Windows-1252. A gravação mantém a codificação do
//! arquivo, e só o usuário o converte para UTF-8.

use std::borrow::Cow;

use serde::{Deserialize, Serialize};

/// A codificação de um arquivo de texto.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
pub enum Encoding {
    /// UTF-8, a que o editor e a AURORA gravam.
    #[default]
    #[serde(rename = "utf-8")]
    Utf8,
    /// Windows-1252.
    #[serde(rename = "windows-1252")]
    Windows1252,
    /// Linhas em UTF-8 e linhas em Windows-1252: um arquivo editado em dois
    /// programas. Só se grava convertido, porque as linhas mudam de lugar na
    /// edição e não há como saber em que codificação fica cada uma.
    #[serde(rename = "mixed")]
    Mixed,
}

/// Um caractere que a Windows-1252 não tem.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Unencodable {
    /// O caractere.
    pub character: char,
    /// A linha dele, a partir de 1.
    pub line: u32,
}

/// Os caracteres de 0x80 a 0x9F; o resto da Windows-1252 é o Latin-1. Os
/// cinco bytes sem caractere (0x81, 0x8D, 0x8F, 0x90 e 0x9D) ficam com o
/// controle C1 de mesmo número: todo byte lido volta igual ao gravar.
const FROM_0X80: [char; 32] = [
    '\u{20AC}', '\u{81}', '\u{201A}', '\u{192}', '\u{201E}', '\u{2026}', '\u{2020}', '\u{2021}',
    '\u{2C6}', '\u{2030}', '\u{160}', '\u{2039}', '\u{152}', '\u{8D}', '\u{17D}', '\u{8F}',
    '\u{90}', '\u{2018}', '\u{2019}', '\u{201C}', '\u{201D}', '\u{2022}', '\u{2013}', '\u{2014}',
    '\u{2DC}', '\u{2122}', '\u{161}', '\u{203A}', '\u{153}', '\u{9D}', '\u{17E}', '\u{178}',
];

/// O texto de `bytes` e a codificação dele, ou `None` se não é texto.
pub fn decode(bytes: Vec<u8>) -> Option<(String, Encoding)> {
    if bytes[..bytes.len().min(8192)].contains(&0) {
        return None;
    }
    let bytes = match String::from_utf8(bytes) {
        Ok(text) => return Some((text, Encoding::Utf8)),
        Err(error) => error.into_bytes(),
    };
    if !looks_like_text(&bytes) {
        return None;
    }
    let mut encoding = Encoding::Windows1252;
    let text = bytes
        .split_inclusive(|&b| b == b'\n')
        .map(|line| match std::str::from_utf8(line) {
            Ok(text) => {
                if !text.is_ascii() {
                    encoding = Encoding::Mixed;
                }
                Cow::Borrowed(text)
            }
            Err(_) => Cow::Owned(line.iter().map(|&b| from_windows_1252(b)).collect()),
        })
        .collect();
    Some((text, encoding))
}

/// Os bytes de `text` em `encoding`. O [`Encoding::Mixed`] não se grava: quem
/// chama o recusa antes, e aqui ele sai em UTF-8.
///
/// # Erros
///
/// O primeiro caractere que a codificação não tem.
pub fn encode(text: &str, encoding: Encoding) -> Result<Cow<'_, [u8]>, Unencodable> {
    if encoding != Encoding::Windows1252 || text.is_ascii() {
        return Ok(Cow::Borrowed(text.as_bytes()));
    }
    let mut bytes = Vec::with_capacity(text.len());
    let mut line = 1;
    for character in text.chars() {
        bytes.push(to_windows_1252(character).ok_or(Unencodable { character, line })?);
        if character == '\n' {
            line += 1;
        }
    }
    Ok(Cow::Owned(bytes))
}

/// `bytes`, que não são UTF-8, parecem texto: sem a marca de UTF-16 e sem os
/// controles que um texto não tem (o nulo é o mais comum). Sem isto, um
/// binário pequeno abriria como texto, e a conversão o estragaria.
fn looks_like_text(bytes: &[u8]) -> bool {
    !bytes.starts_with(&[0xFF, 0xFE])
        && !bytes.starts_with(&[0xFE, 0xFF])
        // Do tab ao retorno de carro, o fim de arquivo do DOS e o escape das
        // cores de um log.
        && bytes
            .iter()
            .all(|&b| b >= 0x20 || matches!(b, 0x09..=0x0D | 0x1A | 0x1B))
}

fn from_windows_1252(byte: u8) -> char {
    match byte {
        0x80..=0x9F => FROM_0X80[usize::from(byte - 0x80)],
        _ => char::from(byte),
    }
}

fn to_windows_1252(character: char) -> Option<u8> {
    match u32::from(character) {
        code @ (0..=0x7F | 0xA0..=0xFF) => u8::try_from(code).ok(),
        _ => (0x80..=0x9F)
            .zip(FROM_0X80)
            .find_map(|(byte, c)| (c == character).then_some(byte)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_byte_of_windows_1252_survives_the_round_trip() {
        // Todos os bytes que um texto pode ter, sem os controles.
        let bytes: Vec<u8> = (0x20..=0xFF).collect();
        let (text, encoding) = decode(bytes.clone()).unwrap();
        assert_eq!(encoding, Encoding::Windows1252);
        assert!(text.contains("€") && text.contains("ç") && text.contains("”"));
        assert_eq!(encode(&text, encoding).unwrap(), bytes);
    }

    #[test]
    fn a_character_outside_windows_1252_is_named_with_its_line() {
        let error = encode("módulo\r\n\r\na → b\r\n", Encoding::Windows1252).unwrap_err();
        assert_eq!((error.character, error.line), ('→', 3));
        // O controle 0x80 não é o byte 0x80, que é o euro.
        assert!(encode("\u{80}", Encoding::Windows1252).is_err());
    }

    #[test]
    fn a_file_with_both_encodings_keeps_the_accents_of_each_line() {
        let (text, encoding) = decode(b"// \xC3\xA9\r\n// \xE9\r\n".to_vec()).unwrap();
        assert_eq!(
            (text.as_str(), encoding),
            ("// é\r\n// é\r\n", Encoding::Mixed)
        );
    }

    #[test]
    fn what_is_not_text_stays_binary() {
        for bytes in [
            &b"abc\0def"[..],
            // O nulo depois do começo, num arquivo que não é UTF-8.
            &[&[0xE9; 9000][..], &[0]].concat(),
            // Um gzip pequeno, sem nenhum nulo.
            b"\x1F\x8B\x08\x08\xE9\xE9",
            // UTF-16, com e sem nulo.
            b"\xFF\xFEm\0",
            b"\xFE\xFF\x30\x42",
        ] {
            assert_eq!(decode(bytes.to_vec()), None, "{:?}", &bytes[..6]);
        }
    }
}
