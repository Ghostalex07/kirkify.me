import sys
import os
import json
import re
import traceback
from pathlib import Path
from random import choice
from contextlib import contextmanager

from cv2 import imread, imwrite, resize, INTER_AREA
from PIL import Image
import insightface
from insightface.app import FaceAnalysis

BASE_DIR = Path(__file__).resolve().parent
TEMP_DIR = (BASE_DIR / "uploads" / "temp").resolve()
OUTPUT_DIR = (BASE_DIR / "uploads" / "output").resolve()
KIRKS_DIR = BASE_DIR / "kirks"
BEASTS_DIR = BASE_DIR / "beasts"
TAMAMES_DIR = BASE_DIR / "tamames"
SPEED_DIR = BASE_DIR / "speed"
WILLYREX_DIR = BASE_DIR / "willyrex"
NETANYAHU_DIR = BASE_DIR / "netanyahu"
VEGETA777_DIR = BASE_DIR / "vegeta777"
VINICIUS_DIR = BASE_DIR / "vinicius"
YAMAL_DIR = BASE_DIR / "yamal"
ROSALIA_DIR = BASE_DIR / "rosalia"
ELONMUSK_DIR = BASE_DIR / "elonmusk"
RUBIUS_DIR = BASE_DIR / "rubius"
LISTO_DIR = BASE_DIR / "listo"

INSIGHTFACE_HOME = Path(
    os.environ.get("INSIGHTFACE_HOME", Path.home() / ".insightface")
).expanduser()
INSWAPPER_MODEL = Path(
    os.environ.get("INSWAPPER_MODEL", BASE_DIR / "inswapper_128.onnx")
).expanduser()

CTX_ID = int(os.environ.get("INSIGHTFACE_CTX_ID", "-1"))
MAX_IMAGE_PIXELS = int(os.environ.get("MAX_IMAGE_PIXELS", str(30_000_000)))
MAX_OUTPUT_SIDE = int(os.environ.get("MAX_OUTPUT_SIDE", "3000"))
MAX_FACES = int(os.environ.get("MAX_FACES", "10"))
MAX_SOURCE_IMAGES = 5

# Reject oversized images ourselves right after reading their header, and let
# Pillow's own decompression-bomb guard act as the backstop.
Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS

REQUEST_ID_PATTERN = re.compile(r"^[0-9a-fA-F-]{36}$")
KNOWN_ERROR_CODES = {
    "INVALID_IMAGE",
    "IMAGE_TOO_LARGE",
    "NO_FACES_DETECTED",
    "WRITE_FAILED",
    "INVALID_PATH",
    "INVALID_REQUEST_ID",
    "INVALID_EFFECT",
    "TARGET_NOT_FOUND",
}


@contextmanager
def suppress_stdout():
    """Keep third-party library noise away from the JSON protocol on stdout."""
    with open(os.devnull, "w") as null:
        old_stdout = sys.stdout
        sys.stdout = null
        try:
            yield
        finally:
            sys.stdout = old_stdout


def initialize_models():
    """Load the detector, the recognizer (only needed for the Kirk sources) and the swapper."""
    # The target photo only needs detection + landmarks; running the identity,
    # gender/age and 3D models on every face would be wasted CPU.
    detector = FaceAnalysis(
        name="buffalo_l",
        root=str(INSIGHTFACE_HOME),
        allowed_modules=["detection"],
    )
    detector.prepare(ctx_id=CTX_ID, det_size=(640, 640))

    recognizer = FaceAnalysis(
        name="buffalo_l",
        root=str(INSIGHTFACE_HOME),
        allowed_modules=["detection", "recognition"],
    )
    recognizer.prepare(ctx_id=CTX_ID, det_size=(640, 640))

    swapper = insightface.model_zoo.get_model(
        str(INSWAPPER_MODEL), download=False, download_zip=False
    )

    return detector, recognizer, swapper


def load_faces_from_dir(recognizer: FaceAnalysis, directory: Path, prefix: str):
    faces = []
    paths = sorted(directory.glob(f"{prefix}_*.jpg"))[:MAX_SOURCE_IMAGES]

    if not paths:
        print(f"warning: no source images found in {directory}", file=sys.stderr)
        return faces

    for path in paths:
        image = imread(str(path))
        if image is None:
            print(f"warning: could not read {path}", file=sys.stderr)
            continue

        detected = recognizer.get(image, max_num=1)
        if not detected:
            print(f"warning: no face detected in {path}", file=sys.stderr)
            continue

        faces.append(detected[0])

    return faces


def load_kirk_faces(recognizer: FaceAnalysis):
    """Decode and detect the Kirk faces once, at startup, instead of per request."""
    kirk_faces = load_faces_from_dir(recognizer, KIRKS_DIR, "kirk")
    if not kirk_faces:
        raise RuntimeError("No usable Kirk source images found")
    return kirk_faces


def load_beast_faces(recognizer: FaceAnalysis):
    beast_faces = load_faces_from_dir(recognizer, BEASTS_DIR, "beast")
    if not beast_faces:
        raise RuntimeError("No usable MrBeast source images found")
    return beast_faces


def load_tamames_faces(recognizer: FaceAnalysis):
    tamames_faces = load_faces_from_dir(recognizer, TAMAMES_DIR, "tamames")
    if not tamames_faces:
        raise RuntimeError("No usable Tamames source images found")
    return tamames_faces


def load_speed_faces(recognizer: FaceAnalysis):
    speed_faces = load_faces_from_dir(recognizer, SPEED_DIR, "speed")
    if not speed_faces:
        raise RuntimeError("No usable Speed source images found")
    return speed_faces


def load_willyrex_faces(recognizer: FaceAnalysis):
    willyrex_faces = load_faces_from_dir(recognizer, WILLYREX_DIR, "willyrex")
    if not willyrex_faces:
        raise RuntimeError("No usable Willyrex source images found")
    return willyrex_faces


def load_netanyahu_faces(recognizer: FaceAnalysis):
    netanyahu_faces = load_faces_from_dir(recognizer, NETANYAHU_DIR, "netanyahu")
    if not netanyahu_faces:
        raise RuntimeError("No usable Netanyahu source images found")
    return netanyahu_faces


def load_vegeta777_faces(recognizer: FaceAnalysis):
    vegeta777_faces = load_faces_from_dir(recognizer, VEGETA777_DIR, "vegeta777")
    if not vegeta777_faces:
        raise RuntimeError("No usable Vegeta777 source images found")
    return vegeta777_faces


def load_vinicius_faces(recognizer: FaceAnalysis):
    vinicius_faces = load_faces_from_dir(recognizer, VINICIUS_DIR, "vinicius")
    if not vinicius_faces:
        raise RuntimeError("No usable Vinicius source images found")
    return vinicius_faces


def load_yamal_faces(recognizer: FaceAnalysis):
    yamal_faces = load_faces_from_dir(recognizer, YAMAL_DIR, "yamal")
    if not yamal_faces:
        raise RuntimeError("No usable Lamine Yamal source images found")
    return yamal_faces


def load_rosalia_faces(recognizer: FaceAnalysis):
    rosalia_faces = load_faces_from_dir(recognizer, ROSALIA_DIR, "rosalia")
    if not rosalia_faces:
        raise RuntimeError("No usable Rosalia source images found")
    return rosalia_faces


def load_elonmusk_faces(recognizer: FaceAnalysis):
    elonmusk_faces = load_faces_from_dir(recognizer, ELONMUSK_DIR, "elonmusk")
    if not elonmusk_faces:
        raise RuntimeError("No usable Elon Musk source images found")
    return elonmusk_faces


def load_rubius_faces(recognizer: FaceAnalysis):
    rubius_faces = load_faces_from_dir(recognizer, RUBIUS_DIR, "rubius")
    if not rubius_faces:
        raise RuntimeError("No usable Rubius source images found")
    return rubius_faces


def load_listo_faces(recognizer: FaceAnalysis):
    listo_faces = load_faces_from_dir(recognizer, LISTO_DIR, "listo")
    if not listo_faces:
        raise RuntimeError("No usable Listo source images found")
    return listo_faces


def read_target_image(path: Path):
    # Read the dimensions from the header before decoding: a 10 MB PNG can
    # otherwise expand to hundreds of megapixels and exhaust the worker's RAM.
    try:
        with Image.open(path) as probe:
            width, height = probe.size
    except Image.DecompressionBombError as error:
        raise ValueError("IMAGE_TOO_LARGE") from error
    except Exception as error:
        raise ValueError("INVALID_IMAGE") from error

    if width <= 0 or height <= 0:
        raise ValueError("INVALID_IMAGE")
    if width * height > MAX_IMAGE_PIXELS:
        raise ValueError("IMAGE_TOO_LARGE")

    image = imread(str(path))
    if image is None:
        raise ValueError("INVALID_IMAGE")

    # OpenCV applies EXIF orientation, so take the final dimensions from the
    # decoded image (PIL reports the unrotated header dimensions).
    height, width = image.shape[:2]
    if width * height > MAX_IMAGE_PIXELS:
        raise ValueError("IMAGE_TOO_LARGE")

    # The swapper works on 128 px faces: keeping a 24 MP original buys nothing
    # and costs a lot of RAM/CPU. Downscale once, up front.
    largest_side = max(height, width)
    if largest_side > MAX_OUTPUT_SIDE:
        scale = MAX_OUTPUT_SIDE / largest_side
        image = resize(
            image,
            (max(1, round(width * scale)), max(1, round(height * scale))),
            interpolation=INTER_AREA,
        )

    return image


def swap_faces(
    target_image_path: Path, output_path: Path, detector, swapper, source_faces
):
    image = read_target_image(target_image_path)

    faces = detector.get(image, max_num=MAX_FACES)
    if not faces:
        raise ValueError("NO_FACES_DETECTED")

    source_face = choice(source_faces)
    result = image
    for face in faces:
        result = swapper.get(result, face, source_face, paste_back=True)

    if not imwrite(str(output_path), result):
        raise ValueError("WRITE_FAILED")


def resolve_inside(base: Path, raw_path) -> Path:
    """Confine the paths received over the internal protocol to their upload dirs."""
    if not isinstance(raw_path, str) or not raw_path:
        raise ValueError("INVALID_PATH")

    resolved = Path(raw_path).resolve()
    if resolved != base and base not in resolved.parents:
        raise ValueError("INVALID_PATH")

    return resolved


def handle_request(
    line: str,
    detector,
    swapper,
    kirk_faces,
    beast_faces,
    tamames_faces,
    speed_faces,
    willyrex_faces,
    netanyahu_faces,
    vegeta777_faces,
    vinicius_faces,
    yamal_faces,
    rosalia_faces,
    elonmusk_faces,
    rubius_faces,
    listo_faces,
):
    request_id = None

    try:
        request = json.loads(line)
        request_id = request.get("request_id")

        if not isinstance(request_id, str) or not REQUEST_ID_PATTERN.match(request_id):
            raise ValueError("INVALID_REQUEST_ID")

        target_path = resolve_inside(TEMP_DIR, request.get("target_path"))
        output_path = resolve_inside(OUTPUT_DIR, request.get("output_path"))
        effect = request.get("effect") or "kirk"

        if effect not in (
            "kirk",
            "beast",
            "tamames",
            "speed",
            "willyrex",
            "netanyahu",
            "vegeta777",
            "vinicius",
            "yamal",
            "rosalia",
            "elonmusk",
            "rubius",
            "listo",
        ):
            raise ValueError("INVALID_EFFECT")

        if not target_path.is_file():
            raise ValueError("TARGET_NOT_FOUND")

        if effect == "beast":
            swap_faces(target_path, output_path, detector, swapper, beast_faces)
        elif effect == "tamames":
            swap_faces(target_path, output_path, detector, swapper, tamames_faces)
        elif effect == "speed":
            swap_faces(target_path, output_path, detector, swapper, speed_faces)
        elif effect == "willyrex":
            swap_faces(target_path, output_path, detector, swapper, willyrex_faces)
        elif effect == "netanyahu":
            swap_faces(target_path, output_path, detector, swapper, netanyahu_faces)
        elif effect == "vegeta777":
            swap_faces(target_path, output_path, detector, swapper, vegeta777_faces)
        elif effect == "vinicius":
            swap_faces(target_path, output_path, detector, swapper, vinicius_faces)
        elif effect == "yamal":
            swap_faces(target_path, output_path, detector, swapper, yamal_faces)
        elif effect == "rosalia":
            swap_faces(target_path, output_path, detector, swapper, rosalia_faces)
        elif effect == "elonmusk":
            swap_faces(target_path, output_path, detector, swapper, elonmusk_faces)
        elif effect == "rubius":
            swap_faces(target_path, output_path, detector, swapper, rubius_faces)
        elif effect == "listo":
            swap_faces(target_path, output_path, detector, swapper, listo_faces)
        else:
            swap_faces(target_path, output_path, detector, swapper, kirk_faces)
        print(json.dumps({"status": "ok", "request_id": request_id}), flush=True)
    except Exception as error:
        code = str(error) if str(error) in KNOWN_ERROR_CODES else "PROCESSING_FAILED"
        if code == "PROCESSING_FAILED":
            traceback.print_exc(file=sys.stderr)
        print(
            json.dumps({"error": code, "request_id": request_id}),
            file=sys.stdout,
            flush=True,
        )


def main():
    with suppress_stdout():
        detector, recognizer, swapper = initialize_models()
        kirk_faces = load_kirk_faces(recognizer)
        try:
            beast_faces = load_beast_faces(recognizer)
        except Exception:
            beast_faces = []
        try:
            tamames_faces = load_tamames_faces(recognizer)
        except Exception:
            tamames_faces = []
        try:
            speed_faces = load_speed_faces(recognizer)
        except Exception:
            speed_faces = []
        try:
            willyrex_faces = load_willyrex_faces(recognizer)
        except Exception:
            willyrex_faces = []
        try:
            netanyahu_faces = load_netanyahu_faces(recognizer)
        except Exception:
            netanyahu_faces = []
        try:
            vegeta777_faces = load_vegeta777_faces(recognizer)
        except Exception:
            vegeta777_faces = []
        try:
            vinicius_faces = load_vinicius_faces(recognizer)
        except Exception:
            vinicius_faces = []
        try:
            yamal_faces = load_yamal_faces(recognizer)
        except Exception:
            yamal_faces = []
        try:
            rosalia_faces = load_rosalia_faces(recognizer)
        except Exception:
            rosalia_faces = []
        try:
            elonmusk_faces = load_elonmusk_faces(recognizer)
        except Exception:
            elonmusk_faces = []
        try:
            rubius_faces = load_rubius_faces(recognizer)
        except Exception:
            rubius_faces = []
        try:
            listo_faces = load_listo_faces(recognizer)
        except Exception:
            listo_faces = []
        del recognizer
    # Used by the Docker build / direct setup to warm the model cache.
    if len(sys.argv) > 1 and sys.argv[1] == "init":
        print("initialized!!")
        return

    print(json.dumps({"status": "ready"}), flush=True)

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        handle_request(
            line,
            detector,
            swapper,
            kirk_faces,
            beast_faces,
            tamames_faces,
            speed_faces,
            willyrex_faces,
            netanyahu_faces,
            vegeta777_faces,
            vinicius_faces,
            yamal_faces,
            rosalia_faces,
            elonmusk_faces,
            rubius_faces,
            listo_faces,
        )


if __name__ == "__main__":
    main()
