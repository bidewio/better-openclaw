//! Byte-level encoding used by the OpenTimestamps format.

use crate::Error;

/// Longest varbytes value the format allows in practice (the reference client uses 8192).
pub const MAX_VARBYTES: usize = 8192;

pub struct Reader<'a> {
    buf: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    pub fn new(buf: &'a [u8]) -> Self {
        Self { buf, pos: 0 }
    }

    pub fn is_empty(&self) -> bool {
        self.pos >= self.buf.len()
    }

    pub fn read_byte(&mut self) -> Result<u8, Error> {
        let b = *self.buf.get(self.pos).ok_or(Error::UnexpectedEof)?;
        self.pos += 1;
        Ok(b)
    }

    pub fn read_bytes(&mut self, n: usize) -> Result<&'a [u8], Error> {
        let end = self.pos.checked_add(n).ok_or(Error::UnexpectedEof)?;
        let out = self.buf.get(self.pos..end).ok_or(Error::UnexpectedEof)?;
        self.pos = end;
        Ok(out)
    }

    /// Unsigned LEB128: seven bits per byte, low bits first.
    pub fn read_varuint(&mut self) -> Result<u64, Error> {
        let mut value: u64 = 0;
        let mut shift = 0u32;
        loop {
            let b = self.read_byte()?;
            if shift >= 64 {
                return Err(Error::Malformed("varuint too long"));
            }
            value |= u64::from(b & 0x7f) << shift;
            if b & 0x80 == 0 {
                return Ok(value);
            }
            shift += 7;
        }
    }

    pub fn read_varbytes(&mut self, max: usize) -> Result<&'a [u8], Error> {
        let len = usize::try_from(self.read_varuint()?).map_err(|_| Error::Malformed("length"))?;
        if len > max {
            return Err(Error::Malformed("varbytes too long"));
        }
        self.read_bytes(len)
    }
}

#[derive(Default)]
pub struct Writer {
    pub buf: Vec<u8>,
}

impl Writer {
    pub fn byte(&mut self, b: u8) {
        self.buf.push(b);
    }

    pub fn bytes(&mut self, b: &[u8]) {
        self.buf.extend_from_slice(b);
    }

    pub fn varuint(&mut self, mut v: u64) {
        loop {
            let b = (v & 0x7f) as u8;
            v >>= 7;
            if v == 0 {
                self.buf.push(b);
                return;
            }
            self.buf.push(b | 0x80);
        }
    }

    pub fn varbytes(&mut self, b: &[u8]) {
        self.varuint(b.len() as u64);
        self.bytes(b);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn varuint_round_trip() {
        for v in [
            0u64,
            1,
            127,
            128,
            300,
            358_391,
            u64::from(u32::MAX),
            u64::MAX,
        ] {
            let mut w = Writer::default();
            w.varuint(v);
            assert_eq!(Reader::new(&w.buf).read_varuint().unwrap(), v);
        }
        let mut w = Writer::default();
        w.varuint(300);
        assert_eq!(w.buf, [0xac, 0x02]);
    }
}
