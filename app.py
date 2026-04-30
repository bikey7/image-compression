import os
import io
import base64
import numpy as np
from PIL import Image
from flask import Flask, render_template, request, jsonify

app = Flask(__name__)
app.config['MAX_CONTENT_LENGTH'] = 16 * 1024 * 1024  # 16MB max
UPLOAD_FOLDER = os.path.join(os.path.dirname(__file__), 'static', 'uploads')
os.makedirs(UPLOAD_FOLDER, exist_ok=True)

# ─────────────────────────────────────────────
#  SVD Core Logic
# ─────────────────────────────────────────────

def compress_channel(channel: np.ndarray, k: int) -> np.ndarray:
    """
    Compress a single greyscale channel using SVD.

    Steps:
      1. Decompose  A = U · Σ · Vᵀ   (full SVD)
      2. Keep only the top-k singular values / vectors
      3. Reconstruct  A_k = U[:, :k] · diag(Σ[:k]) · Vᵀ[:k, :]
      4. Clip pixel values back to [0, 255]
    """
    U, S, Vt = np.linalg.svd(channel, full_matrices=False)
    k = min(k, len(S))                    # safety clamp
    compressed = (U[:, :k] * S[:k]) @ Vt[:k, :]
    return np.clip(compressed, 0, 255).astype(np.uint8)


def svd_compress_image(img_array: np.ndarray, k: int) -> np.ndarray:
    """Apply SVD compression independently to each RGB channel."""
    channels = [compress_channel(img_array[:, :, c].astype(np.float64), k)
                for c in range(3)]
    return np.stack(channels, axis=2)


def array_to_base64_png(arr: np.ndarray) -> str:
    """Convert an H×W×3 uint8 array to a base-64 PNG data-URI."""
    img = Image.fromarray(arr)
    buf = io.BytesIO()
    img.save(buf, format='PNG', optimize=True)
    return base64.b64encode(buf.getvalue()).decode('utf-8')


def estimate_compressed_size(img_array: np.ndarray, k: int) -> int:
    """
    Estimate storage for the SVD factors in bytes.
    For each channel we store: U (m×k) + S (k,) + Vt (k×n) floats (float32).
    """
    m, n = img_array.shape[:2]
    floats_per_channel = m * k + k + k * n
    return int(floats_per_channel * 3 * 4)   # 3 channels × 4 bytes/float32


# ─────────────────────────────────────────────
#  Routes
# ─────────────────────────────────────────────

@app.route('/')
def index():
    return render_template('index.html')


@app.route('/upload', methods=['POST'])
def upload():
    if 'image' not in request.files:
        return jsonify({'error': 'No image provided'}), 400

    file = request.files['image']
    if file.filename == '':
        return jsonify({'error': 'Empty filename'}), 400

    try:
        img = Image.open(file).convert('RGB')

        # Downscale very large images for speed while keeping quality
        max_dim = 1200
        if max(img.size) > max_dim:
            img.thumbnail((max_dim, max_dim), Image.LANCZOS)

        img_array = np.array(img)
        h, w = img_array.shape[:2]
        max_k = min(h, w)

        # Original size (JPEG-approx)
        buf = io.BytesIO()
        img.save(buf, format='JPEG', quality=85)
        original_size = buf.tell()

        # Encode original as base64
        buf2 = io.BytesIO()
        img.save(buf2, format='PNG')
        original_b64 = base64.b64encode(buf2.getvalue()).decode('utf-8')

        return jsonify({
            'success': True,
            'original_b64': original_b64,
            'original_size': original_size,
            'max_k': max_k,
            'width': w,
            'height': h,
            'img_array': img_array.tolist()   # pass array to frontend cache
        })

    except Exception as e:
        return jsonify({'error': str(e)}), 500


@app.route('/compress', methods=['POST'])
def compress():
    data = request.get_json()
    if not data or 'img_array' not in data or 'k' not in data:
        return jsonify({'error': 'Missing parameters'}), 400

    try:
        img_array = np.array(data['img_array'], dtype=np.uint8)
        k = int(data['k'])
        k = max(1, k)

        compressed = svd_compress_image(img_array, k)
        compressed_b64 = array_to_base64_png(compressed)
        compressed_size = estimate_compressed_size(img_array, k)

        h, w = img_array.shape[:2]
        max_k = min(h, w)
        compression_ratio = round(max_k / k, 2)

        # Actual PNG size of reconstructed image
        buf = io.BytesIO()
        Image.fromarray(compressed).save(buf, format='JPEG', quality=85)
        reconstructed_size = buf.tell()

        return jsonify({
            'success': True,
            'compressed_b64': compressed_b64,
            'compressed_size': compressed_size,
            'reconstructed_size': reconstructed_size,
            'compression_ratio': compression_ratio,
            'k': k,
            'max_k': max_k,
            'quality_pct': round((k / max_k) * 100, 1)
        })

    except Exception as e:
        return jsonify({'error': str(e)}), 500


if __name__ == '__main__':
    app.run(debug=True, port=5000)
