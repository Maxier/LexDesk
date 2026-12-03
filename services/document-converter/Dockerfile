FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    libreoffice-writer libreoffice-calc fonts-noto-cjk fonts-liberation \
    poppler-utils tesseract-ocr tesseract-ocr-eng tesseract-ocr-chi-sim python3-docx \
    && rm -rf /var/lib/apt/lists/*
RUN apt-get update && apt-get install -y --no-install-recommends python3-pypdf python3-reportlab python3-pil \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY converter.py stamp.py ./
ENV HOME=/tmp
USER 65534:65534
CMD ["/usr/bin/python3", "/app/converter.py"]
