FROM python:3.12-slim AS ocr
RUN python -m pip install --no-cache-dir paddleocr==3.8.0 paddlex==3.8.0 onnxruntime==1.32.0
# Ship the official PP-OCRv6 models in the image so scan jobs work on the internal network.
ADD --chmod=0644 --checksum=sha256:193f435274bf9f0b5f71a929bbfbcf148282df7e633b34e7c373e8f44741b516 https://huggingface.co/PaddlePaddle/PP-OCRv6_small_det_onnx/resolve/28fe5895c24fd108c19eb3e8479f4ab385fbfc62/inference.yml /opt/ocr-models/PP-OCRv6_small_det/inference.yml
ADD --chmod=0644 --checksum=sha256:d73e0058b7a8086bbd57f3d10b8bcd4ff95363f67e06e2762b5e814fe9c9410e https://huggingface.co/PaddlePaddle/PP-OCRv6_small_det_onnx/resolve/28fe5895c24fd108c19eb3e8479f4ab385fbfc62/inference.onnx /opt/ocr-models/PP-OCRv6_small_det/inference.onnx
ADD --chmod=0644 --checksum=sha256:ab078671bb49f06228eadccd34f1bb501e157f7a047095ffb943ba81512c77d1 https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx/resolve/b8f84f0b80c529de40b4fbb3544b84fa7233a513/inference.yml /opt/ocr-models/PP-OCRv6_small_rec/inference.yml
ADD --chmod=0644 --checksum=sha256:5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634 https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx/resolve/b8f84f0b80c529de40b4fbb3544b84fa7233a513/inference.onnx /opt/ocr-models/PP-OCRv6_small_rec/inference.onnx
RUN chmod 0755 /opt/ocr-models /opt/ocr-models/PP-OCRv6_small_det /opt/ocr-models/PP-OCRv6_small_rec

FROM python:3.12-slim
RUN sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources \
    && apt-get update && apt-get install -y --no-install-recommends \
    libreoffice-writer libreoffice-calc fonts-noto-cjk fonts-liberation poppler-utils poppler-data \
    python3-docx python3-pypdf python3-reportlab python3-pil libgl1 libglib2.0-0t64 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=ocr /usr/local/lib/python3.12/site-packages /usr/local/lib/python3.12/site-packages
COPY --from=ocr /opt/ocr-models /opt/ocr-models
WORKDIR /app
COPY converter.py stamp.py scan_ocr.py scan_form.py ./
ENV HOME=/tmp PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK=True OPENBLAS_NUM_THREADS=1
USER 65534:65534
CMD ["/usr/bin/python3", "/app/converter.py"]
