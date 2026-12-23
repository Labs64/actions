from pathlib import Path

ROOT = Path("/srv/storage/images")


def load_image(name: str) -> bytes:
    return (ROOT / name).read_bytes()


def save_thumbnail(name: str, data: bytes) -> None:
    (ROOT / "thumbnails" / name).write_bytes(data)
