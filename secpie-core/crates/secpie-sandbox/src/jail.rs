//! Canonical workspace path jail (blocks `..`, symlink escapes, UNC, `\\?\UNC\`, NTFS ADS).

use secpie_types::{Result, SecPieError};
use std::ffi::OsStr;
use std::path::{Component, Path, PathBuf};

fn validate_raw_path_syntax(candidate: &Path) -> Result<()> {
    let raw = candidate.to_string_lossy();
    let upper = raw.to_ascii_uppercase();
    if upper.starts_with(r"\\?\UNC\") || (raw.starts_with(r"\\") && !raw.starts_with(r"\\?\")) {
        return Err(SecPieError::SecurityViolation(format!(
            "UNC network path rejected: {raw}"
        )));
    }

    // Reject NTFS alternate data streams (`file.txt:stream`) except drive prefix `C:` or `\\?\C:`.
    let after_verbatim = if upper.starts_with(r"\\?\") {
        &raw[4..]
    } else {
        raw.as_ref()
    };
    let check_part = if after_verbatim.len() >= 2 && after_verbatim.as_bytes()[1] == b':' {
        &after_verbatim[2..]
    } else {
        after_verbatim
    };
    if check_part.contains(':') {
        return Err(SecPieError::SecurityViolation(format!(
            "Alternate data stream or illegal colon rejected: {raw}"
        )));
    }
    Ok(())
}

fn resolve_joined_path(root: &Path, candidate: &Path) -> Result<PathBuf> {
    let joined = if candidate.is_absolute() {
        candidate.to_path_buf()
    } else {
        // Reject explicit parent-directory traversal components even before filesystem lookup.
        for comp in candidate.components() {
            if matches!(comp, Component::ParentDir) {
                return Err(SecPieError::SecurityViolation(format!(
                    "Path traversal ('..') rejected: {}",
                    candidate.display()
                )));
            }
        }
        root.join(candidate)
    };

    if joined.exists() {
        return Ok(std::fs::canonicalize(&joined)?);
    }

    // For proposed writes to not-yet-existing files, canonicalize the nearest existing ancestor.
    let mut cur = joined.as_path();
    let mut suffix: Vec<&OsStr> = Vec::new();
    while !cur.exists() {
        let name = cur.file_name().ok_or_else(|| {
            SecPieError::SecurityViolation(format!(
                "Cannot resolve path inside workspace: {}",
                candidate.display()
            ))
        })?;
        suffix.push(name);
        cur = cur.parent().ok_or_else(|| {
            SecPieError::SecurityViolation(format!(
                "No existing ancestor for path: {}",
                candidate.display()
            ))
        })?;
    }
    let mut base = std::fs::canonicalize(cur)?;
    for name in suffix.into_iter().rev() {
        if name.to_string_lossy() == ".." {
            return Err(SecPieError::SecurityViolation(
                "Path traversal ('..') rejected in new file path".to_string(),
            ));
        }
        base.push(name);
    }
    Ok(base)
}

/// Canonicalizes `candidate` and guarantees it resolves strictly inside `workspace_root`.
pub fn canonical_jail(workspace_root: &Path, candidate: &Path) -> Result<PathBuf> {
    validate_raw_path_syntax(candidate)?;

    let root = std::fs::canonicalize(workspace_root).map_err(|e| {
        SecPieError::InvalidInput(format!(
            "Failed to canonicalize workspace root '{}': {e}",
            workspace_root.display()
        ))
    })?;

    let resolved = resolve_joined_path(&root, candidate)?;
    if !resolved.starts_with(&root) {
        return Err(SecPieError::SecurityViolation(format!(
            "Path '{}' escapes workspace root '{}'",
            resolved.display(),
            root.display()
        )));
    }
    Ok(resolved)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_jail_blocks_traversal_unc_and_ads() {
        let dir = tempfile::tempdir().unwrap();
        let ok = canonical_jail(dir.path(), Path::new("src/main.rs")).unwrap();
        assert!(ok.starts_with(std::fs::canonicalize(dir.path()).unwrap()));

        assert!(canonical_jail(dir.path(), Path::new("../secret.txt")).is_err());
        assert!(canonical_jail(dir.path(), Path::new("file.txt:evilstream")).is_err());
        assert!(canonical_jail(dir.path(), Path::new(r"\\server\share\file.txt")).is_err());
        assert!(canonical_jail(dir.path(), Path::new(r"\\?\UNC\server\share\file.txt")).is_err());
        assert!(canonical_jail(dir.path(), Path::new(r"\\?\unc\server\share\file.txt")).is_err());
    }
}
