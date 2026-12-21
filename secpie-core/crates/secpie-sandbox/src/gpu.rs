//! Native GPU & VRAM detection across Windows (DXGI) and Linux (sysfs DRM).
//!
//! All Win32 COM calls are isolated inside `#[cfg(windows)] mod platform_gpu` and
//! exposed as a safe, allocation-bounded `Option<GpuInfo>` snapshot.

/// Hardware GPU summary returned by `detect_primary_gpu`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GpuInfo {
    pub name: String,
    pub vendor_id: u32,
    pub vram_total_bytes: u64,
    pub vram_used_bytes: Option<u64>,
    pub source: String,
}

/// Detects the primary discrete/hardware GPU with the largest dedicated VRAM.
pub fn detect_primary_gpu() -> Option<GpuInfo> {
    platform_gpu::detect_primary_gpu_impl()
}

#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn decode_dxgi_description(raw: &[u16]) -> String {
    let end = raw.iter().position(|&c| c == 0).unwrap_or(raw.len());
    String::from_utf16_lossy(&raw[..end]).trim().to_string()
}

#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn is_software_adapter_flags(flags: u32, software_flag: u32) -> bool {
    (flags & software_flag) != 0
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn parse_sysfs_u64(raw: &str) -> Option<u64> {
    raw.trim().parse::<u64>().ok()
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn parse_sysfs_hex_u32(raw: &str) -> Option<u32> {
    let trimmed = raw.trim();
    let hex = trimmed
        .strip_prefix("0x")
        .or_else(|| trimmed.strip_prefix("0X"))
        .unwrap_or(trimmed);
    u32::from_str_radix(hex, 16).ok()
}

#[cfg(windows)]
mod platform_gpu {
    use super::{decode_dxgi_description, is_software_adapter_flags, GpuInfo};
    use windows::core::Interface;
    use windows::Win32::Graphics::Dxgi::{
        CreateDXGIFactory1, IDXGIAdapter1, IDXGIAdapter3, IDXGIFactory1,
        DXGI_ADAPTER_FLAG_SOFTWARE, DXGI_MEMORY_SEGMENT_GROUP_LOCAL,
        DXGI_QUERY_VIDEO_MEMORY_INFO,
    };

    fn query_dxgi_used_vram(adapter: &IDXGIAdapter1) -> Option<u64> {
        let adapter3: IDXGIAdapter3 = adapter.cast().ok()?;
        let mut mem_info = DXGI_QUERY_VIDEO_MEMORY_INFO::default();
        // SAFETY: `adapter3` is a valid COM interface pointer and `mem_info` is valid writable storage.
        unsafe {
            adapter3
                .QueryVideoMemoryInfo(0, DXGI_MEMORY_SEGMENT_GROUP_LOCAL, &mut mem_info)
                .ok()?;
        }
        Some(mem_info.CurrentUsage)
    }

    pub fn detect_primary_gpu_impl() -> Option<GpuInfo> {
        // SAFETY: CreateDXGIFactory1 creates a fresh IDXGIFactory1 COM interface managed by `windows`.
        let factory: IDXGIFactory1 = unsafe { CreateDXGIFactory1() }.ok()?;
        let mut best: Option<GpuInfo> = None;
        let mut idx = 0u32;

        loop {
            // SAFETY: EnumAdapters1 returns `Ok(IDXGIAdapter1)` or `DXGI_ERROR_NOT_FOUND` at end of list.
            let Ok(adapter) = (unsafe { factory.EnumAdapters1(idx) }) else {
                break;
            };
            idx = idx.saturating_add(1);

            // SAFETY: `adapter` is a valid COM pointer; GetDesc1 fills a stack DXGI_ADAPTER_DESC1.
            let Ok(desc) = (unsafe { adapter.GetDesc1() }) else {
                continue;
            };
            if is_software_adapter_flags(desc.Flags, DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32) {
                continue;
            }
            let vram_total_bytes = desc.DedicatedVideoMemory as u64;
            if vram_total_bytes == 0 {
                continue;
            }

            let replace = best
                .as_ref()
                .map_or(true, |cur| vram_total_bytes > cur.vram_total_bytes);
            if replace {
                let name = decode_dxgi_description(&desc.Description);
                best = Some(GpuInfo {
                    name: if name.is_empty() {
                        format!("DXGI Adapter {}", desc.VendorId)
                    } else {
                        name
                    },
                    vendor_id: desc.VendorId,
                    vram_total_bytes,
                    vram_used_bytes: query_dxgi_used_vram(&adapter),
                    source: "dxgi".to_string(),
                });
            }
        }
        best
    }
}

#[cfg(target_os = "linux")]
mod platform_gpu {
    use super::{parse_sysfs_hex_u32, parse_sysfs_u64, GpuInfo};
    use std::path::Path;

    fn read_card_gpu(card_path: &Path, card_name: &str) -> Option<GpuInfo> {
        let dev = card_path.join("device");
        let total_raw = std::fs::read_to_string(dev.join("mem_info_vram_total")).ok()?;
        let vram_total_bytes = parse_sysfs_u64(&total_raw)?;
        if vram_total_bytes == 0 {
            return None;
        }
        let vram_used_bytes = std::fs::read_to_string(dev.join("mem_info_vram_used"))
            .ok()
            .and_then(|s| parse_sysfs_u64(&s));
        let vendor_id = std::fs::read_to_string(dev.join("vendor"))
            .ok()
            .and_then(|s| parse_sysfs_hex_u32(&s))
            .unwrap_or(0);
        Some(GpuInfo {
            name: format!("DRM {card_name}"),
            vendor_id,
            vram_total_bytes,
            vram_used_bytes,
            source: "sysfs-drm".to_string(),
        })
    }

    pub fn detect_primary_gpu_impl() -> Option<GpuInfo> {
        let entries = std::fs::read_dir("/sys/class/drm").ok()?;
        let mut best: Option<GpuInfo> = None;
        for entry in entries.flatten() {
            let file_name = entry.file_name();
            let card_name = file_name.to_string_lossy();
            if !card_name.starts_with("card") || card_name.contains('-') {
                continue;
            }
            let Some(info) = read_card_gpu(&entry.path(), &card_name) else {
                continue;
            };
            if best
                .as_ref()
                .map_or(true, |cur| info.vram_total_bytes > cur.vram_total_bytes)
            {
                best = Some(info);
            }
        }
        best
    }
}

#[cfg(not(any(windows, target_os = "linux")))]
mod platform_gpu {
    use super::GpuInfo;

    pub fn detect_primary_gpu_impl() -> Option<GpuInfo> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_dxgi_utf16_description_and_trims_nuls() {
        let mut buf = [0u16; 128];
        let label: Vec<u16> = "NVIDIA GeForce RTX 3080  ".encode_utf16().collect();
        buf[..label.len()].copy_from_slice(&label);
        assert_eq!(decode_dxgi_description(&buf), "NVIDIA GeForce RTX 3080");

        let empty = [0u16; 16];
        assert_eq!(decode_dxgi_description(&empty), "");
    }

    #[test]
    fn filters_software_adapter_flag() {
        const SOFTWARE_FLAG: u32 = 2;
        assert!(is_software_adapter_flags(SOFTWARE_FLAG, SOFTWARE_FLAG));
        assert!(is_software_adapter_flags(0b11, SOFTWARE_FLAG));
        assert!(!is_software_adapter_flags(0, SOFTWARE_FLAG));
        assert!(!is_software_adapter_flags(1, SOFTWARE_FLAG));
    }

    #[test]
    fn parses_sysfs_vram_and_vendor_values() {
        assert_eq!(parse_sysfs_u64("10737418240\n"), Some(10_737_418_240));
        assert_eq!(parse_sysfs_u64("not-a-number"), None);
        assert_eq!(parse_sysfs_hex_u32("0x10de\n"), Some(0x10de));
        assert_eq!(parse_sysfs_hex_u32("0X1002"), Some(0x1002));
        assert_eq!(parse_sysfs_hex_u32("zzzz"), None);
    }
}
