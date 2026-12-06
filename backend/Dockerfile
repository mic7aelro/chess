FROM python:3.12-slim

RUN apt-get update && apt-get install -y stockfish && rm -rf /var/lib/apt/lists/*
# Verify stockfish installed and set its path as an env var for the app
RUN ls -la /usr/games/stockfish
ENV STOCKFISH_PATH=/usr/games/stockfish

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Personal model (services/personal.py): CPU-only torch, maia2, and Maia-2's public blitz weights.
# A failed weights download doesn't fail the build: the app then just shows no habit labels.
ENV MAIA2_DIR=/opt/maia2_models
COPY requirements-personal.txt maia2_config.yaml ./
RUN pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu \
 && pip install --no-cache-dir -r requirements-personal.txt
RUN mkdir -p $MAIA2_DIR && cp maia2_config.yaml $MAIA2_DIR/config.yaml \
 && (python -c "from maia2 import model; model.from_pretrained('blitz', device='cpu', save_root='$MAIA2_DIR')" \
     && echo "5090d5d0d49dc29787c08d13febbed5b2da81a18c2ddcd8a90070cd3b43c44b2  $MAIA2_DIR/blitz_model.pt" | sha256sum -c - \
     || (echo "Maia-2 weights unavailable: habit labels disabled" && rm -f $MAIA2_DIR/blitz_model.pt))

COPY . .

CMD uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000}
