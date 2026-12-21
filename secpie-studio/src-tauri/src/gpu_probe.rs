use crate::helpers::find_binary_in_path;
use crate::probe::{run_hidden_probe, DEFAULT_PROBE_TIMEOUT_SECS};
use secpie_sandbox::{detect_primary_gpu, GpuInfo};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq)]
pub struct NvidiaSmiSample {
    pub name: String,
    pub total_mb: f64,
    pub used_mb: Option<f64>,
    pub utilization_pct: Option<f64>,
    pub temperature_c: Option<f64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct MergedGpuProbe {
    pub name: Option<String>,
    pub vram_total_gb: f64,
    pub vram_used_gb: f64,
    pub utilization_pct: Option<f64>,
    pub temperature_c: Option<f64>,
    pub source: String,
}

fn parse_optional_metric(raw: Option<&str>) -> Option<f64> {
    let trimmed = raw?.trim();
    if trimmed.is_empty()
        || trimmed.eq_ignore_ascii_case("[N/A]")
        || trimmed.eq_ignore_ascii_case("N/A")
        || trimmed.eq_ignore_ascii_case("[Not Supported]")
    {
        return None;
    }
    let val = trimmed.parse::<f64>().ok()?;
    (val.is_finite() && val >= 0.0).then_some(val)
}

pub fn parse_nvidia_smi_csv(stdout: &str) -> Option<NvidiaSmiSample> {
    let mut best: Option<NvidiaSmiSample> = None;
    for line in stdout.lines().map(str::trim).filter(|l| !l.is_empty()) {
        let cols: Vec<&str> = line.split(',').map(str::trim).collect();
        if cols.len() < 2 {
            continue;
        }
        let name = cols[0];
        if name.is_empty() {
            continue;
        }
        let Some(total_mb) = parse_optional_metric(Some(cols[1])) else {
            continue;
        };
        if total_mb <= 0.0 {
            continue;
        }
        let sample = NvidiaSmiSample {
            name: name.to_string(),
            total_mb,
            used_mb: parse_optional_metric(cols.get(2).copied()),
            utilization_pct: parse_optional_metric(cols.get(3).copied()),
            temperature_c: parse_optional_metric(cols.get(4).copied()),
        };
        if best.as_ref().is_none_or(|cur| sample.total_mb > cur.total_mb) {
            best = Some(sample);
        }
    }
    best
}

pub fn find_nvidia_smi_binary() -> Option<PathBuf> {
    if let Some(found) = find_binary_in_path("nvidia-smi") {
        return Some(found);
    }
    if cfg!(windows) {
        let mut candidates = Vec::new();
        if let Some(sysroot) = std::env::var_os("SYSTEMROOT") {
            candidates.push(PathBuf::from(sysroot).join("System32").join("nvidia-smi.exe"));
        }
        if let Some(pf) = std::env::var_os("ProgramFiles") {
            candidates.push(
                PathBuf::from(pf)
                    .join("NVIDIA Corporation")
                    .join("NVSMI")
                    .join("nvidia-smi.exe"),
            );
        }
        candidates.push(PathBuf::from(r"C:\Windows\System32\nvidia-smi.exe"));
        candidates.push(PathBuf::from(
            r"C:\Program Files\NVIDIA Corporation\NVSMI\nvidia-smi.exe",
        ));
        for path in candidates {
            if path.is_file() {
                return Some(path);
            }
        }
    }
    None
}

fn probe_nvidia_smi(cwd: &Path) -> Option<NvidiaSmiSample> {
    let bin = find_nvidia_smi_binary()?;
    let args = vec![
        "--query-gpu=name,memory.total,memory.used,utilization.gpu,temperature.gpu".to_string(),
        "--format=csv,noheader,nounits".to_string(),
    ];
    let stdout = run_hidden_probe(&bin, &args, cwd, DEFAULT_PROBE_TIMEOUT_SECS)?;
    parse_nvidia_smi_csv(&stdout)
}

pub fn merge_gpu_telemetry(
    dxgi: Option<GpuInfo>,
    nvsmi: Option<NvidiaSmiSample>,
) -> MergedGpuProbe {
    const MIB_PER_GIB: f64 = 1024.0;
    const BYTES_PER_GIB: f64 = 1_073_741_824.0;

    match (dxgi, nvsmi) {
        (Some(d), Some(nv)) => {
            let total_gb = (d.vram_total_bytes as f64) / BYTES_PER_GIB;
            let used_gb = nv
                .used_mb
                .map(|mb| mb / MIB_PER_GIB)
                .or_else(|| d.vram_used_bytes.map(|b| (b as f64) / BYTES_PER_GIB))
                .unwrap_or(0.0);
            MergedGpuProbe {
                name: Some(if d.name.is_empty() { nv.name } else { d.name }),
                vram_total_gb: total_gb,
                vram_used_gb: used_gb,
                utilization_pct: nv.utilization_pct,
                temperature_c: nv.temperature_c,
                source: format!("{}+nvidia-smi", d.source),
            }
        }
        (Some(d), None) => MergedGpuProbe {
            name: Some(d.name),
            vram_total_gb: (d.vram_total_bytes as f64) / BYTES_PER_GIB,
            vram_used_gb: d
                .vram_used_bytes
                .map(|b| (b as f64) / BYTES_PER_GIB)
                .unwrap_or(0.0),
            utilization_pct: None,
            temperature_c: None,
            source: d.source,
        },
        (None, Some(nv)) => MergedGpuProbe {
            name: Some(nv.name),
            vram_total_gb: nv.total_mb / MIB_PER_GIB,
            vram_used_gb: nv.used_mb.unwrap_or(0.0) / MIB_PER_GIB,
            utilization_pct: nv.utilization_pct,
            temperature_c: nv.temperature_c,
            source: "nvidia-smi".to_string(),
        },
        (None, None) => MergedGpuProbe {
            name: None,
            vram_total_gb: 0.0,
            vram_used_gb: 0.0,
            utilization_pct: None,
            temperature_c: None,
            source: "none".to_string(),
        },
    }
}

pub fn probe_gpu(cwd: &Path) -> MergedGpuProbe {
    let dxgi = detect_primary_gpu();
    let nvsmi = probe_nvidia_smi(cwd);
    merge_gpu_telemetry(dxgi, nvsmi)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_max_vram_gpu_across_multiline_csv_with_floats_and_na() {
        let csv = "\
Intel(R) UHD Graphics 770, 128.0, [N/A], [N/A], [N/A]
NVIDIA GeForce RTX 3080, 10240.0, 1536.0, 14, 47
";
        let sample = parse_nvidia_smi_csv(csv);
        assert!(sample.is_some());
        if let Some(s) = sample {
            assert_eq!(s.name, "NVIDIA GeForce RTX 3080");
            assert!((s.total_mb - 10240.0).abs() < 0.01);
            assert_eq!(s.used_mb, Some(1536.0));
            assert_eq!(s.utilization_pct, Some(14.0));
            assert_eq!(s.temperature_c, Some(47.0));
        }
    }

    #[test]
    fn ignores_single_column_error_lines() {
        let err_out = "Failed to initialize NVML: Driver/library version mismatch\n";
        assert!(parse_nvidia_smi_csv(err_out).is_none());
        assert!(parse_nvidia_smi_csv("").is_none());
    }

    #[test]
    fn merges_dxgi_total_vram_with_nvidia_smi_live_usage() {
        let dxgi = GpuInfo {
            name: "NVIDIA GeForce RTX 3080".to_string(),
            vendor_id: 0x10de,
            vram_total_bytes: 10 * 1_073_741_824,
            vram_used_bytes: Some(512 * 1024 * 1024),
            source: "dxgi".to_string(),
        };
        let nvsmi = NvidiaSmiSample {
            name: "NVIDIA GeForce RTX 3080".to_string(),
            total_mb: 10240.0,
            used_mb: Some(2048.0),
            utilization_pct: Some(22.0),
            temperature_c: Some(51.0),
        };
        let merged = merge_gpu_telemetry(Some(dxgi), Some(nvsmi));
        assert_eq!(merged.name.as_deref(), Some("NVIDIA GeForce RTX 3080"));
        assert!((merged.vram_total_gb - 10.0).abs() < 0.01);
        assert!((merged.vram_used_gb - 2.0).abs() < 0.01);
        assert_eq!(merged.source, "dxgi+nvidia-smi");
    }
}
