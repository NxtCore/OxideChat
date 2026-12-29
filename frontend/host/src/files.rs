use std::{
	fs, io,
	io::Write as _,
	path::{Component, Path, PathBuf},
};

use tempfile::Builder;

pub(crate) const TEMP_PREFIX: &str = ".oxide-host-";

fn refused(message: &str) -> io::Error {
	io::Error::new(io::ErrorKind::InvalidData, message)
}

/// Reads a file below `data_dir`, or `None` when it does not exist.
///
/// # Errors
///
/// Fails when a part of the path below `data_dir` is a symlink, or when the file is not a regular one or is larger than `maximum`.
pub(crate) fn read_bounded(data_dir: &Path, path: &Path, maximum: usize) -> io::Result<Option<Vec<u8>>> {
	let parent = path.parent().ok_or_else(|| refused("path has no parent"))?;
	if !directory_exists(data_dir, parent)? {
		return Ok(None);
	}
	let metadata = match fs::symlink_metadata(path) {
		Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
		result => result?,
	};
	if !metadata.is_file() || metadata.len() > maximum as u64 {
		return Err(refused("not a file of the allowed size"));
	}
	let bytes = fs::read(path)?;
	if bytes.len() > maximum {
		return Err(refused("not a file of the allowed size"));
	}
	Ok(Some(bytes))
}

/// Replaces a file below `data_dir` in one step, so a crash leaves the old or the new content.
///
/// # Errors
///
/// Fails when a directory cannot be made or is a symlink, or when writing fails.
pub(crate) fn atomic_write(data_dir: &Path, path: &Path, bytes: &[u8]) -> io::Result<()> {
	let parent = path.parent().ok_or_else(|| refused("path has no parent"))?;
	ensure_directory(data_dir, parent)?;
	let mut temporary = Builder::new().prefix(TEMP_PREFIX).suffix(".part").tempfile_in(parent)?;
	temporary.write_all(bytes)?;
	temporary.as_file().sync_all()?;
	temporary.persist(path)?;
	Ok(())
}

/// Removes a file. A missing file is fine.
///
/// # Errors
///
/// Fails when the file exists and cannot be removed.
pub(crate) fn remove_file(path: &Path) -> io::Result<()> {
	match fs::remove_file(path) {
		Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
		result => result,
	}
}

fn ensure_directory(data_dir: &Path, path: &Path) -> io::Result<()> {
	fs::create_dir_all(data_dir)?;
	for directory in directories_below(data_dir, path)? {
		if !real_directory(&directory)? {
			fs::create_dir(&directory)?;
		}
	}
	Ok(())
}

fn directory_exists(data_dir: &Path, path: &Path) -> io::Result<bool> {
	if !data_dir.is_dir() {
		return Ok(false);
	}
	for directory in directories_below(data_dir, path)? {
		if !real_directory(&directory)? {
			return Ok(false);
		}
	}
	Ok(true)
}

fn directories_below(data_dir: &Path, path: &Path) -> io::Result<Vec<PathBuf>> {
	let relative = path.strip_prefix(data_dir).map_err(|_| refused("path is outside the data directory"))?;
	let mut current = data_dir.to_path_buf();
	relative
		.components()
		.map(|component| match component {
			Component::Normal(name) => {
				current.push(name);
				Ok(current.clone())
			}
			_ => Err(refused("path is not plain")),
		})
		.collect()
}

fn real_directory(path: &Path) -> io::Result<bool> {
	match fs::symlink_metadata(path) {
		Ok(metadata) if metadata.is_dir() => Ok(true),
		Ok(_) => Err(refused("not a directory")),
		Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
		Err(error) => Err(error),
	}
}
