"""Download the fixed, Apache-2.0 English acoustic model during image build."""
import pathlib
import urllib.request
import zipfile

MODEL = "vosk-model-small-en-us-0.15"
archive = pathlib.Path("/tmp/vosk-model.zip")
urllib.request.urlretrieve(f"https://alphacephei.com/vosk/models/{MODEL}.zip", archive)
with zipfile.ZipFile(archive) as model_zip:
    for name in model_zip.namelist():
        path = pathlib.PurePosixPath(name)
        if path.is_absolute() or ".." in path.parts or path.parts[0] != MODEL:
            raise ValueError("invalid model archive")
    model_zip.extractall("/models")
archive.unlink()
