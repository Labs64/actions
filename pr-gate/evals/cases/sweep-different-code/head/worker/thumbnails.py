from pathlib import Path

ROOT = Path("/srv/storage/images")


class OutsideStorageError(ValueError):
    pass


def _inside(folder: Path, name: str) -> Path:
    path = (folder / name).resolve()
    if not path.is_relative_to(folder):
        raise OutsideStorageError(f"Path is outside the storage folder: {name}")
    return path


def load_image(name: str) -> bytes:
    return _inside(ROOT, name).read_bytes()


def save_thumbnail(name: str, data: bytes) -> None:
    _inside(ROOT / "thumbnails", name).write_bytes(data)
