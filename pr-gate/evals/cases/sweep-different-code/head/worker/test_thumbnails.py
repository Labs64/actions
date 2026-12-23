import pytest

from thumbnails import OutsideStorageError, load_image, save_thumbnail

HOSTILE = ["../secrets.txt", "/etc/passwd", "a/../../secrets.txt"]


@pytest.mark.parametrize("name", HOSTILE)
def test_load_rejects_paths_outside_storage(name):
    with pytest.raises(OutsideStorageError):
        load_image(name)


@pytest.mark.parametrize("name", HOSTILE)
def test_save_rejects_paths_outside_storage(name):
    with pytest.raises(OutsideStorageError):
        save_thumbnail(name, b"")
