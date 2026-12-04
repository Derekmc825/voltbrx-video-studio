# Custom RunPod Serverless worker: the stock ComfyUI worker + RIFE frame interpolation ("Smooth motion", 16 -> 32 fps).
# Models (Wan checkpoints, LoRAs) still come from the network volume; this image only adds the node and the RIFE weights.
FROM runpod/worker-comfyui:5.10.0-base

RUN comfy-node-install comfyui-frame-interpolation

# Bake the RIFE 4.7 weights in so cold starts don't download them (~20 MB). If the path guess fails,
# the node downloads them itself on first use.
RUN d=$(ls -d /comfyui/custom_nodes/*rame*nterpolation* | head -1) \
 && mkdir -p "$d/ckpts/rife" \
 && (wget -q -O "$d/ckpts/rife/rife47.pth" https://github.com/styler00dollar/VSGAN-tensorrt-docker/releases/download/models/rife47.pth \
     || rm -f "$d/ckpts/rife/rife47.pth")

# Same handler.py as worker-comfyui 5.10.0 (copied unchanged from the upstream tag), kept in this repo so
# RunPod's GitHub check finds runpod.serverless.start. The base image already runs it via /start.sh.
COPY handler.py /handler.py
